#!/usr/bin/env python3
"""Tests de sécurité : ce qu'un attaquant essaie en premier, rejoué sur une vraie boutique.

    python3 tests/integration/security.py [adresse]      (défaut : http://localhost:8080)

Chaque bloc numéroté correspond à une ligne du tableau de docs/securite.md
(numéros 1 à 14 : les attaques classiques ; 15 et plus : vérifications en plus).
Sur une adresse en https (la vraie boutique en ligne), des vérifications propres à la
production s'ajoutent : HTTPS imposé, cookie sécurisé, mode debug coupé, dossier
d'administration non devinable.

N'utilise que la bibliothèque standard de Python. Lancer smoke.py d'abord : celui-ci
suppose une boutique déjà installée.
"""
import html
import http.cookiejar
import json
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080").rstrip("/")
PRODUCTION = BASE.startswith("https://")
checks = 0


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Pour voir la réponse elle-même (une redirection vers la connexion, par exemple)."""

    def redirect_request(self, *args, **kwargs):
        return None


def visitor(follow_redirects=True):
    """Un visiteur = un pot de cookies (le panier est lié à la session)."""
    handlers = [urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())]
    if not follow_redirects:
        handlers.append(NoRedirect())
    return urllib.request.build_opener(*handlers)


def request(opener, path, data=None, accept="text/html"):
    url = path if path.startswith("http") else BASE + path
    body = urllib.parse.urlencode(data).encode() if data else None
    req = urllib.request.Request(url, data=body, headers={"Accept": accept})
    try:
        with opener.open(req, timeout=60) as response:
            return response.status, response.headers, response.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as error:
        return error.code, error.headers, error.read().decode("utf-8", "replace")


def request_debug_aware(path):
    """Sans suivre les redirections, sauf la page « [Debug] This page has moved » que
    PrestaShop affiche à la place d'une redirection quand le mode debug est actif."""
    status, headers, body = request(visitor(False), path)
    moved = re.match(r"\[Debug\] This page has moved.*?href=\"([^\"]+)\"", body)
    if status == 200 and moved:
        return request(visitor(False), html.unescape(moved.group(1)))
    return status, headers, body


def check(condition, label):
    global checks
    if not condition:
        print(f"ÉCHEC  {label}")
        sys.exit(1)
    checks += 1
    print(f"ok     {label}")


def section(title):
    print(f"\n----- {title} -----")


# Un visiteur ordinaire, avec la configuration que reçoit le front.
alice = visitor()
_, _, page = request(alice, "/")
config = json.loads(html.unescape(re.search(r'data-slimroom="([^"]+)"', page).group(1)))
_, _, body = request(alice, "/module/slimroom/api", accept="application/json")
categories = json.loads(body)["categories"]
product = next(c for c in categories if c["slug"] == "cds")["products"][0]


def api_cart(who):
    return json.loads(request(who, "/module/slimroom/api?only=cart", accept="application/json")[2])


def cart_post(who, **fields):
    """Même requête que le bouton « Ajouter » du front, avec des champs en plus ou modifiés."""
    data = {"token": config["token"], "id_product": product["id"], "id_product_attribute": product["attributeId"],
            "action": "update", "ajax": 1, "qty": 1, "add": 1}
    data.update(fields)
    return request(who, config["cartUrl"], data, accept="application/json")


def empty_cart(who):
    for item in api_cart(who)["items"]:
        request(who, config["cartUrl"], {"token": config["token"], "id_product": item["id"],
                                         "id_product_attribute": item["attributeId"], "delete": 1,
                                         "action": "update", "ajax": 1}, accept="application/json")


section("1. Taper /admin")
# Le back-office est à une adresse qu'on choisit (PS_FOLDER_ADMIN) : les noms
# évidents ne doivent mener ni à sa page de connexion ni à l'installeur.
for path in ("/admin", "/admin/", "/administration", "/backoffice", "/bo", "/install", "/install-dev"):
    status, _, body = request(visitor(), path)
    exposed = status == 200 and re.search(r'name="passwd"|AdminLogin|id="install', body)
    check(not exposed, f"{path} ne mène ni au back-office ni à l'installeur ({status})")

section("2. Changer l'identifiant dans l'adresse")
for label, path in (
    ("détail d'une commande", "/index.php?controller=order-detail&id_order=1"),
    ("historique des commandes", "/index.php?controller=history"),
    ("adresse d'un client", "/index.php?controller=address&id_address=1"),
    ("facture PDF", "/index.php?controller=pdf-invoice&id_order=1"),
    ("informations du compte", "/index.php?controller=identity"),
):
    status, headers, _ = request_debug_aware(path)
    location = headers.get("Location", "")
    check(status in (301, 302) and ("connexion" in location or "login" in location),
          f"{label} : sans connexion, renvoi vers la page de connexion")
