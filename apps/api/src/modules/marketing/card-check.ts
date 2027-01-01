/**
 * Une annonce de plat face à la carte en ligne : à la relecture, à la programmation et au départ.
 * Le prix affiché, l'objet et le message sont jugés séparément. Rien n'est corrigé ni envoyé ici.
 */
import { createHash } from 'node:crypto';
import {
  dishNames,
  findDish,
  menuCents,
  menuPriceLabel,
  plainDish,
  priceAmounts,
  priceText,
  replaceDishPrice,
  type ConnectDesign,
  type ConnectVersion,
  type MenuEntry,
} from '@suppernote/shared';
import type { PrismaClient } from '@prisma/client';
import type { DecisionRef, Finding } from '../marketing-studio/types';

export type Site = { published: ConnectDesign | null; history: ConnectVersion[] } | null;
export type CardCheckedCampaign = {
  subject: string | null;
  bodyTemplate: string;
  createdAt: Date;
  visual?: { house: unknown } | null;
};

type House = {
  v?: number;
  occasion?: string;
  headline?: string;
  facts?: { price?: number };
  source?: { dish?: { name: string; category: string; price?: string } };
};

/** Le plat qu'une annonce désigne ; `null` pour une fermeture, un message libre ou sans habillage. */
export function announcedDish(house: unknown) {
  const h = house as House | null | undefined;
  if (!h?.headline || (h.v && !['plat', 'retour'].includes(h.occasion ?? ''))) return null;
  const recorded = h.source?.dish;
  // Un titre récrit depuis (reprise) ne désigne plus le plat enregistré.
  const same = recorded && plainDish(recorded.name) === plainDish(h.headline);
  return {
    name: h.headline,
    category: same ? recorded.category : undefined,
    fromCard: !!same,
    shown: h.facts?.price,
  };
}

const mark = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Le plat, son prix en carte et les montants écrits. Reformuler le message ne change rien. */
export function priceRef(price: NonNullable<Finding['price']>): DecisionRef {
  const cents = (value: string) => Math.round(Number(value.replace(',', '.')) * 100);
  const written = [...new Set(price.written.map(cents))].sort((a, b) => a - b);
  const subject = plainDish(price.dish);
  return { kind: 'PRIX', subject, circumstances: mark([subject, cents(price.current), written]) };
}

const readable = (text: string) =>
  text
    .replaceAll('{{customer.firstName}}', 'Prénom')
    .replaceAll('{{restaurant.name}}', 'votre restaurant');

/** Avant et après, lieu par lieu. `null` : le montant ne se corrige pas à coup sûr. */
function priceChanges(
  campaign: CardCheckedCampaign,
  shown: number | undefined,
  from: string,
  to: string,
  name: string,
  others: string[],
) {
  const changes: NonNullable<NonNullable<Finding['price']>['changes']> = [];
  if (
    shown !== undefined &&
    Math.round(shown * 100) === Math.round(Number(from.replace(',', '.')) * 100)
  )
    changes.push({ label: 'Présentation', before: `${from} €`, after: `${to} €` });
  for (const [label, text] of [
    ['Objet', campaign.subject ?? ''],
    ['Message', campaign.bodyTemplate],
  ] as const) {
    const next = replaceDishPrice(text, from, to, name, others);
    if (next.count > 1) return null;
    if (!next.count) continue;
    const at = text.split('\n').findIndex((line, i) => line !== next.text.split('\n')[i]);
    changes.push({
      label,
      before: readable(text.split('\n')[at]!),
      after: readable(next.text.split('\n')[at]!),
    });
  }
  return changes.length ? changes : null;
}

const listed = (choices: MenuEntry[]) =>
  choices.map((c) => `${menuPriceLabel(c.dish.price)} en ${c.category}`).join(', ');

