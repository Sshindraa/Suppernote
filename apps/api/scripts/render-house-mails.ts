/**
 * Rend le véritable e-mail de Suppernote pour cinq maisons fictives, avec la même annonce, pour
 * juger à l'œil. Aucun réseau, aucune base, aucun envoi.
 *
 *   pnpm --filter @suppernote/api exec tsx scripts/render-house-mails.ts <dossier> [photo.jpg]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  composeAnnouncement,
  DIRECTION_IDS,
  readConnectDesign,
  type Preferences,
} from '@suppernote/shared';
import { buildHouse, type HouseSources } from '../src/modules/marketing/house/house-profile';
import { composeMarketingEmail } from '../src/modules/marketing/marketing-email';

const [out, photoPath] = process.argv.slice(2);
if (!out) throw new Error('usage : render-house-mails.ts <dossier> [photo.jpg]');
mkdirSync(out, { recursive: true });
const photo = photoPath
  ? `data:image/jpeg;base64,${readFileSync(photoPath).toString('base64')}`
  : null;

const design = (
  title: string,
  font: string,
  accent: string,
  paper: string,
  dishes: Array<[string, string]>,
  extra: { signature?: string; story?: string } = {},
) =>
  readConnectDesign({
    title,
    font,
    accent,
    paper,
    hidden: [],
    menu: [{ name: 'Plats', dishes: dishes.map(([name, description]) => ({ name, description })) }],
    ...extra,
  })!;

const house = (
  id: string,
  name: string,
  over: Partial<HouseSources> & Pick<HouseSources, 'design'>,
): HouseSources => ({
  restaurantId: id,
  name,
  timezone: 'Europe/Paris',
  formattedAddress: '12 rue des Essais, 69002 Lyon',
  hasBookingPage: true,
  sentBodies: [],
  memory: { decisions: [] },
  ...over,
});

const HOUSES: Record<string, HouseSources> = {
  halles: house('7d0c2a4e-1f7b-4a52-9c1e-0b6f3a2d5e11', 'Le Comptoir des Halles', {
    design: design(
      'Le Comptoir des Halles',
      'Classique',
      '#7a1f2b',
      '#f8f1e4',
      [
        ['Pâté en croûte', 'La recette de la maison, depuis toujours, avec ses pickles.'],
        ['Quenelle', 'Sauce Nantua, comme on aime la servir chez nous en famille.'],
      ],
      { signature: 'Bouchon depuis 1987', story: 'Une maison de famille où l’on prend le temps.' },
    ),
    sentBodies: ['Chers amis «Prénom»,\n\nÀ très bientôt,'],
  }),
  kumo: house('b3f1d9a0-6c24-4e0e-8a55-9d2f7c1e4a02', 'Kumo', {
    design: design('Kumo', 'Moderne', '#1c2b4a', '#f3f4f2', [
      ['Gyoza', 'Porc, chou.'],
      ['Ramen shoyu', 'Œuf, nori.'],
    ]),
  }),
  guinguette: house('e59a7c13-2b88-47d1-b0f4-6a1c9e3d8f27', 'La Guinguette du Lac', {
    design: design(
      'La Guinguette du Lac',
      'Manuscrite',
      '#1f6b4f',
      '#fff6df',
      [['Friture', 'Petits poissons, sauce tartare.']],
      { story: 'On vient les pieds dans l’herbe, partager un moment au bord de l’eau.' },
    ),
    sentBodies: ['Salut à tous !\n\nÀ très vite'],
  }),
  marcel: house('1a2b3c4d-5e6f-4071-8293-a4b5c6d7e8f9', 'Chez Marcel', {
    design: design('Chez Marcel', 'Classique', '#8b1e2d', '#fbf6ea', [
      ['Blanquette', 'Veau, riz pilaf.'],
    ]),
  }),
  lucien: house('9f8e7d6c-5b4a-4938-8271-605f4e3d2c1b', 'Chez Lucien', {
    design: design('Chez Lucien', 'Classique', '#8b1e2d', '#fbf6ea', [
      ['Bœuf bourguignon', 'Bœuf, carottes.'],
    ]),
  }),
};

const ANNOUNCE = {
  dish: 'Joue de porc confite au cidre',
  description: 'Cuite longuement, purée de céleri et pommes rôties.',
  date: '2027-01-07',
  meal: 'soir' as const,
  price: 19,
};
const LONG = {
  ...ANNOUNCE,
  dish: 'Joue de porc confite au cidre fermier, purée de céleri à la noisette et pommes rôties',
  description: 'Cuite longuement dans son jus, puis glacée au cidre avant le service. '.repeat(10),
};

const UNSUBSCRIBE = 'https://suppernote.example/desabonnement';
const RESERVATION = 'https://suppernote.example/reserver';

function render(
  sources: HouseSources,
  input: typeof ANNOUNCE,
  withPhoto: boolean,
  once?: Preferences,
) {
  const { profile } = buildHouse(sources);
  const draft = composeAnnouncement(profile, { ...input, photo: withPhoto, once });
  if (!draft.ok) throw new Error(draft.problems.join(', '));
  const body = draft.suggestedMessage
    .replaceAll('«Prénom»', 'Camille')
    .replaceAll('«Restaurant»', sources.name)
    .replaceAll('«Lien de réservation»', RESERVATION);
  const mail = composeMarketingEmail({
    body: `${body}\n\n${UNSUBSCRIBE}`,
    visual: { photoDataUrl: withPhoto ? photo : null, house: draft.snapshot },
    restaurant: { name: sources.name, formattedAddress: sources.formattedAddress },
    reservationUrl: RESERVATION,
    unsubscribeUrl: UNSUBSCRIBE,
  });
  // Les images jointes au courriel, remises dans la page pour l'ouvrir telle quelle.
  let html = mail.html;
  for (const file of mail.attachments ?? [])
    html = html.replaceAll(
      `cid:${file.contentId}`,
      `data:${file.contentType};base64,${file.content}`,
    );
  return { html, text: mail.text, direction: draft.snapshot.source.direction };
}

const directions: Record<string, string> = {};
for (const [key, sources] of Object.entries(HOUSES)) {
  const variants = {
    ...(photo && { photo: render(sources, ANNOUNCE, true) }),
    bare: render(sources, ANNOUNCE, false),
    long: render(sources, LONG, !!photo),
  };
  for (const [variant, { html, text }] of Object.entries(variants)) {
    writeFileSync(join(out, `${key}-${variant}.html`), html);
    writeFileSync(join(out, `${key}-${variant}.txt`), text ?? '');
  }
  directions[key] = variants.bare.direction;
}
// Les six compositions d'une même maison, avec et sans photo.
for (const direction of DIRECTION_IDS) {
  for (const withPhoto of photo ? [true, false] : [false]) {
    const { html } = render(HOUSES.halles!, ANNOUNCE, withPhoto, { direction });
    writeFileSync(join(out, `composition-${direction}-${withPhoto ? 'photo' : 'bare'}.html`), html);
  }
}
process.stdout.write(`${JSON.stringify(directions)}\n`);
