/**
 * Inscription aux nouvelles depuis le lien public d'un restaurant. Rien n'est enregistré comme
 * abonné avant que le propriétaire de l'adresse ait appuyé sur « Confirmer » : la demande vit
 * sept jours dans la table des codes de vérification, jeton haché.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  NEWS_SIGNUP_CONSENT_VERSION,
  SITE_THEMES,
  isConnectDemoSlug,
  newsSignupConsentLabel,
  readConnectDesign,
  validConnectAddress,
  type ConnectDesign,
} from '@suppernote/shared';
import { db } from '../../shared/db/client';
import { redisCache } from '../../shared/redis/client';
import { withTimeout } from '../../shared/resilience/timeout';
import { env } from '../../env';
import { emailSender, sendEmail } from '../../shared/email';
import { normalizeCustomerEmail } from '../customers/customer-crm.service';
import { audienceOpen } from './audience-access';
import { marketingFromHeader } from './marketing-campaign.service';
import { loadOptedOutCustomerIds } from './marketing-opt-out.service';
import { withdrawMarketingPermission } from './marketing-permission.service';
import { newsConfirmationHtml, type House } from './news-signup.page';
import { subscribeToNews } from './news-subscription.service';

export const NEWS_SIGNUP_INTENT = 'news_signup';
const LINK_TTL_MS = 7 * 86_400_000;

/** Plafonds anti-abus : [nombre, fenêtre en secondes]. */
export const NEWS_SIGNUP_LIMITS = {
  /** Demandes d'une même connexion. */
  ip: [8, 600],
  /** Renvoi immédiat pour la même adresse et le même restaurant. */
  addressCooldown: [1, 60],
  addressPerRestaurant: [3, 86_400],
  /** Une adresse ne peut pas être visée à travers tous les restaurants. */
  address: [6, 86_400],
  restaurant: [200, 86_400],
  /** Toute la plateforme ; `NEWS_SIGNUP_EMAIL_DAILY_BUDGET` remplace ce nombre. */
  platform: [20, 86_400],
} as const;

export class NewsSignupError extends Error {
  constructor(
    public readonly code:
      | 'NOT_FOUND'
      | 'INVALID_EMAIL'
      | 'RATE_LIMITED'
      | 'UNAVAILABLE'
      | 'LINK_EXPIRED',
  ) {
    super(code);
  }
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** Vrai tant que le plafond n'est pas dépassé. Sans Redis, rien ne part. */
async function within(name: keyof typeof NEWS_SIGNUP_LIMITS, key: string): Promise<boolean> {
  const [fixed, seconds] = NEWS_SIGNUP_LIMITS[name];
  const max = name === 'platform' ? env.NEWS_SIGNUP_EMAIL_DAILY_BUDGET : fixed;
  const redisKey = `news-signup:${name}:${sha256(key)}`;
  try {
    const count = await withTimeout(redisCache.incr(redisKey), 2000, 'news-signup-quota');
    if (count === 1) await redisCache.expire(redisKey, seconds);
    return count <= max;
  } catch {
    throw new NewsSignupError('UNAVAILABLE');
  }
}

const restaurantSelect = { id: true, name: true, slug: true, siteStatus: true } as const;

/** L'adresse publique d'un restaurant ouvert : adresse réservée, sinon son slug. */
export async function findSignupRestaurant(address: string) {
  if (!validConnectAddress(address) || isConnectDemoSlug(address)) return null;
  const alias = await db.connectAddress.findUnique({
    where: { address },
    select: { restaurant: { select: restaurantSelect } },
  });
  const restaurant =
    alias?.restaurant ??
    // tenant-scoping: global — résolution d'une adresse publique, unique entre restaurants.
    (await db.restaurant.findUnique({ where: { slug: address }, select: restaurantSelect }));
  if (!restaurant || restaurant.siteStatus !== 'ACTIVE') return null;
  if (restaurant.slug && isConnectDemoSlug(restaurant.slug)) return null;
  if (!audienceOpen(restaurant.id)) return null;
  return { id: restaurant.id, name: restaurant.name };
}

function addressFrom(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  // Huit caractères sont réservés aux liens courts de réservation : on allonge.
  return validConnectAddress(base) ? base : `chez-${base || 'nous'}`.replace(/-+$/, '');
}

/**
 * L'adresse imprimée sur les QR codes : réservée une fois pour toutes, elle reste valable même si
 * le restaurant change ensuite l'adresse de son site.
 */
export async function ensureAudienceAddress(restaurantId: string): Promise<string> {
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { name: true, slug: true },
  });
  if (!restaurant) throw new NewsSignupError('NOT_FOUND');
  const reserved = await db.connectAddress.findMany({
    where: { restaurantId },
    select: { address: true },
    orderBy: { address: 'asc' },
  });
  const current = reserved.find((row) => row.address === restaurant.slug) ?? reserved[0];
  if (current) return current.address;

  const base =
    restaurant.slug && validConnectAddress(restaurant.slug)
      ? restaurant.slug
      : addressFrom(restaurant.name);
  for (let attempt = 1; attempt <= 30; attempt++) {
    const address = attempt === 1 ? base : `${base}-${attempt}`;
    if (!validConnectAddress(address) || isConnectDemoSlug(address)) continue;
    // tenant-scoping: global — une adresse publique ne sert qu'un restaurant.
    const taken = await db.restaurant.findUnique({
      where: { slug: address },
      select: { id: true },
    });
    if (taken && taken.id !== restaurantId) continue;
    const row = await db.connectAddress.upsert({
      where: { address },
      create: { address, restaurantId },
      update: {},
    });
    if (row.restaurantId === restaurantId) return address;
  }
  throw new NewsSignupError('UNAVAILABLE');
}

