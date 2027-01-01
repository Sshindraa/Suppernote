/**
 * Contrôles anticipés d'une annonce : ce qui, avant le départ, la compromet ou mérite une relecture.
 * Les règles d'envoi sont celles du produit, appelées telles quelles. Ils ne remplacent aucun
 * contrôle fait par le worker.
 */
import type { MarketingCampaign, Restaurant } from '@prisma/client';
import { staleInvitation } from '@suppernote/shared';
import { utcToZonedParts } from '../../shared/timezone/restaurant-time';
import { isPublicConnectPage } from '../connect/connect.types';
import { menuFindings, type Site } from '../marketing/card-check';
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
export { menuFindings, type Site };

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
