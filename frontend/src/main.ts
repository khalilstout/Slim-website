// L'interface autour de la chambre : barre du haut, panneau (rayon, texte,
// vidéo, panier), notification d'ajout, écran de chargement.
// Direction artistique : une appli de streaming — un rayon se lit comme une
// playlist, chaque article est une petite carte, le panier est la sélection.

import './style.css';
import { loadCharacterModel } from './character';
import { character as characterSettings, interactables, type Interactable } from './config';
import { isBlank, richText } from './richtext';
import { loadRoom } from './room';
import { createShop, type Cart, type CartItem, type Category, type Product } from './shop';
import { createRoomView, type RoomView } from './view';

type Child = Node | string | null | false;

/** Petit utilitaire pour créer du DOM sans innerHTML (les noms de produits viennent de la boutique). */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { class: className, ...rest } = props;
  if (className) el.className = className;
  Object.assign(el, rest);
  for (const child of children) if (child) el.append(child);
  return el;
}

// Icônes : tracés SVG écrits ici, jamais de contenu venu de l'extérieur.
const ICON_PATHS = {
  bag: '<path d="M5 8h14l-1 12H6L5 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  center: '<circle cx="12" cy="12" r="3"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  previous: '<path d="M7 5v14"/><path d="M19 5l-9 7 9 7V5z"/>',
  next: '<path d="M17 5v14"/><path d="M5 5l9 7-9 7V5z"/>',
  disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
  shirt: '<path d="M8 4l4 2 4-2 5 4-3 3-2-1v10H8V10l-2 1-3-3 5-4z"/>',
  frame: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M8 16l3-4 2 2.5 1.5-2L17 16"/>',
  note: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/>',
  back: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
} as const;
type IconName = keyof typeof ICON_PATHS;

function icon(name: IconName, size = 20): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  svg.innerHTML = ICON_PATHS[name];
  return svg;
}

/** Icône de pochette par rayon (slug de la catégorie). Rayon inconnu : une note de musique. */
const CATEGORY_ICONS: Record<string, IconName> = { cds: 'disc', vetements: 'shirt', posters: 'frame' };

/**
 * Pochette d'un article : sa photo si la boutique en fournit une, sinon un
 * dégradé dont la couleur dépend de l'article (toujours la même pour un article donné).
 */
function cover(item: { id: number; image: string | null }, iconName: IconName, className = ''): HTMLElement {
  const el = h('span', { class: `cover ${className}` });
  if (item.image) {
    el.append(h('img', { src: item.image, alt: '', loading: 'lazy' }));
  } else {
    el.style.setProperty('--hue', String((item.id * 47 + 18) % 360));
    el.append(icon(iconName, 22));
  }
  return el;
}