export function menuFindings(campaign: CardCheckedCampaign, site: Site): Finding[] {
  const announced = announcedDish(campaign.visual?.house);
  if (!announced) return [];
  const { name, category, shown } = announced;
  // Une carte masquée ne confirme rien, même si ses plats sont encore enregistrés.
  const visible = (design: ConnectDesign | null | undefined) =>
    design?.menu?.length && !design.hidden?.includes('carte') ? design : null;
  const published = visible(site?.published);
  const toReview = (code: string, fact: string, obsoleteWhen: string): Finding => {
    const subject = plainDish(name);
    return {
      code,
      level: 'A_RELIRE',
      fact,
      obsoleteWhen,
      decision: { kind: 'PRIX', subject, circumstances: mark([subject, code, fact]) },
    };
  };
  // Choisi sur la carte : enregistré comme tel, ou présent dans la version en ligne à la préparation.
  const atCreation = site?.history.find((v) => new Date(v.at) <= campaign.createdAt)?.design;
  const fromCard =
    announced.fromCard || findDish(visible(atCreation), name, category).status !== 'missing';
  if (!published) {
    return [
      fromCard
        ? toReview(
            'CARTE_INDISPONIBLE',
            `Votre carte n’est plus en ligne : impossible de vérifier « ${name} » et son prix. Relisez l’annonce ou choisissez un autre plat.`,
            'une carte est publiée',
          )
        : {
            code: 'PLAT_INVERIFIABLE',
            level: 'INVERIFIABLE',
            fact: `Aucune carte en ligne : impossible de vérifier « ${name} » et son prix.`,
            obsoleteWhen: 'une carte est publiée',
          },
    ];
  }
  const others = dishNames(published).filter((other) => plainDish(other) !== plainDish(name));
  const amounts = (text: string) =>
    priceAmounts(text, name, others).filter((amount) => amount.ofDish);
  const places = [
    ...(shown === undefined
      ? []
      : [
          {
            label: 'La présentation',
            cents: Math.round(shown * 100),
            written: priceText(Math.round(shown * 100)),
          },
        ]),
    ...amounts(campaign.subject ?? '').map((a) => ({ label: 'L’objet', ...a })),
    ...amounts(campaign.bodyTemplate).map((a) => ({ label: 'Le message', ...a })),
  ];

  const match = findDish(published, name, category);
  if (match.status === 'ambiguous') {
    return places.length
      ? [
          toReview(
            'PLAT_AMBIGU',
            `Plusieurs plats de votre carte s’appellent « ${name} » : ${listed(match.choices)}. Vérifiez lequel vous annoncez et son prix.`,
            'un seul plat porte ce nom ou l’annonce précise lequel',
          ),
        ]
      : [];
  }
  if (match.status === 'missing') {
    const near = match.near
      ? ` Le nom le plus proche : « ${match.near.dish.name} » (${menuPriceLabel(match.near.dish.price)}).`
      : '';
    // « Retiré » ne se dit que d'un plat qui venait de la carte.
    if (fromCard) {
      return [
        toReview(
          'PLAT_RETIRE',
          `« ${name} » a été retiré de votre carte en ligne depuis la préparation.${near}`,
          'le plat revient sur la carte ou le message change',
        ),
      ];
    }
    if (match.near && places.length) {
      return [
        toReview(
          'PLAT_INCERTAIN',
          `« ${name} » ne correspond exactement à aucun plat de votre carte.${near} Vérifiez le plat et son prix.`,
          'le titre reprend le nom exact d’un plat',
        ),
      ];
    }
    return [
      {
        code: 'PLAT_HORS_CARTE',
        level: 'OBSERVATION',
        fact: `« ${name} » n’apparaît pas sur votre carte en ligne (un plat du jour, peut-être).`,
        obsoleteWhen: 'le plat est ajouté à la carte',
      },
    ];
  }

  const current = menuCents(match.dish.price);
  if (current === null) {
    return places.length && announced.fromCard
      ? [
          toReview(
            'PRIX_RETIRE',
            `Votre carte n’indique plus de prix pour « ${match.dish.name} », l’annonce en cite un.`,
            'la carte affiche de nouveau un prix',
          ),
        ]
      : [];
  }
  const wrong = places.filter((place) => place.cents !== current);
  if (!wrong.length) return [];
  const where = [...new Set(wrong.map((place) => place.label))];
  const written = [...new Map(wrong.map((place) => [place.cents, place.written])).values()];
  // Jamais le texte de la carte tel quel : « 24 € » fausserait la correction et l'empreinte.
  const price = { dish: match.dish.name, current: priceText(current), written };
  const cited = where.map((label, i) => (i ? label.toLowerCase() : label)).join(' et ');
  return [
    {
      code: 'PRIX_DIFFERENT',
      level: 'A_RELIRE',
      fact: `${cited} ${where.length > 1 ? 'annoncent' : 'annonce'} ${written.join(' et ')} €, votre carte en ligne indique ${price.current} € pour « ${match.dish.name} ».`,
      price: {
        ...price,
        changes:
          written.length === 1
            ? priceChanges(campaign, shown, written[0]!, price.current, name, others)
            : null,
      },
      decision: priceRef(price),
      obsoleteWhen: 'le message et la carte affichent le même prix',
    },
  ];
}

export const CARD_CHANGED = 'CARD_CHANGED';

/** L'écart qui retient un départ, avec l'empreinte que « maintenir » doit renvoyer. */
export type CardIssue = { fact: string; decision: DecisionRef };

export class CardCheckError extends Error {
  constructor(readonly issue: CardIssue) {
    super(CARD_CHANGED);
  }
}

type Client = Pick<PrismaClient, 'connectSite' | 'marketingStudioDecision'>;

/** Le premier écart avec la carte que le restaurateur n'a pas décidé de maintenir. */
export async function cardIssue(
  client: Client,
  campaign: CardCheckedCampaign & { id: string; restaurantId: string },
): Promise<CardIssue | null> {
  // Sans plat annoncé, rien n'est lu.
  if (!announcedDish(campaign.visual?.house)) return null;
  const connect = await client.connectSite.findUnique({
    where: { restaurantId: campaign.restaurantId },
    select: { published: true, history: true },
  });
  const open = menuFindings(campaign, {
    published: (connect?.published ?? null) as ConnectDesign | null,
    history: (connect?.history ?? []) as unknown as ConnectVersion[],
  }).filter((finding) => finding.level === 'A_RELIRE');
  if (!open.length) return null;
  const kept = await client.marketingStudioDecision.findMany({
    where: { campaignId: campaign.id, kind: 'PRIX' },
  });
  const left = open.find(
    ({ decision }) =>
      !kept.some(
        (k) => k.subject === decision!.subject && k.circumstances === decision!.circumstances,
      ),
  );
  return left ? { fact: left.fact, decision: left.decision! } : null;
}
