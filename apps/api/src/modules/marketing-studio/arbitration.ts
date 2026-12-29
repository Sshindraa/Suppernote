/**
 * Deux annonces, un public commun, à moins de 7 jours : ce que donne chaque répartition. Calcul seul :
 * aucun destinataire n'est réservé ni bloqué, et aucune option n'est choisie à la place du gérant.
 */
import { allocateAttention } from '../marketing-strategy/attention';
import { PILOT_GAP_HOURS } from '../marketing-arbiter/pressure';
import { withinSendHours } from '../marketing/marketing-campaign.service';
import type { ArbitrationOption, Conflict } from './types';

export type Planned = {
  id: string;
  title: string;
  channel: string;
  sendAt: Date;
  /** Fin du service visé : au-delà, l'annonce ne peut plus être reportée. */
  latest: Date | null;
  /** Service visé, sous forme comparable. */
  target: string | null;
  timezone: string;
  recipientIds: string[];
};

const HOUR_MS = 3600_000;
/** La règle compte depuis le départ réel : à 7 jours juste, un retard d'une minute écarte tout. */
const SEND_DELAY_MARGIN_MS = HOUR_MS;
/** Sous ce reste, l'annonce n'atteint « presque personne » (même seuil que la stratégie). */
const MIN_REMAINDER = 0.2;

const reach = (a: number, b: number, people: number) => ({ a, b, people });

function postpone(later: Planned, first: Planned, restaurantTimezone: string) {
  const at = new Date(
    later.sendAt.getTime() +
      Math.ceil(
        (first.sendAt.getTime() +
          PILOT_GAP_HOURS * HOUR_MS +
          SEND_DELAY_MARGIN_MS -
          later.sendAt.getTime()) /
          (24 * HOUR_MS),
      ) *
        24 *
        HOUR_MS,
  );
  const possible =
    (!later.latest || at < later.latest) && withinSendHours(later.timezone, restaurantTimezone, at);
  return possible ? at : null;
}

export function arbitrate(
  x: Planned,
  y: Planned,
  restaurantTimezone: string,
  now: Date,
): Conflict | null {
  if (Math.abs(x.sendAt.getTime() - y.sendAt.getTime()) >= PILOT_GAP_HOURS * HOUR_MS) return null;
  const [a, b] = [x, y].sort(
    (l, r) => l.sendAt.getTime() - r.sendAt.getTime() || l.id.localeCompare(r.id),
  ) as [Planned, Planned];
  const inA = new Set(a.recipientIds);
  const shared = b.recipientIds.filter((id) => inA.has(id)).length;
  if (!shared) return null;
  const sizeA = a.recipientIds.length;
  const sizeB = b.recipientIds.length;
  const people = sizeA + sizeB - shared;

  const preferred = (first: Planned, second: Planned) =>
    allocateAttention(
      [
        { id: first.id, relevantIds: first.recipientIds, sendAt: first.sendAt, priority: 1 },
        { id: second.id, relevantIds: second.recipientIds, sendAt: second.sendAt, priority: 2 },
      ],
      [],
    );
  const count = (rows: ReturnType<typeof preferred>, id: string) =>
    rows.find((r) => r.requestId === id)!.allocated.length;
  const forA = preferred(a, b);
  const forB = preferred(b, a);
  const half = Math.floor(shared / 2);

  const options: ArbitrationOption[] = [
    {
      code: 'PRIVILEGIER_A',
      label: `« ${a.title} » d’abord`,
      reach: reach(count(forA, a.id), count(forA, b.id), people),
      consequence: `« ${b.title} » perd ${shared} destinataires.`,
    },
    {
      code: 'PRIVILEGIER_B',
      label: `« ${b.title} » d’abord`,
      reach: reach(count(forB, a.id), count(forB, b.id), people),
      consequence:
        a.sendAt > now
          ? `« ${a.title} » perd ${shared} destinataires : il faut les retirer avant son départ.`
          : `« ${a.title} » perd ${shared} destinataires.`,
    },
    {
      code: 'PARTAGER',
      label: 'Partager le public commun',
      reach: reach(sizeA - half, sizeB - (shared - half), people),
      consequence: `Chacune garde une partie des ${shared} clients communs.`,
    },
  ];
  const later = postpone(b, a, restaurantTimezone);
  options.push({
    code: 'REPORTER',
    at: later?.toISOString(),
    label: `Reporter « ${b.title} »`,
    reach: later ? reach(sizeA, sizeB, people) : null,
    consequence: later
      ? `Envoi à partir du ${later.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: restaurantTimezone })} : les deux atteignent tout leur public.`
      : 'Impossible : le report dépasserait le service annoncé ou les heures d’envoi.',
  });
  const compatible = a.channel === b.channel && (!a.target || !b.target || a.target === b.target);
  options.push({
    code: 'REUNIR',
    label: 'Réunir en un seul message',
    reach: compatible ? reach(people, people, people) : null,
    consequence: compatible
      ? 'Un message à rédiger puis à relire : rien n’est composé automatiquement.'
      : 'Impossible : deux services différents ou deux canaux différents.',
  });

  const rest = sizeB - shared;
  return {
    id: `conflit:${[a.id, b.id].sort().join(':')}`,
    a: { id: a.id, title: a.title, sendAt: a.sendAt.toISOString(), alone: sizeA - shared },
    b: { id: b.id, title: b.title, sendAt: b.sendAt.toISOString(), alone: rest },
    shared,
    significant: rest < sizeB * MIN_REMAINDER,
    withoutChoice: `« ${a.title} » part la première ; les ${shared} clients communs ne recevront pas « ${b.title} » (un message par client tous les 7 jours).`,
    options,
  };
}