const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`;

const shopItems = interactables.filter((i) => i.action.type === 'shop');

// ----- Structure de la page -----
const app = document.getElementById('app')!;
const shop = createShop(app);

const brand = h(
  'button',
  { class: 'brand', ariaLabel: 'Slim — retour à la chambre' },
  h('span', { class: 'bars', ariaHidden: 'true' }, h('i'), h('i'), h('i'), h('i')),
  h('span', { class: 'brand-name' }, 'SLIM'),
);
const navHome = h('button', {}, 'Accueil');
const navNews = h('button', {}, 'Actus');
const navMerch = h('button', {}, 'Merch');
const badge = h('span', { class: 'badge', hidden: true });
const cartButton = h(
  'button',
  { class: 'cart-button', ariaLabel: 'Panier' },
  icon('bag', 22),
  h('span', { class: 'cart-text' }, 'Panier'),
  badge,
);

const viewEl = h('div', { class: 'view' });
const labelsEl = h('div', { class: 'labels' });
// Mode d'emploi en une ligne, adapté à l'appareil (doigt ou souris).
const touch = window.matchMedia('(pointer: coarse)').matches;
const hint = h(
  'p',
  { class: 'hint', hidden: true },
  ...(touch
    ? ['Touche les objets', 'glisse pour tourner', 'pince pour zoomer']
    : ['Clique sur les objets', 'glisse pour tourner', 'molette pour zoomer']
  ).map((step) => h('span', {}, step)),
);
// Boutons de zoom : rappellent qu'on peut zoomer, et servent sans molette ni pavé tactile.
const tool = (name: IconName, label: string, action: () => void) => {
  const button = h('button', { class: 'round tool', ariaLabel: label, title: label }, icon(name));
  button.addEventListener('click', action);
  return button;
};
const viewTools = h(
  'div',
  { class: 'view-tools' },
  tool('plus', 'Zoomer', () => view?.zoom(1)),
  tool('minus', 'Dézoomer', () => view?.zoom(-1)),
  tool('center', 'Recentrer la chambre', () => view?.recenter()),
);
const loader = h(
  'div',
  { class: 'loader' },
  h('span', { class: 'loader-name' }, 'SLIM'),
  h('span', { class: 'bars big', ariaHidden: 'true' }, h('i'), h('i'), h('i'), h('i'), h('i')),
);
const panel = h('aside', { class: 'panel', hidden: true, tabIndex: -1 });
const toast = h('div', { class: 'toast', role: 'status' });

app.append(
  h('header', { class: 'topbar' }, brand, h('nav', { ariaLabel: 'Navigation' }, navHome, navNews, navMerch), cartButton),
  h('main', { class: 'stage' }, viewEl, labelsEl, hint, viewTools),
  panel,
  toast,
  loader,
);

// ----- État -----
type Section = 'home' | 'news' | 'merch' | 'cart';
let view: RoomView | null = null;
let categories: Promise<Category[]> | null = null;
let toastTimer = 0;
/** Change à chaque ouverture de panneau : une réponse arrivée trop tard est ignorée. */
let panelVersion = 0;

function setSection(section: Section) {
  const current: [HTMLElement, Section][] = [
    [navHome, 'home'],
    [navNews, 'news'],
    [navMerch, 'merch'],
    [cartButton, 'cart'],
  ];
  for (const [button, name] of current) {
    if (name === section) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function loadCategories(): Promise<Category[]> {
  categories ??= shop.getCategories().catch((error) => {
    categories = null; // permet de réessayer au prochain clic
    throw error;
  });
  return categories;
}

/** Notification en bas de l'écran. Avec `item`, elle prend la forme d'une petite carte « ajouté ». */
function showToast(message: string, item?: { cover: HTMLElement; title: string }) {
  toast.replaceChildren();
  if (item) {
    const open = h('button', { class: 'toast-action' }, 'Voir');
    open.addEventListener('click', () => void showCart());
    toast.append(
      item.cover,
      h('span', { class: 'toast-text' }, h('small', {}, message), h('strong', {}, item.title)),
      open,
    );
  } else {
    toast.append(h('span', { class: 'toast-text' }, message));
  }
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('visible'), item ? 3600 : 2600);
}

function updateBadge(cart: Cart) {
  badge.textContent = String(cart.count);
  badge.hidden = cart.count === 0;
  cartButton.setAttribute('aria-label', cart.count ? `Panier, ${plural(cart.count, 'article')}` : 'Panier');
}

interface PanelContent {
  /** Petite ligne au-dessus du titre (« Playlist merch », « Easter egg »…). */
  overline: string;
  title: string;
  /** Ligne sous le titre (« 3 articles »). */
  meta?: string;
  /** Grande pochette à gauche du titre. */
  art?: HTMLElement;
  body: Child[];
  footer?: Child;
  subheader?: Child;
}

function panelHead(content: PanelContent): HTMLElement {
  const close = h('button', { class: 'close', ariaLabel: 'Fermer' }, icon('close'));
  close.addEventListener('click', closePanel);
  return h(
    'div',
    { class: 'panel-head' },
    content.art ?? null,
    h(
      'div',
      { class: 'panel-title' },
      h('p', { class: 'overline' }, content.overline),
      h('h2', {}, content.title),
      content.meta ? h('p', { class: 'meta' }, content.meta) : null,
    ),
    close,
  );
}

function openPanel(content: PanelContent): number {
  const head = panelHead(content); // titre + bouton fermer, toujours présent
  panel.replaceChildren(head, h('div', { class: 'panel-body' }, ...content.body));
  if (content.subheader) head.after(content.subheader); // juste sous l'en-tête
  if (content.footer) panel.append(content.footer);
  panel.setAttribute('aria-label', content.title);
  panel.hidden = false;
  app.classList.add('panel-open');
  hint.hidden = true;
  syncInset();
  return ++panelVersion;
}

function closePanel() {
  leaveNotFound();
  panelVersion++;
  setExpanded(false); // Vue par défaut sur téléphone non étendue
  panel.hidden = true;
  app.classList.remove('panel-open');
  syncInset();
  view?.focus(null);
  setSection('home');
}

function shelfHead(item: Interactable, slug: string, title: string, meta?: string) {
  const iconName = CATEGORY_ICONS[slug] ?? 'note';
  return {
    overline: 'Playlist merch',
    title,
    meta,
    art: cover({ id: shopItems.indexOf(item) + 3, image: null }, iconName, 'large'),
    footer: sectionTabs(item),
  };
}

/** Indique à la vue 3D la place que prend le panneau, pour qu'elle recentre la chambre à côté. */
function syncInset() {
  if (panel.hidden) return view?.setInset(0, 0);
  if (isPhone()) {
    // Volet étendu : la chambre est cachée, on garde son cadrage actuel.
    if (app.classList.contains('panel-expanded')) return;
    return view?.setInset(0, sheetHeights().collapsed);
  }
  const box = panel.getBoundingClientRect();
  view?.setInset(window.innerWidth - box.left, 0);
}

const message = (text: string) => h('p', { class: 'muted' }, text);
function bindAddToCart(
  button: HTMLButtonElement,
  product: Product,
  iconName: IconName,
  restore: IconName,
  size = 20,
) {
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      updateBadge(await shop.add(product));
      showToast('Ajouté au panier', { cover: cover(product, iconName, 'small'), title: product.name });
      button.replaceChildren(icon('check', size));
      button.classList.add('done');
      window.setTimeout(() => {
        button.replaceChildren(icon(restore, size));
        button.classList.remove('done');
      }, 1400);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Impossible d'ajouter au panier");
    } finally {
      button.disabled = false;
    }
  });
}
// ----- Rayon : une playlist d'articles -----
function productRow(product: Product, index: number, category: Category, onOpen: () => void): HTMLElement {
  const iconName = CATEGORY_ICONS[category.slug] ?? 'note';
  const add = h('button', { class: 'round add', ariaLabel: `Ajouter ${product.name} au panier` }, icon('plus'));
  bindAddToCart(add, product, iconName, 'plus');
  // Le clic sur « + » ne doit pas remonter à la ligne (qui ouvrirait la fiche). On ne
  // peut pas s'en remettre à `closest('.add')` dans la ligne : l'ajout peut se terminer
  // avant que le clic n'y arrive, et l'icône cliquée a alors déjà été remplacée.
  add.addEventListener('click', (event) => event.stopPropagation());

  const row = h(
    'li',
    { class: 'track' },
    h('span', { class: 'track-index', ariaHidden: 'true' }, String(index + 1).padStart(2, '0')),
    cover(product, iconName),
    // un vrai <button> : accessible au clavier (Tab + Entrée)
    h('button', { class: 'track-text' }, h('strong', {}, product.name), h('small', {}, category.name)),
    h('span', { class: 'price' }, product.price),
    add,
  );
  // toute la ligne est cliquable (le bouton « + » arrête son clic, voir plus haut)
  row.addEventListener('click', onOpen);
  return row;
}
// ----- Fiche détaillée d'un article -----
function showProduct(item: Interactable, category: Category, index: number) {
  const products = category.products;
  const product = products[index];
  if (!product) return void showShop(item, category.slug);
  const iconName = CATEGORY_ICONS[category.slug] ?? 'note';

  // En-tête : retour à la liste
  const back = h('button', { class: 'detail-back' }, icon('back', 22), h('span', {}, 'Retour à la liste'));
  back.addEventListener('click', () => showShop(item, category.slug));

  // Titre et prix
  const titleBlock = h(
    'div',
    { class: 'detail-title' },
    h('h2', {}, product.name),
    h('p', { class: 'meta' }, category.name),
    h(
      'p',
      { class: 'detail-prices' },
      h('span', { class: 'price' }, product.price),
    ),
  );

  // Barre de position dans le rayon (comme la progression d'un morceau)
  const progress = h('div', { class: 'detail-progress', ariaHidden: 'true' });
  progress.style.setProperty('--progress', `${((index + 1) / products.length) * 100}%`);

  // Article précédent / suivant (en boucle), et bouton d'achat au centre
  const skip = (delta: number, symbol: IconName, verb: string) => {
    if (products.length < 2) return h('span', {}); // garde la mise en page
    const target = (index + delta + products.length) % products.length;
    const button = h('button', {
      class: 'detail-skip',
      ariaLabel: `${verb} : ${products[target].name}`,
    }, icon(symbol, 28));
    button.addEventListener('click', () => showProduct(item, category, target));
    return button;
  };
  const buy = h('button', { class: 'detail-buy', ariaLabel: `Ajouter ${product.name} au panier` }, icon('bag', 30));
  bindAddToCart(buy, product, iconName, 'bag', 30);
  const controls = h('div', { class: 'detail-controls' }, skip(-1, 'previous', 'Article précédent'), buy, skip(1, 'next', 'Article suivant'));
  const subheader = h('div', { class: 'detail-header' }, back);

  openPanel({
    ...shelfHead(item, category.slug, category.name, plural(products.length, 'article')),
    subheader,
    body: [
      h('div', { class: 'detail-hero' },
        h('div', { class: 'detail-art' }, cover(product, iconName, 'large')),
        titleBlock,
        progress,
        controls,
      ),
      // Textes du back-office : mise en forme simple gardée, tout le reste filtré (richtext.ts).
      isBlank(product.description_short) ? null : h('div', { class: 'detail-description' }, richText(product.description_short ?? '')),
      isBlank(product.description) ? null : h('div', { class: 'detail-description' }, richText(product.description ?? '')),
    ],
  });
}

/**
 * Onglets en bas du panneau : toutes les rubriques (les objets à bulle), pour passer
 * de l'une à l'autre en un geste. Rien pour un easter egg, qui n'est pas une rubrique.
 */
function sectionTabs(item: Interactable): HTMLElement | null {
  const sections = interactables.filter((entry) => entry.label);
  if (!item.label || sections.length < 2) return null;
  return h(
    'nav',
    { class: 'panel-tabs', ariaLabel: 'Rubriques' },
    ...sections.map((entry) => {
      const tab = h('button', { class: 'panel-tab' }, entry.label ?? '');
      if (entry === item) tab.setAttribute('aria-current', 'page');
      else tab.addEventListener('click', () => select(entry.id));
      return tab;
    }),
  );
}

async function showShop(item: Interactable, slug: string) {
  const head = (title: string, meta?: string) => shelfHead(item, slug, title, meta);
  const title = item.label ?? slug;
  const version = openPanel({ ...head(title), body: [message('Chargement…')] });
  try {
    const category = (await loadCategories()).find((c) => c.slug === slug);
    if (version !== panelVersion) return;
    const count = category?.products.length ?? 0;
    openPanel({
      ...head(category?.name ?? title, count ? plural(count, 'article') : undefined),
      body:
        category && count
          ? [
            h(
              'ol',
              { class: 'tracks' },
              ...category.products.map((p, i) =>
                productRow(p, i, category, () => showProduct(item, category, i)),
              ),
            ),
          ]
          : [message('Rien à vendre ici pour le moment.')],
    });
  } catch {
    if (version === panelVersion) {
      openPanel({ ...head(title), body: [message('La boutique ne répond pas. Réessaie dans un instant.')] });
    }
  }
}

function paragraphs(text: string): HTMLElement[] {
  return text.split('\n\n').map((part) => h('p', {}, part));
}

function select(id: string) {
  const item = interactables.find((i) => i.id === id);
  if (!item) return;
  leaveNotFound();
  view?.focus(id);
  const action = item.action;
  // Un objet avec bulle est une rubrique ; sans bulle, c'est un secret à trouver.
  const overline = item.label ? 'À la une' : 'Easter egg';
  const art = h('span', { class: 'cover large plain' }, icon(item.label ? 'note' : 'spark', 22));
  if (action.type === 'shop') {
    setSection('merch');
    void showShop(item, action.category);
  } else if (action.type === 'text') {
    setSection(id === 'computer' ? 'news' : 'home');
    openPanel({ overline, title: action.title, art, body: paragraphs(action.body), footer: sectionTabs(item) });
  } else {
    setSection('home');
    const frame = h('iframe', {
      src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(action.youtubeId)}`,
      title: action.title,
      allow: 'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture',
      allowFullscreen: true,
      referrerPolicy: 'strict-origin-when-cross-origin',
    });
    openPanel({
      overline,
      title: action.title,
      art,
      body: [h('div', { class: 'video' }, frame), ...(action.body ? paragraphs(action.body) : [])],
    });
  }
}

