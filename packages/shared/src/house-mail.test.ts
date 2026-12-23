import { describe, expect, it } from 'vitest';
import type { ConnectDesign } from './connect-site';
import { houseMail, houseMailHtml } from './house-mail';

const design = {
  font: 'Classique',
  accent: '#1d2766',
  paper: '#f2dc6b',
  title: 'La Cantine <du> Coin',
  signature: '',
} as ConnectDesign;
const content = {
  text: 'Bonjour,\nhttps://r.example/a?x=1&y=2\nhttps://u.example/stop',
  reservationUrl: 'https://r.example/a?x=1&y=2',
  unsubscribeUrl: 'https://u.example/stop',
};

describe('e-mail aux couleurs de la maison', () => {
  it('prend la forme, les couleurs et le nom du site, sans laisser passer de HTML', () => {
    const html = houseMailHtml(houseMail(design, 'Joue <b>', 'jeudi'), content);
    expect(html).toContain('background:#f2dc6b');
    expect(html).toContain('La Cantine &lt;du&gt; Coin');
    expect(html).toContain('Joue &lt;b&gt;');
    expect(html).toContain('>jeudi</div>');
    expect(html).toMatch(/background:#1d2766[^>]*>Réserver une table<\/a>/);
    expect(html).toContain('>Se désinscrire</a>');
  });

  it('fait de « Moderne » une enseigne, sans le grand jour', () => {
    const html = houseMailHtml(houseMail({ ...design, font: 'Moderne' }, 'Joue', 'jeudi'), {
      ...content,
      logoSrc: 'cid:logo',
      photoSrc: 'cid:photo',
    });
    expect(html).toContain('bgcolor="#1d2766"');
    expect(html).toContain('src="cid:logo"');
    expect(html).toContain('src="cid:photo"');
    expect(html).not.toContain('>jeudi</div>');
  });
});
