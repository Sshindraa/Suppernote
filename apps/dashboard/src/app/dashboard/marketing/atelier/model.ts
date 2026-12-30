/** Ce que la page dit de chaque annonce : la seule question à poser, et les mots de la liste. */
import type { staleInvitation } from '@suppernote/shared';
import type { Conflict, DecisionRef, Engagement, Proposal, StudioReading } from './types';

export type Campaign = {
  id: string;
  name: string;
  objective?: string;
  status: string;
  subject: string | null;
  bodyTemplate: string;
  audienceCount: number;
  scheduledAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  channel: 'SMS' | 'EMAIL' | 'WHATSAPP';
  timezone?: string;
  targetServiceEnd?: string | null;
  /** Mentions qui contredisent le service annoncé, jugées par le serveur. */
  stale?: ReturnType<typeof staleInvitation>;
  acceptedCount?: number;
  lastErrorCode?: string | null;
  sendOutcome?: NonNullable<Engagement['delivery']>;
};

export type Question =
  | {
      kind: 'reprise';
      delivery: NonNullable<Engagement['delivery']>;
      resumable: boolean;
    }
  | { kind: 'blocage'; code: string; label: string; fact: string }
  | {
      kind: 'prix';
      dish: string;
      written: string[];
      current: string;
      decision?: DecisionRef;
    }
  | { kind: 'public'; conflict: Conflict }
  | { kind: 'oubli'; days: number };

const DAY_MS = 86_400_000;

const BLOCKERS: Record<string, string> = {
  DATE_PERIMEE: 'Date à corriger',
  TARGET_SERVICE_ENDED: 'Service passé',
  TARGET_SERVICE_CLOSED: 'Fermé ce jour-là',
  TARGET_SERVICE_BOOKING_CLOSED: 'Réservations closes',
  TARGET_SERVICE_FULL: 'Service complet',
  TARGET_SERVICE_NO_FLOOR_PLAN: 'Plan de salle manquant',
  CAMPAIGN_OUTSIDE_HOURS: 'Heure à changer',
  LIEN_HORS_LIGNE: 'Réservation en ligne coupée',
  PLAT_RETIRE: 'Plat retiré de la carte',
  PLUS_PERSONNE: 'Aucun destinataire prévu',
};

export const proposalsOf = (reading: StudioReading) =>
  [reading.main, ...reading.decisions].filter((p): p is Proposal => Boolean(p));

export function engagementOf(reading: StudioReading, id: string) {
  return [...reading.upcoming, ...reading.drafts].find((e) => e.id === id);
}

/**
 * Une lecture qui a échoué pour cette annonce : ce n'est pas un point à régler, mais ce n'est pas non
 * plus « rien à signaler ».
 */
export function unverifiedOf(reading: StudioReading, id: string) {
  return engagementOf(reading, id)?.findings.find((f) =>
    ['PUBLIC_INVERIFIABLE', 'DISPONIBILITE_INVERIFIABLE'].includes(f.code),
  );
}

/** Une seule question par annonce, la plus bloquante d'abord. */
export function questionFor(
  campaign: Campaign,
  reading: StudioReading,
  now = Date.now(),
): Question | null {
  const engagement = engagementOf(reading, campaign.id);
  if (!engagement) return null;
  if (campaign.status === 'PAUSED' && engagement.delivery) {
    return {
      kind: 'reprise',
      delivery: engagement.delivery,
      resumable: engagement.actions.some((a) => a.code === 'REPRENDRE'),
    };
  }
  const blocker = engagement.findings.find(
    (f) => (f.level === 'OBSTACLE' && f.code !== 'ENVOI_ARRETE') || f.code === 'PLAT_RETIRE',
  );
  if (blocker) {
    return {
      kind: 'blocage',
      code: blocker.code,
      label: BLOCKERS[blocker.code] ?? 'À vérifier',
      fact: blocker.fact,
    };
  }
  if (engagement.state === 'OBSOLETE' || engagement.state === 'A_REPROGRAMMER') {
    const missed = engagement.state === 'A_REPROGRAMMER';
    return {
      kind: 'blocage',
      code: engagement.state,
      label: missed ? 'Envoi manqué' : 'Service passé',
      fact: missed
        ? 'L’heure prévue est passée et rien n’est parti.'
        : 'Le service annoncé est passé.',
    };
  }
  const priced = engagement.findings.find((f) => f.price);
  if (priced?.price) return { kind: 'prix', ...priced.price, decision: priced.decision };
  const conflict = proposalsOf(reading)
    .map((p) => p.details.conflict)
    .find((c) => c?.b.id === campaign.id);
  if (conflict) return { kind: 'public', conflict };
  if (proposalsOf(reading).some((p) => p.id === `${campaign.id}:OUBLIEE`)) {
    return { kind: 'oubli', days: Math.floor((now - Date.parse(campaign.updatedAt)) / DAY_MS) };
  }
  return null;
}

export function signal(question: Question) {
  switch (question.kind) {
    case 'reprise':
      return `${question.delivery.notSent} envois restants`;
    case 'blocage':
      return question.label;
    case 'prix':
      return 'Prix à vérifier';
    case 'public':
      return `${question.conflict.shared} clients en commun`;
    case 'oubli':
      return `En attente depuis ${question.days} jours`;
  }
}