// ----- Panier -----
function cartRow(item: CartItem, onChange: (quantity: number) => void): HTMLElement {
  const step = (iconName: IconName, label: string, quantity: number) => {
    const button = h('button', { class: 'round', ariaLabel: `${label} : ${item.name}` }, icon(iconName, 16));
    button.addEventListener('click', () => onChange(quantity));
    return button;
  };
  return h(
    'li',
    { class: 'track' },
    cover(item, 'bag'),
    h(
      'span',
      { class: 'track-text' },
      h('strong', {}, item.name),
      h('small', {}, [item.detail, item.price].filter(Boolean).join(' · ')),
    ),
    h(
      'span',
      { class: 'stepper' },
      step('minus', item.quantity > 1 ? 'Retirer un exemplaire' : 'Retirer du panier', item.quantity - 1),
      h('span', { class: 'quantity', ariaLabel: `Quantité : ${item.quantity}` }, String(item.quantity)),
      step('plus', 'Ajouter un exemplaire', item.quantity + 1),
    ),
    h('span', { class: 'price' }, item.total),
  );
}

function renderCart(cart: Cart) {
  updateBadge(cart);
  const head = { overline: 'Ta sélection', title: 'Panier', art: h('span', { class: 'cover large plain' }, icon('bag', 22)) };
  if (!cart.items.length) {
    const browse = h('button', { class: 'pill' }, 'Voir le merch');
    browse.addEventListener('click', () => shopItems[0] && select(shopItems[0].id));
    openPanel({ ...head, body: [message('Ton panier est vide.'), shopItems.length ? browse : null] });
    return;
  }
  const list = h('ul', { class: 'tracks' });
  const change = async (item: CartItem, quantity: number) => {
    list.classList.add('busy');
    list.querySelectorAll('button').forEach((button) => (button.disabled = true));
    try {
      const next = await shop.setQuantity(item, quantity);
      if (!panel.hidden && panel.contains(list)) renderCart(next);
      else updateBadge(next);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Impossible de modifier le panier');
      list.classList.remove('busy');
      list.querySelectorAll('button').forEach((button) => (button.disabled = false));
    }
  };
  list.append(...cart.items.map((item) => cartRow(item, (quantity) => void change(item, quantity))));
  const checkout = cart.checkoutUrl
    ? h('a', { class: 'pill primary', href: cart.checkoutUrl }, 'Commander')
    : h('p', { class: 'muted small' }, 'Version de démonstration : le paiement se fait sur la vraie boutique.');
  openPanel({
    ...head,
    meta: `${plural(cart.count, 'article')} · ${cart.total}`,
    body: [list],
    footer: h(
      'div',
      { class: 'panel-total' },
      h('p', { class: 'total' }, h('span', {}, 'Total'), h('strong', {}, cart.total)),
      checkout,
    ),
  });
}

