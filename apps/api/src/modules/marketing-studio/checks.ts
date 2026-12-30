/**
 * Contrôles anticipés d'une annonce : ce qui, avant le départ, la compromet ou mérite une relecture.
 * Les règles d'envoi sont celles du produit, appelées telles quelles. Ils ne remplacent aucun
 * contrôle fait par le worker.
 */
import type { MarketingCampaign, Restaurant } from '@prisma/client';
import { staleInvitation, type ConnectDesign, type ConnectVersion } from '@suppernote/shared';
import { utcToZonedParts } from '../../shared/timezone/restaurant-time';
import { isPublicConnectPage } from '../connect/connect.types';
import { targetServiceTableStop } from '../marketing/fill-service.service';
import {
  CAMPAIGN_OUTSIDE_HOURS,
  BOOKING_LINK_OFFLINE,
  TARGET_SERVICE_BOOKING_CLOSED,
  TARGET_SERVICE_CLOSED,
  TARGET_SERVICE_ENDED,
  TARGET_SERVICE_FULL,
  TARGET_SERVICE_NO_FLOOR_PLAN,
  hasBookingLink,
  withinSendHours,
} from '../marketing/marketing-campaign.service';
import { targetServiceCheck, type TargetServiceRestaurant } from '../marketing/service-send-window';
import type { Engagement, Finding } from './types';

export type CheckedRestaurant = TargetServiceRestaurant & Pick<Restaurant, 'name'>;
export type CheckedCampaign = MarketingCampaign & { visual: { house: unknown } | null };
export type Site = { published: ConnectDesign | null; history: ConnectVersion[] } | null;

const frDateTime = (at: Date, timeZone: string) =>
  at.toLocaleString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  });

/** La fenêtre visée, telle que le gérant l'a choisie : « midi » ou « soir » d'un jour. */
export function targetOf(campaign: MarketingCampaign): Engagement['service'] {
  if (!campaign.targetServiceStart) return null;
  const { date, time } = utcToZonedParts(campaign.targetServiceStart, 'Europe/Paris');
  return { date, service: time === '00:00' ? 'midi' : 'soir' };
}

export const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export function dishIn(design: ConnectDesign | null | undefined, name: string) {
  const wanted = plain(name);
  return design?.menu
    ?.flatMap((category) => category.dishes)
    .find((dish) => {
      const found = plain(dish.name);
      return found === wanted || found.startsWith(`${wanted} `) || wanted.startsWith(`${found} `);
    });
}

const euros = (value: string) => Number(value.replace(',', '.'));

export function menuFindings(campaign: CheckedCampaign, site: Site): Finding[] {
  const headline = (campaign.visual?.house as { headline?: string } | null | undefined)?.headline;
  if (!headline) return [];
  const published = site?.published;
  if (!published?.menu?.length) {
    return [
      {
        code: 'PLAT_INVERIFIABLE',
        level: 'INVERIFIABLE',
        fact: `Aucune carte en ligne : impossible de vérifier « ${headline} » et son prix.`,
        obsoleteWhen: 'une carte est publiée',
      },
    ];
  }
  // La version en ligne quand l'annonce a été préparée, pour ne dire « retiré » que si c'est vrai.
  const atCreation = site?.history.find((v) => new Date(v.at) <= campaign.createdAt)?.design;
  const now = dishIn(published, headline);
  if (!now) {
    return [
      dishIn(atCreation, headline)
        ? {
            code: 'PLAT_RETIRE',
            level: 'A_RELIRE',
            fact: `« ${headline} » a été retiré de votre carte en ligne depuis la préparation.`,
            obsoleteWhen: 'le plat revient sur la carte ou le message change',
          }
        : {
            code: 'PLAT_HORS_CARTE',
            level: 'OBSERVATION',
            fact: `« ${headline} » n’apparaît pas sur votre carte en ligne (un plat du jour, peut-être).`,
            obsoleteWhen: 'le plat est ajouté à la carte',
          },
    ];
  }
  const written = [
    ...`${campaign.subject ?? ''} ${campaign.bodyTemplate}`.matchAll(
      /(\d{1,4}(?:[.,]\d{1,2})?)\s*€/g,
    ),
  ].map((match) => match[1]!);
  // Le prix que l'habillage écrit à part compte comme celui du texte.
  const shown = (campaign.visual?.house as { facts?: { price?: number } } | null)?.facts?.price;
  if (shown !== undefined) written.push(String(shown).replace('.', ','));
  if (!written.length || written.some((price) => euros(price) === euros(now.price))) return [];
  return [
    {
      code: 'PRIX_DIFFERENT',
      level: 'A_RELIRE',
      fact: `Le message annonce ${[...new Set(written)].join(' et ')} €, votre carte en ligne indique ${now.price} € pour « ${now.name} ».`,
      price: { dish: now.name, current: now.price, written: [...new Set(written)] },
      obsoleteWhen: 'le message et la carte affichent le même prix',
    },
  ];
}