bob = visitor()
cart_post(alice)
check(api_cart(alice)["count"] >= 1, "Alice a un article dans son panier")
bobs = json.loads(request(bob, "/module/slimroom/api?only=cart&id_cart=1&id_customer=1", accept="application/json")[2])
check(bobs["count"] == 0, "Bob ne voit pas le panier d'Alice, même en ajoutant id_cart ou id_customer à l'adresse")
empty_cart(alice)

section("3. Clé secrète dans le navigateur")
# Ce que le navigateur télécharge ne doit contenir aucun secret (une clé publique Stripe « pk_ » est permise).
SECRET = re.compile(
    r"sk_(live|test)_[0-9a-zA-Z]{10,}|rk_live_[0-9a-zA-Z]{10,}|AKIA[0-9A-Z]{16}|ghp_[0-9a-zA-Z]{30,}"
    r"|xox[abp]-[0-9a-zA-Z-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|_COOKIE_KEY_|MYSQL_ROOT_PASSWORD|DB_PASSWORD"
)
assets = [m for m in re.findall(r'(?:src|href)="([^"]+\.(?:js|css)[^"]*)"', page)]
check(len(assets) >= 2, "la page charge le JavaScript et le CSS du front")
for asset in assets + ["/"]:
    _, _, content = request(alice, html.unescape(asset))
    check(not SECRET.search(content), f"aucun secret dans {asset.split('?')[0]}")

section("4. Modifier le prix")
cart_post(alice, price="0.01", product_price="0.01", total="0.01", unit_price="0.01", specific_price="0.01")
check(api_cart(alice)["total"] == product["price"], f"le prix envoyé par le visiteur est ignoré ({product['price']})")
empty_cart(alice)

section("5. Commander une quantité négative")
cart_post(alice, qty=-5)
cart = api_cart(alice)
check(cart["count"] >= 0 and not cart["total"].startswith("-"), "une quantité négative ne fait pas un total négatif")
for _ in range(cart["count"] + 2):
    cart_post(alice, op="down", qty=1, add=1)
cart = api_cart(alice)
check(cart["count"] >= 0 and not cart["total"].startswith("-"),
      "retirer plus qu'il n'y en a s'arrête à la quantité minimale, jamais sous zéro")
status, _, body = cart_post(alice, qty=10**9)
check(api_cart(alice)["count"] < 10**9, "une quantité démesurée est refusée")
empty_cart(alice)

section("6. Faire croire qu'on a payé")
status, headers, body = request_debug_aware("/index.php?controller=order-confirmation&id_cart=1&id_module=1&id_order=1&key=x")
check(status in (301, 302, 403, 404) and "confirm" not in headers.get("Location", "confirm-absent"),
      "une fausse confirmation de commande est refusée")

section("7. Code promo inventé")
before = (cart_post(alice), api_cart(alice))[1]["total"]
for code in ("PROMO100", "' OR 1=1 --", "ADMIN", "-100"):
    request(alice, config["cartUrl"], {"token": config["token"], "addDiscount": 1, "discount_name": code,
                                      "action": "update", "ajax": 1}, accept="application/json")
check(api_cart(alice)["total"] == before, "un code promo inventé ne change pas le total")
empty_cart(alice)

section("8. Devenir administrateur à l'inscription")
# Les clients et l'équipe de la boutique sont deux comptes séparés dans PrestaShop :
# aucun champ du formulaire d'inscription ne mène au back-office. On vérifie que
# l'API ne connaît d'ailleurs aucun champ de rôle.
check("admin" not in json.dumps(api_cart(alice)).lower(), "l'API ne transmet aucune notion de rôle")

section("9. Deviner un mot de passe ou un code")
print("       (à protéger au déploiement : limitation des tentatives, voir docs/securite.md)")

section("10. IA qui ignore ses consignes")
print("       (sans objet : le site n'utilise aucune IA)")

section("11. Script dans un nom")
_, headers, _ = request(alice, "/")
csp = headers.get("Content-Security-Policy", "")
check("script-src 'self'" in csp and "unsafe-inline" not in csp.split("script-src")[1].split(";")[0],
      "la chambre interdit tout script en ligne (un nom piégé ne peut rien exécuter)")
_, _, body = request(alice, "/recherche?s=%3Cscript%3Ealert(1)%3C%2Fscript%3E")
check("<script>alert(1)</script>" not in body, "la recherche du thème n'affiche pas un script tapé par le visiteur")

section("12. Envoyer un faux fichier")
# On dépose un vrai « selfie.php » dans les dossiers où PrestaShop range les fichiers
# envoyés (images, pièces jointes, téléchargements), puis on vérifie qu'il ne s'exécute
# pas quand on l'appelle. Ce test a besoin de la boutique Docker (docker compose).
PLANTED = "<?php echo 'EXECUTE' . '_OK';"