async function showCart() {
  leaveNotFound();
  view?.focus(null);
  setSection('cart');
  toast.classList.remove('visible');
  const version = openPanel({ overline: 'Ta sélection', title: 'Panier', body: [message('Chargement…')] });
  try {
    const cart = await shop.getCart();
    if (version === panelVersion) renderCart(cart);
  } catch {
    if (version === panelVersion) {
      openPanel({ overline: 'Ta sélection', title: 'Panier', body: [message('Le panier ne répond pas. Réessaie dans un instant.')] });
    }
  }
}

// ----- Événements -----
brand.addEventListener('click', closePanel);
navHome.addEventListener('click', closePanel);
navNews.addEventListener('click', () => select('computer'));
navMerch.addEventListener('click', () => shopItems[0] && select(shopItems[0].id));
cartButton.addEventListener('click', () => void showCart());
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !panel.hidden) closePanel();
});

window.addEventListener('hashchange', () => openLinked());
window.addEventListener('resize', syncInset);

// ----- Démarrage -----
setSection('home');
shop.getCart().then(updateBadge, () => undefined);

/** Lien direct : https://…/#cd-stack ouvre le panneau des CDs, #panier ouvre le panier. */
// ----- Page d'erreur 404 -----
// Sur une adresse inconnue, PrestaShop affiche la chambre avec data-not-found
// (l'adresse de l'accueil) : on ouvre un panneau « page introuvable ».
let notFoundHome = app.dataset.notFound ?? null;

