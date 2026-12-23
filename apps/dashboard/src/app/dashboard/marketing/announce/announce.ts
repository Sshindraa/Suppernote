import {
  houseMailHtml,
  marketingEmailFooter,
  type ConnectDesign,
  type HouseMail,
} from '@suppernote/shared';
import { fromZonedInput, toZonedInput } from '@/lib/zoned-time';
import type { Meal } from '../campaigns/new/campaign';
import { withinHours } from '../LaunchCampaignDialog';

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

export function invitation(dish: Dish, date: string, meal: Meal) {
  const day = dayLabel(date);
  const description = plain(dish.description);
  const offer = plain(dish.name) + (dish.price ? `, ${dish.price}` : '');
  return {
    subject: `${day.split(' ')[0]} ${meal} : ${plain(dish.name)}`,
    body: [
      'Bonjour «Prénom»,',
      `${day}, au ${meal === 'midi' ? 'déjeuner' : 'dîner'}, nous servons\u00a0: ${offer}.` +
        (description ? `\n${description}` : ''),
      '«Lien de réservation»',
      'À bientôt,\n«Restaurant»',
    ].join('\n\n'),
  };
}

/**
 * Réduit une image pour l'e-mail : JPEG pour une photo, PNG pour un logo (transparence). Ces deux
 * formats s'affichent dans toutes les messageries, pas le WebP du site.
 */
export async function toEmailImage(src: string, type: 'jpeg' | 'png' = 'jpeg'): Promise<string> {
  const [max, limit] = type === 'png' ? [400, 200_000] : [1200, 400_000];
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, max / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d')!;
  if (type === 'jpeg') {
    // Le JPEG n'a pas de transparence : fond blanc, sinon noir.
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.82, 0.6]) {
    const data = canvas.toDataURL(`image/${type}`, quality);
    if (data.length <= limit) return data;
  }
  throw new Error('IMAGE_TOO_LARGE');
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