def in_shop(*command):
    return subprocess.run(["docker", "compose", "exec", "-T", "prestashop", *command],
                          capture_output=True, text=True, check=False)


try:
    docker_ready = in_shop("true").returncode == 0
except FileNotFoundError:
    docker_ready = False
if not docker_ready:
    print("       (boutique hors de docker compose : test sauté)")
else:
    for folder in ("img", "img/p", "upload", "download"):
        in_shop("sh", "-c", f'printf "%s" "$1" > {folder}/selfie.php', "sh", PLANTED)
        try:
            _, _, body = request(visitor(), f"/{folder}/selfie.php")
            check("EXECUTE_OK" not in body, f"/{folder}/ : un fichier PHP déposé là ne s'exécute pas")
        finally:
            in_shop("rm", "-f", f"{folder}/selfie.php")

section("13. Fichiers secrets accessibles")
for path in ("/.env", "/.git/config", "/.git/HEAD", "/app/config/parameters.php", "/config/settings.inc.php",
             "/docker-compose.yml", "/Dockerfile", "/composer.json", "/var/logs/", "/phpinfo.php",
             "/modules/slimroom/slimroom.php", "/modules/slimroom/upgrade/upgrade-0.2.0.php"):
    status, _, body = request(visitor(False), path)
    check(status in (403, 404) or (status == 200 and len(body.strip()) == 0), f"{path} n'est pas lisible ({status})")

section("14. Injection SQL")
for query in ("only=cart'", "only=' OR 1=1 --", "id_lang=1 OR 1=1", "id_category=1;DROP TABLE ps_customer",
              "id_shop=1 UNION SELECT passwd FROM ps_employee"):
    status, _, body = request(alice, "/module/slimroom/api?" + urllib.parse.quote(query, safe="="), accept="application/json")
    check(status == 200 and "categories" in json.loads(body), f"API : « {query} » est ignoré")
    check(not re.search(r"SQL syntax|SQLSTATE|mysqli|PDOException", body), "aucune erreur SQL dans la réponse")
_, _, body = request(alice, "/recherche?s=" + urllib.parse.quote("' OR 1=1 -- "))
check(not re.search(r"SQL syntax|SQLSTATE|PDOException", body), "recherche : aucune erreur SQL dans la page")

section("15. Le serveur ne se présente pas")
_, headers, _ = request(alice, "/")
check(not re.search(r"\d", headers.get("Server", "")), f"pas de version dans l'en-tête Server ({headers.get('Server')})")
check("X-Powered-By" not in headers, "pas d'en-tête X-Powered-By (version de PHP)")

section("16. En-têtes de sécurité sur toutes les pages")
for label, path in (("accueil", "/"), ("panier", "/panier?action=show"),
                    ("connexion", "/connexion"), ("page 404", "/nexiste-pas")):
    _, headers, _ = request(visitor(), path)
    check(headers.get("X-Frame-Options") == "SAMEORIGIN" and headers.get("X-Content-Type-Options") == "nosniff",
          f"{label} : ne s'affiche pas dans un autre site, types de fichiers non devinés")

section("17. Cookie de session")
_, headers, _ = request(visitor(), "/")
cookies = [value for key, value in headers.items() if key.lower() == "set-cookie"]
session = next((c for c in cookies if c.startswith("PrestaShop-")), "")
check("HttpOnly" in session, "le cookie de session est hors de portée des scripts (HttpOnly)")
check(re.search(r"SameSite=(Lax|Strict)", session, re.I) is not None,
      "le cookie n'est pas envoyé par un formulaire d'un autre site (SameSite)")

if PRODUCTION:
    section("Production")
    status, headers, _ = request(visitor(False), BASE.replace("https://", "http://", 1) + "/")
    check(status in (301, 302, 307, 308) and headers.get("Location", "").startswith("https://"),
          "http:// renvoie vers https://")
    _, headers, body = request(visitor(), "/")
    check("max-age" in headers.get("Strict-Transport-Security", ""), "HSTS : le navigateur retient de rester en HTTPS")
    check("secure" in session.lower(), "le cookie de session n'est envoyé qu'en HTTPS (Secure)")
    _, _, body = request(visitor(False), "/index.php?controller=order-confirmation&id_cart=1")
    check("[Debug]" not in body, "le mode debug de PrestaShop est coupé")
    status, _, _ = request(visitor(False), "/admin-dev/")
    check(status in (403, 404), "le back-office n'est pas à l'adresse de développement /admin-dev")
else:
    print("\n       (adresse en http : vérifications de production sautées, voir docs/securite.md)")

print(f"\n{checks} vérifications de sécurité réussies sur {BASE}")