function showNotFound() {
  const explore = h('button', { class: 'pill primary' }, 'Explorer la chambre');
  explore.addEventListener('click', closePanel);
  openPanel({
    overline: 'Erreur 404',
    title: 'Page introuvable',
    art: h('span', { class: 'cover large plain' }, icon('spark', 22)),
    body: [
      message("Cette page n'existe pas, ou plus. Tout le reste est dans la chambre : clique sur les objets pour explorer."),
      explore,
    ],
  });
}

/** En quittant la page d'erreur, la barre d'adresse revient à l'accueil. */
function leaveNotFound() {
  if (notFoundHome === null) return;
  try {
    const home = new URL(notFoundHome, location.href);
    if (home.origin === location.origin) history.replaceState(null, '', home.pathname + home.search + location.hash);
  } catch {
    // adresse illisible : on laisse la barre d'adresse telle quelle
  }
  notFoundHome = null;
}

function openLinked() {
  let linked: string;
  try {
    linked = decodeURIComponent(location.hash.slice(1));
  } catch {
    return; // adresse mal formée : on reste sur la chambre
  }
  if (linked === 'panier') void showCart();
  else if (linked) select(linked);
}

// Le bonhomme est un plus : s'il ne se charge pas, la chambre s'affiche sans lui.
const characterModel = characterSettings.enabled
  ? loadCharacterModel().catch((error) => {
    console.warn('[character] modèle non chargé', error);
    return null;
  })
  : Promise.resolve(null);