/** Les décisions à prendre, dans l'ordre de priorité : une correction commune compte pour une. */
export function decisionsOf(reading: StudioReading, questioned: string[]): string[][] {
  const left = new Set(questioned);
  const take = (ids: string[]) => {
    const found = ids.filter((id) => left.delete(id));
    return found.length ? [found] : [];
  };
  const ranked = proposalsOf(reading).flatMap(({ source, details }) => {
    if (source.type === 'shared_cause') return take(source.ids);
    if (details.conflict) return take([details.conflict.b.id]);
    return 'ids' in source ? source.ids.flatMap((id) => take([id])) : take([source.id]);
  });
  return [...ranked, ...questioned.flatMap((id) => take([id]))];
}

/**
 * « Point suivant » : la première décision jamais vue dans ce tour, par priorité ; quand toutes l'ont
 * été, un tour recommence. `seen` retient les annonces consultées : une décision réglée peut
 * disparaître sans faire revenir en arrière.
 */
export function nextDecision(decisions: string[][], current: string, seen: Set<string>) {
  const own = decisions.find((ids) => ids.includes(current)) ?? [current];
  own.forEach((id) => seen.add(id));
  const others = decisions.filter((ids) => !ids.includes(current));
  let next = others.find((ids) => !ids.some((id) => seen.has(id)));
  if (!next && others.length) {
    seen.clear();
    own.forEach((id) => seen.add(id));
    next = others[0];
  }
  return next?.[0];
}

/** Ce que l'annonce atteindra, envois programmés avant elle compris. */
export function reachOf(campaign: Campaign, engagement?: Engagement) {
  const audience = engagement?.audience;
  return audience?.expected ?? audience?.reachable ?? campaign.audienceCount;
}

export const clients = (n: number) => (n === 0 ? 'Aucun client' : `${n} client${n > 1 ? 's' : ''}`);

/**
 * Ce que la prévision dit de l'annonce, qu'une décision soit prise ou non. `null` : rien à signaler,
 * ou rien de lu — une lecture manquante n'est jamais un zéro.
 */
export function forecastOf(engagement?: Engagement): { title?: string; reason: string } | null {
  const audience = engagement?.audience;
  if (!audience) return null;
  const { captured, reachable, expected = reachable, takenBy = [], excluded } = audience;
  const title = 'Aucun destinataire prévu';
  if (!captured) return { title, reason: 'Aucun client n’a été retenu pour cette annonce.' };
  if (!reachable) {
    const why = Object.entries(excluded)
      .map(([label, count]) => `${label} (${count})`)
      .join(', ');
    return {
      title,
      reason: `Les règles d’envoi écartent les ${captured} clients retenus : ${why}.`,
    };
  }
  if (!takenBy.length || expected >= reachable) return null;
  const others = `« ${takenBy.join(' » et « ')} » ${takenBy.length > 1 ? 'partent' : 'part'} avant`;
  const rule = 'Un client reçoit au plus une invitation tous les 7 jours.';
  return expected
    ? { reason: `${others} : ${expected} destinataires prévus sur ${reachable}. ${rule}` }
    : { title, reason: `${others} et touche les mêmes clients. ${rule}` };
}

export function when(iso: string, style: 'court' | 'long' = 'court') {
  const at = new Date(iso);
  const width = style === 'court' ? 'short' : 'long';
  const day = at.toLocaleDateString('fr-FR', {
    weekday: width,
    day: 'numeric',
    month: width,
    timeZone: 'Europe/Paris',
  });
  const time = at.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Paris',
  });
  const [hour, minute] = time.split(':');
  return `${day} à ${Number(hour)} h${minute === '00' ? '' : ` ${minute}`}`;
}

// Même règle que la route serveur, qui reste seule juge (`price-correction.ts`).
const AMOUNT = /(\d{1,4}(?:[.,]\d{1,2})?)(?=\s*€)/g;
const euros = (value: string) => Number(value.replace(',', '.'));

export function replacePrice(text: string, from: string, to: string) {
  return text.replace(AMOUNT, (amount) => (euros(amount) === euros(from) ? to : amount));
}

const readable = (text: string) =>
  text
    .replaceAll('{{customer.firstName}}', 'Prénom')
    .replaceAll('{{restaurant.name}}', 'votre restaurant');

/** Les phrases qui changeraient, avant et après. `null` : le montant ne se corrige pas à coup sûr. */
export function priceChanges(campaign: Campaign, from: string, to: string) {
  const fields: Array<[string, string]> = [
    ['Objet', campaign.subject ?? ''],
    ['Message', campaign.bodyTemplate],
  ];
  const amounts = fields.flatMap(([, text]) => text.match(AMOUNT) ?? []);
  if (!amounts.length || amounts.some((amount) => euros(amount) !== euros(from))) return null;
  if (fields.some(([, text]) => (text.match(AMOUNT) ?? []).length > 1)) return null;
  return fields.flatMap(([label, text]) => {
    const line = text.split('\n').find((l) => l.match(AMOUNT));
    return line
      ? [{ label, before: readable(line), after: readable(replacePrice(line, from, to)) }]
      : [];
  });
}
