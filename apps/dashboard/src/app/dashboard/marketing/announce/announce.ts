import {
  houseMailHtml,
  marketingEmailFooter,
  readOffer,
  type ConnectDesign,
  type HouseMail,
} from '@suppernote/shared';
import { fromZonedInput, toZonedInput } from '@/lib/zoned-time';
import type { Meal } from '../campaigns/new/campaign';
import { withinHours } from '../LaunchCampaignDialog';
import { advice, fixLight, photoStats } from './photo';

/** Prix tel que le lit le client : « 16 € », « 14,50 € ». */
function formatPrice(priceCents: number): string {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: priceCents % 100 === 0 ? 0 : 2,
  }).format(priceCents / 100);
}

export type Dish = {
  /** Place sur la carte telle que lue à l'ouverture : ne vaut que pour cette page. */
  key: string;
  category: string;
  name: string;
  description: string;
  price: string | null;
  /** Montant publié mais non repris : la carte ne dit pas ce qu'il couvre. */
  unclear?: string;
  image: string;
};

/** Une offre composée : le montant seul ne dit pas ce que le client aura. */
const COMPOSED = /\bformules?\b|\bmenus?\b/i;
/** Dans un plat, ces mots annoncent une offre composée ; en nom de rubrique, ils classent seulement. */
const COMPOSED_DISH = /entrée|dessert|boisson/i;
/** Condition portée par la seule rubrique, que l'invitation ne montre pas. */
const CATEGORY_CONDITION = /pour (deux|\d)|à partager|par personne|compris/i;

/** Les plats réellement visibles sur le site publié. */
export function publishedDishes(design: ConnectDesign | null | undefined): Dish[] {
  if (!design || design.hidden.includes('carte')) return [];
  return design.menu.flatMap((category, c) =>
    category.dishes.flatMap((dish, d) => {
      const name = dish.name.trim();
      if (!name) return [];
      const cents = Math.round(Number(dish.price.replace(',', '.')) * 100);
      const amount = cents > 0 ? formatPrice(cents) : null;
      const text = `${name} ${dish.description}`;
      const unclear =
        COMPOSED.test(`${category.name} ${text}`) ||
        COMPOSED_DISH.test(text) ||
        CATEGORY_CONDITION.test(category.name);
      return [
        {
          key: `${c}:${d}`,
          category: category.name,
          name,
          description: dish.description.trim(),
          price: unclear ? null : amount,
          ...(unclear && amount ? { unclear: amount } : {}),
          image: dish.image,
        },
      ];
    }),
  );
}

// Ces signes désignent les champs de personnalisation : ils ne doivent pas venir de la carte.
const plain = (text: string) =>
  text
    .replace(/[«»{}[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Le plat, son prix et toutes ses précisions publiées : le montant ne va jamais sans elles. */
export const offerLines = (dish: Dish) =>
  [plain(dish.name), dish.price ?? '', plain(dish.description)].filter(Boolean);

/** Les mêmes lignes, avec le montant que l'invitation ne reprend pas. */
export const cardLines = (dish: Dish) => [
  ...offerLines(dish),
  ...(dish.unclear ? [`${dish.unclear}, non repris`] : []),
];

/** Une virgule ou une majuscule corrigée ne change pas l'offre. */
const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}€]+/gu, ' ')
    .trim();
const sense = (dish: Dish) => words([...offerLines(dish), dish.unclear ?? ''].join(' | '));

export const sameOffer = (a: Dish, b: Dish) => sense(a) === sense(b);

/**
 * Le même plat sur la carte relue. Connect ne donne pas d'identifiant : la place ne prouve rien, le
 * nom et le contenu oui. `null` quand il a disparu ou que des homonymes empêchent de trancher.
 */
export function findAgain(dish: Dish, before: Dish[], after: Dish[]): Dish | null {
  const same = after.find((item) => sameOffer(item, dish));
  if (same) return same;
  const changed = (list: Dish[], other: Dish[]) =>
    list.filter(
      (item) =>
        words(item.name) === words(dish.name) && !other.some((known) => sameOffer(known, item)),
    );
  const now = changed(after, before);
  return changed(before, after).length === 1 && now.length === 1 ? now[0] : null;
}

