# Sécurité

Ce qu'un attaquant essaie en premier sur une boutique en ligne, ce qui nous en
protège, et comment c'est vérifié. Les numéros 1 à 14 suivent la liste classique
des attaques contre les sites faits vite (« vibe-codés »). Les suivants sont des
précautions en plus.

**Le principe** : tout ce qui touche à l'argent (prix, panier, codes promo,
commandes, paiement, comptes) est fait par PrestaShop, jamais par notre code.
Le navigateur ne fait qu'afficher et envoyer les mêmes requêtes que les boutons
d'un thème PrestaShop. Notre module ne fait que **lire** (l'API) et afficher la
chambre.

## Vérifier

```sh
python3 tests/integration/smoke.py      # la boutique marche
python3 tests/integration/security.py   # les attaques ci-dessous échouent
```

`security.py` rejoue chaque attaque sur la boutique locale (http://localhost:8080
par défaut, ou l'adresse donnée en argument) et s'arrête à la première qui
réussit. La CI le lance à chaque commit (job « Intégration »). Sur une adresse
en `https://`, il ajoute les vérifications de production (fin de cette page).

## Les attaques, une par une

| # | L'attaque | Ce qui protège | Vérifié par |
| --- | --- | --- | --- |
| 1 | Taper `/admin` dans l'adresse | Le back-office est dans un dossier au nom choisi (`PS_FOLDER_ADMIN`). L'installeur est supprimé après l'installation. | `security.py` §1 |
| 2 | Changer un numéro dans l'adresse (`id_order=2`) pour voir la commande d'un autre | Les pages de compte et de commande de PrestaShop exigent d'être connecté et vérifient le propriétaire. L'API du module ne lit que le panier de la session en cours, et ignore tout identifiant passé dans l'adresse. | `security.py` §2 |
| 3 | Trouver une clé secrète dans le code envoyé au navigateur | Le front ne contient aucun secret : il ne connaît que l'adresse de l'API et un jeton de session. Les secrets (base de données, paiement) restent sur le serveur. | `security.py` §3 (cherche les formes connues de clés dans les fichiers servis), Gitleaks dans `security.yml` |
| 4 | Envoyer un autre prix avec l'ajout au panier | Le prix vient toujours de la base de PrestaShop. Un prix envoyé par le navigateur est ignoré. | `security.py` §4 |
| 5 | Commander −1 article | PrestaShop prend la valeur absolue d'une quantité, refuse 0, et ne descend pas sous la quantité minimale. Les quantités démesurées sont refusées (stock). | `security.py` §5 |
| 6 | Faire croire qu'on a payé (appeler la page de confirmation) | Une commande n'est créée que par le module de paiement, après confirmation du prestataire. Une fausse page de confirmation renvoie ailleurs. **À garder en tête en installant Stripe ou SumUp** : utiliser le module officiel, qui vérifie la signature des notifications du prestataire. Ne jamais valider une commande sur le seul retour du navigateur. | `security.py` §6 |
| 7 | Inventer un code promo, ou en cumuler | Les codes sont des « règles panier » du back-office : un code inconnu est refusé. **Au moment de créer de vrais codes** : quantité totale et quantité par client limitées, date de fin, cumul désactivé (onglet « Conditions » et « Actions » de la règle). | `security.py` §7 |
| 8 | Se donner les droits d'administrateur en s'inscrivant | Dans PrestaShop, les clients et l'équipe de la boutique sont deux types de comptes séparés : aucun champ d'inscription ne mène au back-office. Les comptes de l'équipe se créent dans le back-office, avec un profil aux droits limités pour qui n'a pas besoin de tout. | Conception de PrestaShop ; `security.py` §8 vérifie que l'API ne parle pas de rôles |
| 9 | Deviner un mot de passe ou un code à force d'essais | **À mettre en place au déploiement**, devant le site : limitation du nombre de tentatives de connexion (pare-feu applicatif ou proxy de l'hébergeur, Cloudflare…). En attendant : mots de passe longs et uniques pour le back-office, dossier d'administration non devinable (§1), et accès au back-office restreint si l'hébergeur le permet (adresse IP ou mot de passe supplémentaire). | Pas de test automatique : dépend de l'hébergement |
| 10 | Faire ignorer ses consignes à une IA du site | Sans objet : le site n'utilise aucune IA. Si un jour un assistant est ajouté : ne jamais lui donner accès aux commandes ou aux comptes, et traiter ce qu'il répond comme du texte venant d'un visiteur. | — |
| 11 | Mettre un script dans un nom (pseudo, produit, description) | Le front insère tous les textes comme du texte. Seules les descriptions de produits gardent une mise en forme simple, filtrée balise par balise (`frontend/src/richtext.ts`). La politique de sécurité de la page interdit tout script en ligne : même un script qui passerait ne s'exécuterait pas. | `security.py` §11, tests navigateur avec des noms et descriptions piégés (`prestashop.spec.ts`), tests unitaires `richtext.test.ts` |
| 12 | Envoyer un faux fichier (`selfie.php`) pour l'exécuter | Notre site n'accepte aucun fichier. PrestaShop renomme les fichiers envoyés (pièces jointes, personnalisations) et interdit l'exécution de PHP dans ses dossiers d'images, d'envois et de téléchargements. | `security.py` §12 : dépose un vrai `selfie.php` dans chacun de ces dossiers et vérifie qu'il ne s'exécute pas |
| 13 | Récupérer le `.env` (ou d'autres fichiers secrets) | `.env` est ignoré par git, et la CI échoue si un `.env` est commité. Gitleaks fouille tout l'historique à la recherche de secrets. Côté serveur, les fichiers de configuration, `.git`, les journaux et le code des modules ne sont pas lisibles depuis le web. | Job « Dockerfile et workflows » de `ci.yml`, Gitleaks, `security.py` §13 |
| 14 | Injecter du SQL dans un paramètre | Notre API ne construit aucune requête SQL : elle passe par les objets de PrestaShop, et tout identifiant est converti en nombre. Les paramètres inconnus sont ignorés. | `security.py` §14, Semgrep et CodeQL dans `security.yml` |

## Précautions en plus

| # | Quoi | Où | Vérifié par |
| --- | --- | --- | --- |
| 15 | Le serveur ne donne pas ses versions d'Apache et de PHP : on ne peut pas viser directement les failles d'une version | `Dockerfile` (`ServerTokens Prod`, `expose_php = Off`) | `security.py` §15 |
| 16 | En-têtes de sécurité sur **toutes** les pages, pas seulement la chambre : pas d'affichage dans le cadre d'un autre site (vol de clics), pas de devinette du type des fichiers, caméra et micro refusés, HTTPS retenu par le navigateur (HSTS) une fois en ligne | `sendSecurityHeaders` dans `slimroom.php` | `security.py` §16 |
| 17 | Cookie de session inaccessible aux scripts (`HttpOnly`) et non envoyé par les formulaires d'autres sites (`SameSite`) : c'est aussi ce qui empêche un autre site de remplir le panier d'un visiteur | Réglage par défaut de PrestaShop | `security.py` §17 |
| — | Dépendances et image à jour | Dependabot (`.github/dependabot.yml`), Trivy dans `security.yml` | Chaque lundi et à chaque commit |

## Avant la mise en ligne

En plus de [deploiement.md](deploiement.md), une fois la boutique en ligne,
lancer `python3 tests/integration/security.py https://<le-domaine>`. Sur une
adresse en https, le script vérifie en plus :

- que `http://` renvoie vers `https://` et que HSTS est actif ;
- que le cookie de session porte `Secure` (envoyé seulement en HTTPS) ;
- que le mode debug de PrestaShop est coupé (`PS_DEV_MODE: 0`) ;
- que le back-office n'est plus à l'adresse de développement `/admin-dev`.

Et à faire à la main, une fois :

- [ ] Mots de passe longs et uniques pour tous les comptes du back-office, et un
      compte par personne (pas de compte partagé).
- [ ] Limitation des tentatives de connexion devant le site (§9).
- [ ] Réglage « Utiliser la bibliothèque HTMLPurifier » laissé activé
      (Paramètres de la boutique → Général).
- [ ] Module de paiement officiel, notifications du prestataire vérifiées (§6).
- [ ] Codes promo limités en quantité, par client et dans le temps (§7).
- [ ] Sauvegardes de la base et des fichiers, avec un essai de restauration.

## Ajouter une vérification

Ajouter un bloc dans `tests/integration/security.py`, sur le modèle des autres
(`section(...)`, puis des `check(condition, "ce qui doit être vrai")`), et une
ligne dans le tableau ci-dessus.
