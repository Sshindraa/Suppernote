import { describe, expect, it } from 'vitest';
import type { ConnectDesign } from './connect-site';
import { houseMail, houseMailHtml, readOffer } from './house-mail';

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

describe('annonces déjà enregistrées, titre et jour figés à la création', () => {
  // Instantanés produits par le code d'avant la composition « l'offre ouvre le message ».
  const text =
    'Bonjour Camille,\n\nJeudi 7 janvier, au déjeuner, nous servons\u00a0: Joue de porc, 17\u00a0€.\nPurée de céleri\n\nhttps://r.example/a?x=1&y=2\n\nÀ bientôt,\nLa Cantine\n\nhttps://u.example/stop\n\nLa Cantine, Nantes';
  const saved = {
    accent: '#1d2766',
    paper: '#f2dc6b',
    name: 'La Cantine',
    signature: 'Cuisine de marché',
    headline: 'Joue de porc',
  };

  it.each([
    ['feuille', { ...saved, shape: 'feuille', day: 'jeudi' }, {}],
    ['feuille reprise, service passé', { ...saved, shape: 'feuille', day: '' }, {}],
    ['enseigne', { ...saved, shape: 'enseigne', day: 'jeudi' }, {}],
    [
      'enseigne, photo et logo',
      { ...saved, shape: 'enseigne', day: 'jeudi' },
      { photoSrc: 'cid:photo', logoSrc: 'cid:logo' },
    ],
  ] as const)('%s : même HTML', (_name, mail, images) => {
    expect(houseMailHtml(mail, { ...content, text, ...images })).toMatchSnapshot();
  });
});

const invitation = (offer: string, name = 'La Cantine') =>
  `Bonjour Camille,\n\n${offer}\n\n${content.reservationUrl}\n\nÀ bientôt,\n${name}\n\n${content.unsubscribeUrl}\n\n${name}, Nantes`;
const joue = 'Jeudi midi, 7 janvier\nJoue de porc braisée, purée de céleri\n17\u00a0€';
/** Ce que lit une personne, dans l'ordre. */
const reading = (html: string) =>
  html
    .replace(/<[^>]+>/g, '|')
    .split('|')
    .map((part) => part.trim())
    .filter(Boolean);

describe('lecture de l’offre dans le message', () => {
  it('trouve le jour, le plat, puis ses lignes telles quelles', () => {
    expect(
      readOffer(invitation('Vendredi soir, 1er janvier\nHuîtres\n17 €\nLes six')),
    ).toMatchObject({
      when: 'Vendredi soir, 1er janvier',
      dish: 'Huîtres',
      details: ['17 €', 'Les six'],
      before: ['Bonjour Camille,'],
    });
  });

  it.each([
    'Jeudi midi, on sert la joue.\nVenez nombreux.',
    'Jeudi 7 janvier, au déjeuner, nous servons : Joue de porc, 17 €.\nPurée de céleri',
    'Jeudi midi, 7 janvier',
    'La joue est de retour\n17 €',
  ])('ne devine rien dans une phrase libre : %s', (text) => {
    expect(readOffer(invitation(text))).toBeNull();
  });
});

describe('e-mail aux couleurs de la maison', () => {
  it('prend la forme, les couleurs et le nom du site, sans laisser passer de HTML', () => {
    const html = houseMailHtml(houseMail(design), {
      ...content,
      text: invitation('Jeudi midi, 7 janvier\nJoue <b>\n17 €'),
    });
    expect(html).toContain('background:#f2dc6b');
    expect(html).toContain('La Cantine &lt;du&gt; Coin');
    expect(html).toContain('>Joue &lt;b&gt;</h1>');
    expect(html).toMatch(/background:#1d2766[^>]*>Réserver une table<\/a>/);
    expect(html).toContain('>Se désinscrire</a>');
    // La publication garantit le contraste de ces deux couleurs, d'aucune autre.
    expect(new Set(html.match(/#[0-9a-f]{6}/g))).toEqual(new Set(['#1d2766', '#f2dc6b']));
  });

  it.each(['Classique', 'Moderne'] as const)(
    '%s : jour, plat, prix, bouton, puis photo, chacun une seule fois',
    (font) => {
      const html = houseMailHtml(houseMail({ ...design, font }), {
        ...content,
        text: invitation(joue),
        photoSrc: 'cid:photo',
      });
      const order = [
        'Jeudi midi',
        'Joue de porc braisée',
        '17\u00a0€',
        'Réserver une table',
        'cid:photo',
      ];
      const places = order.map((part) => html.indexOf(part));
      expect(places.every((place) => place >= 0)).toBe(true);
      expect(places).toEqual([...places].sort((a, b) => a - b));
      for (const part of order) expect(html.split(part)).toHaveLength(2);
    },
  );

  it('fait de « Moderne » une enseigne, avec le logo publié', () => {
    const html = houseMailHtml(houseMail({ ...design, font: 'Moderne' }), {
      ...content,
      text: invitation(joue),
      logoSrc: 'cid:logo',
    });
    expect(html).toContain('bgcolor="#1d2766"');
    expect(html).toContain('src="cid:logo"');
  });

  it('assume une composition commune quand deux maisons publient les mêmes signaux', () => {
    const mail = (title: string) =>
      houseMailHtml(houseMail({ ...design, title }), { ...content, text: invitation(joue, title) });
    expect(mail('Chez Alma').replaceAll('Chez Alma', '')).toBe(
      mail('Le Lavoir').replaceAll('Le Lavoir', ''),
    );
  });

  it('garde un supplément parmi les précisions, pas à la place du prix', () => {
    const html = houseMailHtml(houseMail(design), {
      ...content,
      text: invitation('Jeudi midi, 7 janvier\nBavette\n19 €\nSupplément frites 4 €'),
    });
    expect(html).toMatch(/font-size:28px[^>]*>19 €</);
    expect(html).toMatch(/font-size:17px[^>]*>Supplément frites 4 €</);
  });

  it('ne perd rien quand le gérant écrit à sa façon', () => {
    const html = houseMailHtml(houseMail(design), {
      ...content,
      text: invitation('La joue est de retour jeudi.\nVenez.'),
      photoSrc: 'cid:photo',
    });
    expect(reading(html)).toEqual([
      'La Cantine &lt;du&gt; Coin',
      'Bonjour Camille,',
      'La joue est de retour jeudi.',
      'Venez.',
      'Réserver une table',
      'À bientôt,',
      'La Cantine',
      'Se désinscrire',
      'La Cantine, Nantes',
    ]);
    expect(html).toContain('cid:photo');
  });

  it('garde le lien de désinscription même au milieu d’un message sans pied', () => {
    const html = houseMailHtml(houseMail(design), content);
    expect(html).toContain('>Se désinscrire</a>');
    expect(html).toContain('>Réserver une table</a>');
  });
});
