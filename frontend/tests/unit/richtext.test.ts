// Filtre des textes de produits : la mise en forme simple passe, rien d'exécutable ne passe.
import { describe, expect, it } from 'vitest';
import { isBlank, richText } from '../../src/richtext';

/** Le HTML produit par le filtre, pour comparer facilement. */
function render(text: string): string {
  const box = document.createElement('div');
  box.append(richText(text));
  return box.innerHTML;
}

describe('mise en forme gardée', () => {
  it('garde paragraphes, gras, italique, souligné, listes et retours à la ligne', () => {
    expect(render('<p>Un <strong>CD</strong> <em>rare</em> <u>signé</u><br>2024</p>')).toBe(
      '<p>Un <strong>CD</strong> <em>rare</em> <u>signé</u><br>2024</p>',
    );
    expect(render('<ul><li>Un</li><li>Deux</li></ul><ol><li>Trois</li></ol>')).toBe(
      '<ul><li>Un</li><li>Deux</li></ul><ol><li>Trois</li></ol>',
    );
  });

  it('remplace b et i par strong et em', () => {
    expect(render('<b>gras</b> <i>penché</i>')).toBe('<strong>gras</strong> <em>penché</em>');
  });

  it('garde le texte des balises inconnues, sans la balise', () => {
    expect(render('<p><span style="color:red">rouge</span> <h3>Titre</h3></p>')).toBe('<p>rouge </p>Titre<p></p>');
    expect(render('<div class="x"><font color="red">vieux</font></div>')).toBe('vieux');
  });

  it('découpe un texte sans balise en paragraphes', () => {
    expect(render('Premier\n \nSecond')).toBe('<p>Premier</p><p>Second</p>');
    expect(render('Un < deux')).toBe('<p>Un &lt; deux</p>');
  });

  it('garde les liens web, ouverts dans un nouvel onglet', () => {
    expect(render('<a href="https://example.com/x" title="t" onclick="x()">site</a>')).toBe(
      '<a href="https://example.com/x" target="_blank" rel="noopener noreferrer">site</a>',
    );
  });
});

describe('rien d’exécutable ne passe', () => {
  const hostile = [
    '<script>window.__pwned=1</script>',
    '<img src=x onerror="window.__pwned=1">',
    '<svg onload="window.__pwned=1"><circle/></svg>',
    '<iframe src="javascript:alert(1)"></iframe>',
    '<style>body{display:none}</style>',
    '<p onclick="x()" style="position:fixed" class="panel" id="app">texte</p>',
    '<b onmouseover="x()">gras</b>',
    '<a href="javascript:alert(1)">clic</a>',
    '<a href=" JaVaScRiPt:alert(1)">clic</a>',
    '<a href="data:text/html,<script>alert(1)</script>">clic</a>',
    '<form action="https://evil.example"><input name="x"><button>Envoyer</button></form>',
    '<template><img src=x onerror=alert(1)></template>',
    '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
    '<!-- <script>alert(1)</script> -->',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
  ];

  for (const html of hostile) {
    it(`neutralise ${html.slice(0, 40)}`, () => {
      const out = render(html);
      expect(out).not.toMatch(/<(script|img|svg|iframe|style|form|input|button|template|math)\b/i);
      expect(out).not.toMatch(/\son\w+=|style=|class=|id=|javascript:|data:/i);
    });
  }

  it('retire tous les attributs des balises gardées', () => {
    expect(render('<p onclick="x()" style="color:red" class="a">t</p>')).toBe('<p>t</p>');
  });

  it('un lien interdit garde son texte', () => {
    expect(render('<a href="javascript:alert(1)">clic</a>')).toBe('clic');
  });

  it('tronque un texte imbriqué à l’excès au lieu de bloquer', () => {
    const deep = '<b>'.repeat(500) + 'fond' + '</b>'.repeat(500);
    expect(() => render(deep)).not.toThrow();
  });
});

describe('isBlank', () => {
  it('reconnaît les textes qui n’affichent rien', () => {
    expect(isBlank(undefined)).toBe(true);
    expect(isBlank('')).toBe(true);
    expect(isBlank('<p></p>')).toBe(true);
    expect(isBlank('<p> <br> </p>')).toBe(true);
    expect(isBlank('<script>x</script>')).toBe(true);
    expect(isBlank('<p>Oui</p>')).toBe(false);
  });
});