/**
 * `sendAt` : l'heure prévue si elle est à venir, sinon maintenant. Rien n'est écrit.
 * Une vérification qui échoue devient « invérifiable », jamais un défaut.
 */
export async function checkCampaign(args: {
  campaign: CheckedCampaign;
  restaurant: CheckedRestaurant;
  site: Site;
  now: Date;
}): Promise<{ findings: Finding[]; deadline: Engagement['deadline'] }> {
  const { campaign, restaurant, site, now } = args;
  const timeZone = restaurant.timezone || 'Europe/Paris';
  const findings: Finding[] = [];
  let deadline: Engagement['deadline'] = null;
  const planned = campaign.scheduledAt && campaign.scheduledAt > now ? campaign.scheduledAt : null;
  const sendAt = planned ?? now;
  const hasLink = hasBookingLink(campaign.bodyTemplate);
  const obstacle = (code: string, fact: string, obsoleteWhen: string) =>
    findings.push({ code, level: 'OBSTACLE', fact, obsoleteWhen });

  if (planned && !withinSendHours(campaign.timezone, restaurant.timezone, planned)) {
    obstacle(
      CAMPAIGN_OUTSIDE_HOURS,
      `L’envoi est prévu le ${frDateTime(planned, timeZone)}, hors des heures d’envoi (8 h à 20 h).`,
      'l’heure d’envoi change',
    );
  }

  const { targetServiceStart: start, targetServiceEnd: end } = campaign;
  const target = targetOf(campaign);
  if (start && end && target) {
    const check = targetServiceCheck({ start, end }, restaurant, hasLink);
    const stop = check.stop(sendAt);
    const when = `le ${target.service} du ${new Date(`${target.date}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}`;
    const atSend = planned ? `à l’heure prévue (${frDateTime(planned, timeZone)})` : 'maintenant';
    if (stop === TARGET_SERVICE_ENDED) {
      obstacle(
        stop,
        planned
          ? `Le service annoncé, ${when}, sera passé ${atSend}.`
          : `Le service annoncé, ${when}, est passé.`,
        'un autre service est choisi',
      );
    } else if (stop === TARGET_SERVICE_CLOSED) {
      obstacle(
        stop,
        `Vous n’ouvrez pas ${when} : l’invitation ne partira pas.`,
        'le service rouvre ou l’annonce vise un autre jour',
      );
    } else if (stop === TARGET_SERVICE_BOOKING_CLOSED) {
      obstacle(
        stop,
        `Pour ${when}, plus rien ne sera réservable en ligne ${atSend}.`,
        'l’envoi est avancé ou la réservation en ligne rouvre',
      );
    } else {
      const last = check.slots.at(-1)?.at;
      if (last && hasLink) {
        deadline = {
          at: new Date(last.getTime() - check.leadMinutes * 60_000).toISOString(),
          reason: 'dernière réservation en ligne possible pour ce service',
        };
      }
      try {
        const tables = await targetServiceTableStop({
          restaurantId: campaign.restaurantId,
          slots: check.slots,
          minLeadTimeMinutes: check.leadMinutes,
          online: hasLink,
          now,
        });
        if (tables === TARGET_SERVICE_FULL) {
          obstacle(
            tables,
            `Aucune table libre pour 2 personnes ${when} à cet instant.`,
            'une table se libère',
          );
        } else if (tables === TARGET_SERVICE_NO_FLOOR_PLAN) {
          obstacle(
            tables,
            'Sans plan de salle, le lien de réservation ne proposera aucune table.',
            'le plan de salle est renseigné',
          );
        }
      } catch {
        findings.push({
          code: 'DISPONIBILITE_INVERIFIABLE',
          level: 'INVERIFIABLE',
          fact: `La disponibilité ${when} n’a pas pu être lue.`,
          obsoleteWhen: 'la lecture réussit',
        });
      }
    }
  } else if (
    hasLink &&
    (!isPublicConnectPage(restaurant) || ['ARCHIVED', 'SUSPENDED'].includes(restaurant.siteStatus))
  ) {
    obstacle(
      BOOKING_LINK_OFFLINE,
      'Le message porte un lien de réservation, mais votre page n’est pas en ligne.',
      'la page est publiée',
    );
  }

  const house = campaign.visual?.house as { headline?: string } | null | undefined;
  if (target) {
    const stale = staleInvitation(
      { subject: campaign.subject, body: campaign.bodyTemplate, headline: house?.headline },
      target,
    );
    if (stale.length) {
      obstacle(
        'DATE_PERIMEE',
        `Le message cite « ${[...new Set(stale.flatMap((s) => s.mentions))].join(' », « ')} », qui n’est pas le service annoncé : l’envoi sera refusé.`,
        'le texte est corrigé',
      );
    }
  }
  findings.push(...menuFindings(campaign, site));
  return { findings, deadline };
}