Promise.all([loadRoom(), characterModel])
  .then(([room, bonhomme]) => {
    view = createRoomView(viewEl, labelsEl, room, interactables, select, bonhomme);
    syncInset();
    // L'indication n'apparaît qu'une fois l'animation d'arrivée terminée.
    void view.ready.then(() => (hint.hidden = !panel.hidden));
  })
  .catch((error) => {
    // Pas de 3D (WebGL indisponible, fichier manquant) : le menu reste utilisable.
    console.error(error);
    app.classList.add('no-3d');
    hint.textContent = "La chambre en 3D n'a pas pu s'afficher : passe par le menu.";
    hint.hidden = false;
  })
  .finally(() => {
    loader.classList.add('done');
    if (notFoundHome !== null) showNotFound();
    else openLinked();
  });

// ----- Téléphone : le volet peut s'étendre en plein écran -----
function isPhone() {
  return window.matchMedia('(max-width: 760px)').matches;
}

function setExpanded(value: boolean) {
  app.classList.toggle('panel-expanded', value);
}

// ----- Téléphone : volet extensible, qui suit le doigt -----
const COLLAPSED_RATIO = 0.58; // même valeur que `height: 58dvh` dans le CSS

function sheetHeights() {
  const topbar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar')) || 64;
  return {
    collapsed: window.innerHeight * COLLAPSED_RATIO,
    expanded: window.innerHeight - topbar - 4, // même calcul que `.panel-expanded .panel`
  };
}