export function newsSignupPageUrl(address: string): string {
  const base = (process.env.SITE_URL ?? 'https://suppernote.com').replace(/\/+$/, '');
  return `${base}/restaurant/${address}/nouvelles`;
}

function confirmUrl(token: string): string {
  const base = (process.env.API_URL?.trim() || 'https://api.suppernote.com').replace(/\/+$/, '');
  return `${base}/marketing/news/confirm?token=${token}`;
}

/** L'habillage d'un restaurant sans site publié : le thème par défaut de Connect. */
export function defaultHouse(name: string, design?: ConnectDesign | null): House {
  const [accent, paper] = SITE_THEMES.Maison;
  return {
    name,
    accent: design?.accent ?? accent,
    paper: design?.paper ?? paper,
    font: design?.font ?? 'Classique',
    logo: design?.logo ?? '',
    cover: design?.cover[0]?.src ?? '',
    signature: design?.signature ?? '',
  };
}

/** Ce qui fait reconnaître la maison : les couleurs et l'image de son site publié. */
export async function restaurantHouse(restaurantId: string, name: string): Promise<House> {
  const site = await db.connectSite.findUnique({
    where: { restaurantId },
    select: { published: true },
  });
  return defaultHouse(name, readConnectDesign(site?.published));
}

/** Pour habiller une page : un habillage illisible ne doit jamais empêcher de se désinscrire. */
export async function findHouse(restaurantId: string): Promise<House | undefined> {
  try {
    const restaurant = await db.restaurant.findUnique({
      where: { id: restaurantId },
      select: { name: true },
    });
    return restaurant?.name ? await restaurantHouse(restaurantId, restaurant.name) : undefined;
  } catch {
    return undefined;
  }
}

async function sendConfirmation(email: string, house: House, token: string) {
  const sender = emailSender();
  const result = await sendEmail({
    to: email,
    // La boîte de réception montre le restaurant, pas Suppernote.
    from: marketingFromHeader(house.name, /<([^>]+)>/.exec(sender)?.[1] ?? sender),
    subject: `Confirmez : les nouvelles de ${house.name}`,
    html: newsConfirmationHtml(house, confirmUrl(token)),
  });
  if (result && result.outcome !== 'success') throw new NewsSignupError('UNAVAILABLE');
}

/**
 * Enregistre une demande et envoie le lien. La réponse ne dit jamais si l'adresse est connue, ni
 * si un e-mail a été retenu par un plafond visant cette adresse.
 */
