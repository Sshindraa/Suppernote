import {
  composeHouseMail,
  hasMailVersion,
  houseMailHtml,
  marketingEmailFooter,
  plainMailHtml,
  withPhoto,
  type ConnectDesign,
  type HouseMail,
  type HouseSnapshot,
  type Preferences,
} from '@suppernote/shared';
import { fromZonedInput, toZonedInput } from '@/lib/zoned-time';
import type { Meal } from '../campaigns/new/campaign';
import { withinHours } from '../LaunchCampaignDialog';
import { advice, fixLight, photoStats } from './photo';
import type { Work } from './rebase';

/** Prix tel que le lit le client : « 16 € », « 14,50 € ». */
function formatPrice(priceCents: number): string {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: priceCents % 100 === 0 ? 0 : 2,
  }).format(priceCents / 100);
}

export type Dish = {
  key: string;
  category: string;
  name: string;
  description: string;
  price: string | null;
  /** Le même prix en euros, pour les faits de l'annonce. */
  amount?: number;
  image: string;
};

/** La carte ne dit pas ce que couvre le prix (formule, « pour deux »…) : aucun montant n'est repris. */
const AMBIGUOUS_PRICE = /formule|menu|pour (deux|2)|à partager|par personne|compris/i;
/** Dans un plat, ces mots annoncent une offre composée ; en nom de rubrique, ils classent seulement. */
const COMBINED_OFFER = /entrée|dessert|boisson/i;

/** Les plats réellement visibles sur le site publié. */
export function publishedDishes(design: ConnectDesign | null | undefined): Dish[] {
  if (!design || design.hidden.includes('carte')) return [];
  return design.menu.flatMap((category, c) =>
    category.dishes.flatMap((dish, d) => {
      const name = dish.name.trim();
      if (!name) return [];
      const cents = Math.round(Number(dish.price.replace(',', '.')) * 100);
      const text = `${name} ${dish.description}`;
      const ambiguous =
        AMBIGUOUS_PRICE.test(`${category.name} ${text}`) || COMBINED_OFFER.test(text);
      return [
        {
          key: `${c}:${d}`,
          category: category.name,
          name,
          description: dish.description.trim(),
          price: !ambiguous && cents > 0 ? formatPrice(cents) : null,
          ...(!ambiguous && cents > 0 && { amount: cents / 100 }),
          image: dish.image,
        },
      ];
    }),
  );
}

export function dayLabel(date: string): string {
  const label = new Date(`${date}T12:00:00`).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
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

// Ces signes désignent les champs de personnalisation : ils ne doivent pas venir de la carte.
const plain = (text: string) => text.replace(/[«»{}[\]]/g, '').trim();

/** La saisie en cours sur cet appareil : la nouvelle annonce ne la recouvre jamais. */
export const workKey = (orgId: string) => `suppernote.annonce.${orgId}`;

export function readWork(orgId: string): Work | undefined {
  try {
    return JSON.parse(window.localStorage.getItem(workKey(orgId)) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}

/** Ce qui a été choisi sur l'accueil, même à moitié. Ce n'est ni un texte ni un brouillon. */
export type Choice = { dish: string; price: string | null; date: string; meal: Meal | '' };

const choiceKey = (owner: string) => `${workKey(owner)}.choix`;

/** `today` : un choix dont le jour est passé n'a plus cours. */
export function readChoice(owner: string, today: string): Choice | undefined {
  try {
    const kept = JSON.parse(window.localStorage.getItem(choiceKey(owner)) ?? 'null') as Choice;
    return kept && (!kept.date || kept.date >= today) ? kept : undefined;
  } catch {
    return undefined;
  }
}

export function writeChoice(owner: string, choice?: Choice) {
  try {
    if (choice) window.localStorage.setItem(choiceKey(owner), JSON.stringify(choice));
    else window.localStorage.removeItem(choiceKey(owner));
  } catch {
    // Sans stockage, le choix vit le temps de la page.
  }
}

/** Les faits de l'annonce, les mêmes sur l'accueil, à la relecture et à l'enregistrement. */
export function announcementFacts(
  dish: Dish | undefined,
  date: string,
  meal: Meal,
  logo: string,
  taste: Preferences,
) {
  return {
    dish: dish?.name.slice(0, 120) ?? 'Votre plat',
    description: dish?.description.slice(0, 1_000),
    // Sans service choisi, aucun jour n'est annoncé.
    date: date || undefined,
    meal,
    ...(dish?.amount !== undefined && { price: dish.amount }),
    ...(logo && { logo }),
    ...(Object.keys(taste).length && { once: taste }),
  };
}

/** `date` vide : le service n'est pas encore choisi, l'objet n'en affirme aucun. */
export function subjectFor(dish: Dish, date: string, meal: Meal) {
  return date ? `${dayLabel(date).split(' ')[0]} ${meal} : ${plain(dish.name)}` : plain(dish.name);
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
  /** Absent : l'e-mail sans habillage, le même que celui que le serveur compose. */
  mail: HouseMail | HouseSnapshot | null,
  body: string,
  restaurant: { name: string; formattedAddress?: string | null },
  images: { photoSrc?: string; logoSrc?: string },
): string {
  const reservationUrl = 'https://reservation.invalid';
  const unsubscribeUrl = 'https://desinscription.invalid';
  const text = body
    .replaceAll('«Prénom»', 'Camille')
    .replaceAll('«Nom»', 'Camille Martin')
    .replaceAll('«Restaurant»', () => restaurant.name)
    .replaceAll('«Lien de réservation»', reservationUrl)
    .trim();
  if (mail && hasMailVersion(mail)) {
    let snapshot = mail as HouseSnapshot;
    // Photo retirée ou ajoutée depuis : la composition suit, comme le fera le serveur.
    if (!!images.photoSrc !== !!snapshot.source.photoId)
      snapshot = withPhoto(snapshot, !!images.photoSrc);
    const { html } = composeHouseMail({
      house: snapshot,
      body: `${text}\n\n${unsubscribeUrl}`,
      photoDataUrl: images.photoSrc,
      restaurant,
      reservationUrl,
      unsubscribeUrl,
      purpose: 'preview',
      images: 'inline',
    });
    return `<base target="_blank"><body style="margin:0">${html}</body>`;
  }
  const content = {
    // Même ordre qu'à l'envoi : message, désinscription, puis le pied de l'e-mail.
    text: `${text}\n\n${unsubscribeUrl}\n\n${marketingEmailFooter(restaurant)}`,
    reservationUrl,
    unsubscribeUrl,
    ...images,
  };
  const html = mail
    ? houseMailHtml(mail as HouseMail, content)
    : plainMailHtml({ ...content, name: restaurant.name });
  // `sandbox` sans fenêtres surgissantes : les liens de l'aperçu ne mènent nulle part.
  return `<base target="_blank"><body style="margin:0">${html}</body>`;
}