function setupSheetGesture() {
  const START = 6;      // px de mouvement avant de décider quel geste c'est
  const FLICK = 0.35;   // px/ms : au-dessus, le sens du geste décide, pas la position
  interface Gesture {
    startX: number;
    startY: number;
    originY: number;       // point de départ du glissement (peut différer du toucher initial)
    originHeight: number;
    fromBody: boolean;
    mode: 'pending' | 'drag' | 'scroll';
    samples: { y: number; t: number }[];
  }
  let gesture: Gesture | null = null;
  const body = () => panel.querySelector<HTMLElement>('.panel-body');

  panel.addEventListener(
    'touchstart',
    (event) => {
      if (!isPhone() || event.touches.length !== 1) return;
      const touch = event.touches[0];
      gesture = {
        startX: touch.clientX,
        startY: touch.clientY,
        originY: touch.clientY,
        originHeight: panel.getBoundingClientRect().height,
        fromBody: body()?.contains(event.target as Node) ?? false,
        mode: 'pending',
        samples: [{ y: touch.clientY, t: event.timeStamp }],
      };
    },
    { passive: true },
  );

  panel.addEventListener(
    'touchmove',
    (event) => {
      if (!gesture) return;
      const touch = event.touches[0];
      const dx = touch.clientX - gesture.startX;
      const dy = touch.clientY - gesture.startY;

      if (gesture.mode === 'pending') {
        if (Math.hypot(dx, dy) < START) return;
        if (Math.abs(dx) > Math.abs(dy)) {
          gesture.mode = 'scroll'; // geste horizontal : on n'y touche pas
          return;
        }
        const expanded = app.classList.contains('panel-expanded');
        const atTop = !gesture.fromBody || (body()?.scrollTop ?? 0) <= 0;
        // Réduit : tout geste vertical déplace le volet.
        // Étendu : seulement un geste vers le bas quand le contenu est tout en haut ; sinon on défile.
        const drag = expanded ? dy > 0 && atTop : true;
        gesture.mode = drag ? 'drag' : 'scroll';
        if (!drag) return;
        // On repart d'ici pour que le volet ne fasse pas de saut.
        gesture.originY = touch.clientY;
        gesture.originHeight = panel.getBoundingClientRect().height;
        panel.style.transition = 'none';
      }
      if (gesture.mode !== 'drag') return;

      event.preventDefault(); // empêche le défilement natif pendant le glissement
      const { collapsed, expanded } = sheetHeights();
      const height = gesture.originHeight - (touch.clientY - gesture.originY);
      panel.style.height = `${Math.min(expanded, Math.max(collapsed, height))}px`;

      gesture.samples.push({ y: touch.clientY, t: event.timeStamp });
      const recent = event.timeStamp - 100; // la vitesse se mesure sur les 100 dernières ms
      gesture.samples = gesture.samples.filter((sample) => sample.t >= recent);
    },
    { passive: false },
  );

  const finish = () => {
    const done = gesture;
    gesture = null;
    if (!done || done.mode !== 'drag') return;
    const { collapsed, expanded } = sheetHeights();
    const current = panel.getBoundingClientRect().height;
    const first = done.samples[0];
    const last = done.samples[done.samples.length - 1];
    const velocity = last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0; // négatif = vers le haut
    const expand = Math.abs(velocity) > FLICK ? velocity < 0 : current > (collapsed + expanded) / 2;
    // On rend la main au CSS : la classe fixe la hauteur finale, et la transition anime le reste.
    panel.style.transition = '';
    panel.style.height = '';
    setExpanded(expand);
    syncInset();
  };
  panel.addEventListener('touchend', finish, { passive: true });
  panel.addEventListener('touchcancel', finish, { passive: true });

  // Un appui sur la poignée bascule aussi l'état.
  panel.addEventListener('click', (event) => {
    if (!isPhone()) return;
    if (event.clientY - panel.getBoundingClientRect().top < 24) {
      setExpanded(!app.classList.contains('panel-expanded'));
      syncInset();
    }
  });
}

setupSheetGesture();