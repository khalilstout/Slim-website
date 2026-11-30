// Textes mis en forme venus de la boutique (récapitulatif et description d'un produit).
// PrestaShop les envoie en HTML. On n'insère jamais ce HTML tel quel : on le lit
// avec DOMParser (qui n'exécute rien et ne charge rien), puis on reconstruit une
// copie qui ne garde que quelques balises de mise en forme, sans aucun attribut.
// Tout le reste disparaît : scripts, styles, images, iframes, onclick=, style=…
// Pour autoriser une balise de plus : l'ajouter à ALLOWED (et vérifier les tests).

/** Balises gardées, et la balise produite (b devient strong, i devient em). */
const ALLOWED: Record<string, keyof HTMLElementTagNameMap> = {
  P: 'p',
  BR: 'br',
  STRONG: 'strong',
  B: 'strong',
  EM: 'em',
  I: 'em',
  U: 'u',
  UL: 'ul',
  OL: 'ol',
  LI: 'li',
  A: 'a',
};

/** Balises supprimées avec tout leur contenu (le reste est « déballé » : on garde son texte). */
const DROPPED = new Set([
  'SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH',
  'TITLE', 'TEXTAREA', 'SELECT', 'BUTTON', 'FORM', 'HEAD',
]);

/** Profondeur maximale : un texte anormalement imbriqué est tronqué plutôt que de bloquer la page. */
const MAX_DEPTH = 20;

/** Seuls les liens web et e-mail sont gardés (pas de javascript:, data:…). */
function safeHref(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, location.href);
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function copy(source: Node, target: Node, depth: number): void {
  if (depth > MAX_DEPTH) return;
  for (const node of Array.from(source.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      target.appendChild(document.createTextNode(node.textContent ?? ''));
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue; // commentaires, etc.
    const element = node as Element;
    const tag = element.tagName.toUpperCase();
    if (DROPPED.has(tag)) continue;
    const allowed = ALLOWED[tag];
    if (!allowed) {
      copy(element, target, depth + 1); // balise inconnue : on garde seulement son contenu
      continue;
    }
    const clean = document.createElement(allowed);
    if (allowed === 'a') {
      const href = safeHref(element.getAttribute('href'));
      if (!href) {
        copy(element, target, depth + 1); // lien douteux : le texte reste, le lien part
        continue;
      }
      clean.setAttribute('href', href);
      clean.setAttribute('target', '_blank');
      clean.setAttribute('rel', 'noopener noreferrer');
    }
    copy(element, clean, depth + 1);
    target.appendChild(clean);
  }
}

/**
 * Transforme le texte d'un produit en contenu affichable sans risque.
 * Du HTML (PrestaShop) garde sa mise en forme autorisée ; un texte sans balise
 * (produits de démonstration) est découpé en paragraphes aux lignes vides.
 */
export function richText(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  if (!/<[a-z!/]/i.test(text)) {
    for (const part of text.split(/\n\s*\n/)) {
      if (!part.trim()) continue;
      const paragraph = document.createElement('p');
      paragraph.textContent = part.trim();
      fragment.appendChild(paragraph);
    }
    return fragment;
  }
  const parsed = new DOMParser().parseFromString(text, 'text/html');
  copy(parsed.body, fragment, 0);
  return fragment;
}

/** Vrai si le texte n'affiche rien (vide, ou seulement des balises vides comme « <p></p> »). */
export function isBlank(text: string | undefined): boolean {
  return !text || !richText(text).textContent?.trim();
}