export function dayLabel(date: string): string {
  const label = new Date(`${date}T12:00:00`)
    .toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
    .replace(/ 1 /, ' 1er ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Fuseau d'envoi d'une campagne créée sans fuseau (valeur par défaut de l'API). */
const SEND_TIMEZONE = 'Europe/Paris';

/** Hors des heures d'envoi, le prochain départ à 8 h ; `null` quand on peut envoyer tout de suite. */
export function nextSendSlot(now = new Date()) {
  const local = toZonedInput(now, SEND_TIMEZONE);
  if (withinHours(local)) return null;
  const early = Number(local.slice(11, 13)) < 8;
  const day = new Date(`${local.slice(0, 10)}T12:00:00Z`);
  if (!early) day.setUTCDate(day.getUTCDate() + 1);
  const date = day.toISOString().slice(0, 10);
  return {
    date,
    at: fromZonedInput(`${date}T08:00`, SEND_TIMEZONE)!,
    label: early ? 'à 8 h' : 'demain à 8 h',
  };
}

/** « Jeudi midi, 7 janvier » */
export function whenLine(date: string, meal: Meal): string {
  const [weekday, ...rest] = dayLabel(date).split(' ');
  return `${weekday} ${meal}, ${rest.join(' ')}`;
}

/** Le texte proposé : rien que la carte et le service, aucune phrase inventée pour la maison. */
export function invitation(dish: Dish, date: string, meal: Meal): string {
  return [
    'Bonjour «Prénom»,',
    [whenLine(date, meal), ...offerLines(dish)].join('\n'),
    '«Lien de réservation»',
    'À bientôt,\n«Restaurant»',
  ].join('\n\n');
}

/** L'objet dit la même chose que le message, corrections comprises. */
export function subjectFrom(body: string, fallback = ''): string {
  const offer = readOffer(body);
  return offer ? `${offer.when.split(',')[0]} : ${offer.dish}` : fallback;
}

/** Réécrit le plat, le prix et les précisions ; les autres mots du gérant ne bougent pas. */
export function withOffer(body: string, dish: Dish): string | null {
  const offer = readOffer(body);
  if (!offer) return null;
  const block = [offer.when, ...offerLines(dish)].join('\n');
  return [...offer.before, block, ...offer.after].join('\n\n');
}

async function load(src: string) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = src;
  await image.decode();
  return image;
}

/** Dessine l'image dans un canevas dont le grand côté ne dépasse pas `max`. */
function draw(image: HTMLImageElement, max: number, background?: string) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, max / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

function encode(canvas: HTMLCanvasElement, type: 'jpeg' | 'png', limit: number) {
  for (const quality of [0.82, 0.6]) {
    const data = canvas.toDataURL(`image/${type}`, quality);
    if (data.length <= limit) return data;
  }
  throw new Error('IMAGE_TOO_LARGE');
}

/**
 * Réduit une image pour l'e-mail : JPEG pour une photo, PNG pour un logo (transparence). Ces deux
 * formats s'affichent dans toutes les messageries, pas le WebP du site.
 */
export async function toEmailImage(src: string, type: 'jpeg' | 'png' = 'jpeg'): Promise<string> {
  const [max, limit] = type === 'png' ? [400, 200_000] : [1200, 400_000];
  // Le JPEG n'a pas de transparence : fond blanc, sinon noir.
  const { canvas } = draw(await load(src), max, type === 'jpeg' ? 'white' : undefined);
  return encode(canvas, type, limit);
}

/** Une photo prise ou choisie par le gérant : la version d'origine et, si utile, la corrigée. */
export type Shot = { original: string; corrected?: string; advice: string };

export async function readShot(src: string): Promise<Shot> {
  const original = await toEmailImage(src);
  try {
    const image = await load(original);
    const small = draw(image, 900);
    const stats = photoStats(
      small.context.getImageData(0, 0, small.canvas.width, small.canvas.height).data,
      small.canvas.width,
      small.canvas.height,
    );
    const { canvas, context } = draw(image, 1200);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    let corrected: string | undefined;
    if (fixLight(pixels.data, stats)) {
      context.putImageData(pixels, 0, 0);
      corrected = encode(canvas, 'jpeg', 400_000);
    }
    return { original, corrected, advice: advice(stats) };
  } catch {
    // La correction est un confort : sans elle, la photo part telle quelle.
    return { original, advice: '' };
  }
}

/** L'aperçu passe par la même composition que l'envoi, avec un client d'exemple. */
export function previewHtml(
  mail: HouseMail,
  body: string,
  restaurant: { name: string; formattedAddress?: string | null },
  images: { photoSrc?: string; logoSrc?: string },
): string {
  const reservationUrl = 'https://reservation.invalid';
  const unsubscribeUrl = 'https://desinscription.invalid';
  const text = body
    .replaceAll('«Prénom»', 'Camille')
    .replaceAll('«Nom»', 'Martin')
    .replaceAll('«Restaurant»', () => restaurant.name)
    .replaceAll('«Lien de réservation»', reservationUrl)
    .trim();
  const html = houseMailHtml(mail, {
    // Même ordre qu'à l'envoi : message, désinscription, puis le pied de l'e-mail.
    text: `${text}\n\n${unsubscribeUrl}\n\n${marketingEmailFooter(restaurant)}`,
    reservationUrl,
    unsubscribeUrl,
    ...images,
  });
  // `sandbox` sans fenêtres surgissantes : les liens de l'aperçu ne mènent nulle part.
  return `<base target="_blank"><body style="margin:0">${html}</body>`;
}