export async function requestNewsSignup(input: {
  address: string;
  email: string;
  ip: string;
}): Promise<void> {
  const restaurant = await findSignupRestaurant(input.address);
  if (!restaurant) throw new NewsSignupError('NOT_FOUND');
  const email = normalizeCustomerEmail(input.email);
  if (!email) throw new NewsSignupError('INVALID_EMAIL');
  if (!(await within('ip', input.ip))) throw new NewsSignupError('RATE_LIMITED');
  const key = `${restaurant.id}:${email}`;
  if (
    !(await within('addressCooldown', key)) ||
    !(await within('addressPerRestaurant', key)) ||
    !(await within('address', email))
  ) {
    return;
  }
  if (!(await within('restaurant', restaurant.id)) || !(await within('platform', 'all'))) {
    throw new NewsSignupError('RATE_LIMITED');
  }

  const token = randomBytes(32).toString('base64url');
  const row = {
    otpHash: sha256(token),
    channel: 'email',
    destination: email,
    expiresAt: new Date(Date.now() + LINK_TTL_MS),
  };
  const subject = `news:${key}`;
  await db.identityVerificationOtp.upsert({
    where: { subject_intent: { subject, intent: NEWS_SIGNUP_INTENT } },
    create: { subject, intent: NEWS_SIGNUP_INTENT, attempts: 0, ...row },
    update: { ...row, attempts: 0, consumedAt: null },
  });
  await sendConfirmation(email, await restaurantHouse(restaurant.id, restaurant.name), token);
}

/** La demande qu'un lien désigne, qu'elle soit encore à confirmer ou déjà confirmée. */
export async function readNewsSignup(token: string) {
  const record = await db.identityVerificationOtp.findFirst({
    where: { otpHash: sha256(token), intent: NEWS_SIGNUP_INTENT },
  });
  if (!record) throw new NewsSignupError('LINK_EXPIRED');
  const restaurantId = record.subject.split(':')[1]!;
  // Inscriptions coupées : un lien pas encore confirmé ne crée plus d'abonné.
  if (!record.consumedAt && (record.expiresAt < new Date() || !audienceOpen(restaurantId))) {
    throw new NewsSignupError('LINK_EXPIRED');
  }
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { name: true, siteStatus: true },
  });
  if (!restaurant || restaurant.siteStatus !== 'ACTIVE') throw new NewsSignupError('LINK_EXPIRED');
  return { record, restaurantId, restaurantName: restaurant.name };
}

/**
 * Le geste de confirmation. Un lien déjà utilisé n'écrit plus rien : après une désinscription,
 * recliquer sur un ancien e-mail ne réinscrit personne.
 */
export async function confirmNewsSignup(
  token: string,
): Promise<{ restaurantName: string; restaurantId: string }> {
  const { record, restaurantId, restaurantName } = await readNewsSignup(token);
  if (record.consumedAt) return { restaurantName, restaurantId };
  await subscribeToNews({
    restaurantId,
    email: record.destination,
    proof: newsSignupConsentLabel(restaurantName),
    proofVersion: NEWS_SIGNUP_CONSENT_VERSION,
  });
  await db.identityVerificationOtp.updateMany({
    where: { id: record.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  return { restaurantName, restaurantId };
}

/** Une fiche d'abonné : une adresse confirmée, sans numéro, jamais fusionnée avec un client. */
const subscriberWhere = (restaurantId: string) => ({
  restaurantId,
  phone: null,
  archivedAt: null,
  mergedIntoId: null,
  marketingPermissions: {
    some: { restaurantId, channel: 'EMAIL' as const, status: 'OPTED_IN' as const },
  },
});

/** Les abonnés qui peuvent recevoir une annonce : confirmés, et sans opposition sur leur adresse. */
export async function listSubscribers(restaurantId: string) {
  const rows = await db.customer.findMany({
    where: subscriberWhere(restaurantId),
    select: {
      id: true,
      emailNormalized: true,
      phone: true,
      marketingPermissions: {
        where: { restaurantId, channel: 'EMAIL' },
        select: { consentedAt: true },
      },
    },
  });
  const { optedOut } = await loadOptedOutCustomerIds({
    restaurantId,
    channel: 'EMAIL',
    customers: rows,
  });
  return rows
    .filter((row) => row.emailNormalized && !optedOut.has(row.id))
    .map((row) => ({
      id: row.id,
      email: row.emailNormalized!,
      subscribedAt: row.marketingPermissions[0]?.consentedAt ?? null,
    }))
    .sort((a, b) => (b.subscribedAt?.getTime() ?? 0) - (a.subscribedAt?.getTime() ?? 0));
}

/** Le restaurateur arrête les envois à une adresse, à la demande de la personne. */
export async function removeSubscriber(restaurantId: string, customerId: string): Promise<boolean> {
  const file = await db.customer.findFirst({
    where: { ...subscriberWhere(restaurantId), id: customerId },
    select: { id: true },
  });
  if (!file) return false;
  await withdrawMarketingPermission({
    restaurantId,
    customerId,
    channel: 'EMAIL',
    source: 'RESTAURANT_REQUEST',
  });
  return true;
}
