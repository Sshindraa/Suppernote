/**
 * La lecture Studio d'un restaurant, à partir des campagnes, des clients et de la carte en ligne.
 * Lecture seule. Les automatisations n'en font pas partie : le gérant ne les a pas demandées une à une.
 */
import type { ConnectVersion, ConnectDesign } from '@suppernote/shared';
import { MarketingCampaignStatus as Status, type MarketingChannel } from '@prisma/client';
import { db } from '../../shared/db/client';
import { marketingSendsOpen } from '../marketing/marketing-pilot';
import {
  CAMPAIGN_OUTSIDE_HOURS,
  HOLDOUT_INCLUSION_REASON,
  STOPPED_SERVICE_CODES,
  TARGET_SERVICE_ENDED,
  TARGET_SERVICE_RESUMED,
  messageOutcome,
} from '../marketing/marketing-campaign.service';
import { getCampaignReservationTotals } from '../marketing/marketing-report.service';
import { avoidRuleFor, checkRecipientEligibility } from '../marketing/recipient-eligibility';
import { hasServiceEnded } from '../marketing/service-send-window';
import { PILOT_GAP_HOURS } from '../marketing-arbiter/pressure';
import { arbitrate, type Planned } from './arbitration';
import { checkCampaign, targetOf, type CheckedCampaign, type Site } from './checks';
import { loadConsentRefusals } from './consent';
import { datesRef } from './decisions';
import type {
  Action,
  Conflict,
  DecisionRef,
  Engagement,
  EngagementState,
  Finding,
  Proposal,
  Result,
  StudioReading,
} from './types';

const DAY_MS = 86_400_000;
/** shortcut: un brouillon sans date resté intact aussi longtemps est rappelé. Posé à la main. */
const FORGOTTEN_DAYS = 14;
/** Ce qui est terminé reste lisible un mois ; ce qui ne l'est pas reste tant que c'est ouvert. */
const PAST_DAYS = 30;
/** Et au plus ce nombre de campagnes terminées, les plus récentes. */
const PAST_MAX = 50;
/** Une campagne programmée qui n'a pas démarré après ce délai a manqué son heure. */
const LATE_MS = 15 * 60_000;
const LIVE = [Status.DRAFT, Status.READY, Status.SCHEDULED, Status.SENDING, Status.PAUSED];
/** Annulations que le produit fait seul : ce n'est pas un abandon demandé par le gérant. */
const SYSTEM_CANCELS = ['REACTIVATION_EMAIL_ONLY', 'AUTOMATION_ALREADY_DISPATCHED'];

const EXCLUSIONS: Record<string, string> = {
  UNKNOWN: 'fiche introuvable',
  DUPLICATE: 'fiche en double',
  ALREADY_BOOKED: 'a déjà réservé',
  SOLICITED: 'invité à moins de 7 jours',
  BOOKED_NEARBY: 'attendu à quelques jours près',
  BOOKING_BLOCKED: 'doit appeler pour réserver',
};

/**
 * shortcut: mêmes motifs que l’écran Marketing actuel (`serviceStop`), à partager quand le Studio
 * aura son écran.
 */
const STOP_REASONS: Record<string, string> = {
  TARGET_SERVICE_ENDED: 'Le service est terminé.',
  TARGET_SERVICE_CLOSED: 'Le restaurant est fermé pour ce service.',
  TARGET_SERVICE_BOOKING_CLOSED: 'Les réservations pour ce service sont closes.',
  TARGET_SERVICE_FULL: 'Aucune table pour 2 personnes n’a été trouvée sur ce service.',
  TARGET_SERVICE_NO_FLOOR_PLAN: 'Aucun plan de salle n’est enregistré.',
  TARGET_SERVICE_SEND_INTERRUPTED: 'L’envoi n’a pas pu se terminer après plusieurs essais.',
  CAMPAIGN_OUTSIDE_HOURS: 'Les campagnes partent entre 8 h et 20 h.',
  LIEN_HORS_LIGNE: 'Votre page de réservation n’est pas en ligne.',
};

const NOT_COVERED = [
  'Droits de la photo : la confirmation du gérant est enregistrée, la licence n’est pas vérifiée.',
  'Plat annoncé : lu dans l’habillage de l’e-mail et comparé à la carte en ligne, pas à la cuisine.',
  'Jour d’une annonce sans service (nouvelle carte, fermeture, soirée) : aucun champ ne le garde.',
  'Visites réelles : la règle de présence (PR 945) n’est pas branchée, aucune visite n’est affichée.',
  'Demande formulée mais jamais enregistrée en brouillon : elle n’existe nulle part.',
];

const frDay = (at: Date, timeZone: string) =>
  at.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone });

type Row = CheckedCampaign & {
  audienceMembers: Array<{ customerId: string; inclusionReason: string; snapshot: unknown }>;
};

function stateOf(row: Row, findings: Finding[], ended: boolean, now: Date): EngagementState {
  if (row.status === Status.SENT) return 'TERMINEE';
  if (row.status === Status.FAILED) return 'EN_ECHEC';
  if (row.status === Status.CANCELLED) return 'ABANDONNEE';
  if (row.status === Status.SENDING) return 'EN_ENVOI';
  if (ended || row.lastErrorCode === TARGET_SERVICE_ENDED) return 'OBSOLETE';
  const missed =
    row.scheduledAt &&
    row.scheduledAt.getTime() < now.getTime() - LATE_MS &&
    row.status !== Status.PAUSED;
  if (missed || row.lastErrorCode === CAMPAIGN_OUTSIDE_HOURS) return 'A_REPROGRAMMER';
  if (row.status === Status.PAUSED) return 'SUSPENDUE';
  if (findings.some((f) => f.level === 'OBSTACLE' || f.level === 'A_RELIRE'))
    return 'DECISION_EN_ATTENTE';
  if (row.status === Status.SCHEDULED) return 'PROGRAMMEE';
  return row.status === Status.READY ? 'PRETE' : 'EN_PREPARATION';
}

function actionsFor(row: Row, state: EngagementState, sendsOpen: boolean): Action[] {
  const base = `/marketing/campaigns/${row.id}`;
  const action = (
    code: Action['code'],
    label: string,
    method: Action['method'],
    path = base,
  ): Action => ({ code, label, method, path });
  const abandon = action('ABANDONNER', 'Abandonner', 'POST', `${base}/cancel`);
  if (row.status === Status.DRAFT || row.status === Status.READY) {
    return [
      action('MODIFIER', 'Modifier', 'PATCH'),
      ...(sendsOpen && state !== 'OBSOLETE'
        ? [action('PROGRAMMER', 'Programmer', 'POST', `${base}/schedule`)]
        : []),
      abandon,
    ];
  }
  if (row.status === Status.SCHEDULED) {
    return [
      action('DEPROGRAMMER', 'Retirer la programmation', 'POST', `${base}/unschedule`),
      abandon,
    ];
  }
  if (row.status === Status.PAUSED) {
    const resumable = (STOPPED_SERVICE_CODES as readonly (string | null)[]).includes(
      row.lastErrorCode,
    );
    return [
      ...(resumable
        ? [action('REPRENDRE', 'Reprendre en brouillon', 'POST', `${base}/resume`)]
        : []),
      abandon,
    ];
  }
  if (row.status === Status.SENT) {
    return [action('VOIR_RESULTATS', 'Voir les résultats', 'GET', `${base}/report`)];
  }
  return [];
}

const KINDS: Proposal['kind'][] = ['BLOCAGE', 'ECHEANCE', 'FACULTATIF', 'ANCIENNE'];

/** Ce qui empêche un envoi, ce qui a une date, ce qui peut attendre, ce qui a vieilli. */
function kindOf(e: Engagement, blocking: Finding[]): Proposal['kind'] {
  if (e.state === 'SUSPENDUE' || e.state === 'A_REPROGRAMMER' || e.state === 'EN_ECHEC') {
    return 'BLOCAGE';
  }
  // Un service passé ne bloque un envoi que s'il était programmé.
  if (e.state === 'OBSOLETE') return e.source.status === 'SCHEDULED' ? 'BLOCAGE' : 'ANCIENNE';
  if (blocking.some((f) => f.level === 'OBSTACLE')) return 'BLOCAGE';
  if (blocking.length) return e.deadline ? 'ECHEANCE' : 'FACULTATIF';
  return 'ANCIENNE';
}

/** Le même prix périmé sur plusieurs annonces est une seule décision : elles se corrigent ensemble. */
function groupSameCause(decisions: Proposal[]): Proposal[] {
  const groups = new Map<string, Proposal[]>();
  const alone: Proposal[] = [];
  for (const decision of decisions) {
    const blocking = (decision.details.findings ?? []).filter(
      (f) => f.level === 'OBSTACLE' || f.level === 'A_RELIRE',
    );
    const price = blocking.length === 1 ? blocking[0]!.price : undefined;
    if (!price || price.written.length !== 1) {
      alone.push(decision);
      continue;
    }
    const cause = `${price.dish}:${price.written[0]}:${price.current}`;
    groups.set(cause, [...(groups.get(cause) ?? []), decision]);
  }
  for (const [cause, members] of groups) {
    if (members.length === 1) {
      alone.push(members[0]!);
      continue;
    }
    const [first] = [...members].sort((a, b) =>
      (a.deadline?.at ?? '9').localeCompare(b.deadline?.at ?? '9'),
    );
    alone.push({
      ...first!,
      id: `prix:${cause}`,
      title: `${members.length} annonces affichent un ancien prix`,
      source: {
        type: 'shared_cause',
        ids: members.map((m) => ('id' in m.source ? m.source.id : '')),
      },
      actions: members.flatMap((m) => m.actions),
    });
  }
  return alone;
}

const PARALLEL_READS = 4;
const membersOf = (row: Row) =>
  row.audienceMembers.filter((m) => m.inclusionReason !== HOLDOUT_INCLUSION_REASON);

export async function readStudio(restaurantId: string, now = new Date()): Promise<StudioReading> {
  const [restaurant, open, closed, connect, stored] = await Promise.all([
    db.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: {
        name: true,
        timezone: true,
        openingHours: true,
        closures: true,
        slug: true,
        siteStatus: true,
        publishedAt: true,
        agenticOptIn: true,
        exposureSettings: { select: { minLeadTimeMinutes: true, connectPublished: true } },
      },
    }),
    // Les demandes ouvertes, toutes : une ancienne ne doit pas tomber de la liste.
    db.marketingCampaign.findMany({
      where: { restaurantId, automationDispatches: { none: {} }, status: { in: LIVE } },
      include: {
        visual: { select: { house: true } },
        audienceMembers: {
          select: { customerId: true, inclusionReason: true, snapshot: true },
          orderBy: { customerId: 'asc' },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    // Le terminé : borné en durée et en nombre, sans ses destinataires.
    db.marketingCampaign.findMany({
      where: {
        restaurantId,
        automationDispatches: { none: {} },
        status: { notIn: LIVE },
        updatedAt: { gte: new Date(now.getTime() - PAST_DAYS * DAY_MS) },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: PAST_MAX,
    }),
    db.connectSite.findUnique({
      where: { restaurantId },
      select: { published: true, history: true },
    }),
    db.marketingStudioDecision.findMany({
      where: { campaign: { restaurantId, status: { in: LIVE } } },
    }),
  ]);
  const choices = new Map(stored.map((d) => [`${d.campaignId}|${d.kind}|${d.subject}`, d]));
  /** Le choix du gérant, seulement si les circonstances sont restées les mêmes. */
  const remembered = (campaignId: string, ref: DecisionRef) => {
    const choice = choices.get(`${campaignId}|${ref.kind}|${ref.subject}`);
    return choice?.circumstances === ref.circumstances ? choice : undefined;
  };
  const rows: Row[] = [
    ...(open as Row[]),
    ...closed.reverse().map((row) => ({ ...row, visual: null, audienceMembers: [] }) as Row),
  ];
  // Une seule lecture des messages et des réservations, quel que soit le nombre de campagnes.
  const reported = rows.filter((r) => r.status === Status.SENT || r.status === Status.PAUSED);
  const ids = reported.map((r) => r.id);
  const [allMessages, totals] = await Promise.all([
    db.campaignMessage.findMany({
      where: { campaignId: { in: ids } },
      select: {
        campaignId: true,
        customerId: true,
        status: true,
        errorCode: true,
        acceptedAt: true,
      },
    }),
    getCampaignReservationTotals(restaurantId, ids),
  ]);
  const messagesOf = new Map<string, typeof allMessages>();
  for (const message of allMessages) {
    const list = messagesOf.get(message.campaignId);
    if (list) list.push(message);
    else messagesOf.set(message.campaignId, [message]);
  }
  const timeZone = restaurant.timezone || 'Europe/Paris';
  const site: Site = connect
    ? {
        published: connect.published as ConnectDesign | null,
        history: (connect.history ?? []) as unknown as ConnectVersion[],
      }
    : null;
  const sendsOpen = marketingSendsOpen(restaurantId);

  // La règle d'envoi, lue annonce par annonce : quatre à la fois, c'est le plus long de la lecture.
  const eligibilities = new Map<string, ReturnType<typeof checkRecipientEligibility>>();
  const dated = rows.filter((r) => (LIVE as string[]).includes(r.status) && membersOf(r).length);
  const consents = new Map<MarketingChannel, Promise<Map<string, string>>>();
  for (const channel of new Set(dated.map((row) => row.channel))) {
    const ids = dated.filter((row) => row.channel === channel).flatMap((row) => membersOf(row));
    const loaded = loadConsentRefusals(
      restaurantId,
      channel,
      [...new Set(ids.map((m) => m.customerId))],
      now,
    );
    loaded.catch(() => undefined); // relu plus bas, annonce par annonce
    consents.set(channel, loaded);
  }
  for (let i = 0; i < dated.length; i += PARALLEL_READS) {
    await Promise.allSettled(
      dated.slice(i, i + PARALLEL_READS).map((row) => {
        const { selectionGoal: goal, segmentKey } = (membersOf(row)[0]!.snapshot ?? {}) as {
          selectionGoal?: unknown;
          segmentKey?: string;
        };
        const reached = new Set(
          (messagesOf.get(row.id) ?? [])
            // Même règle que la reprise : un message peut-être reçu n'est pas renvoyé.
            .filter((message) => messageOutcome(message) !== 'notSent')
            .map((message) => message.customerId),
        );
        const eligibility = checkRecipientEligibility({
          restaurantId,
          channel: row.channel,
          customerIds: membersOf(row)
            .map((m) => m.customerId)
            .filter((id) => !reached.has(id)),
          sendAt: row.scheduledAt && row.scheduledAt > now ? row.scheduledAt : now,
          moment: 'SEND',
          campaignId: row.id,
          targetServiceStart: row.targetServiceStart,
          avoid: avoidRuleFor({
            goal,
            objective: row.objective,
            segmentKey,
            fill: !goal && Boolean(row.targetServiceStart) && !row.segmentId,
          }),
          now,
        });
        eligibilities.set(row.id, eligibility);
        return eligibility;
      }),
    );
  }

  const engagements: Engagement[] = [];
  const planned: Planned[] = [];
  const results: Result[] = [];
  const abandoned: StudioReading['abandoned'] = [];
  const forgotten = new Map<string, number>();

  for (const row of rows) {
    if (row.status === Status.CANCELLED) {
      // Remplacée par son brouillon de reprise : la demande continue, sous l'autre identifiant.
      if (
        row.lastErrorCode !== TARGET_SERVICE_RESUMED &&
        !SYSTEM_CANCELS.includes(row.lastErrorCode ?? '')
      ) {
        abandoned.push({ id: row.id, title: row.name, at: row.updatedAt.toISOString() });
      }
      continue;
    }
    const live = (LIVE as string[]).includes(row.status);
    const target = targetOf(row);
    const ended =
      live &&
      !!row.targetServiceStart &&
      !!row.targetServiceEnd &&
      hasServiceEnded(
        { start: row.targetServiceStart, end: row.targetServiceEnd },
        restaurant.timezone,
        now,
      );
    const checked =
      live && row.status !== Status.SENDING
        ? await checkCampaign({ campaign: row, restaurant, site, now })
        : { findings: [], deadline: null };
    const kept: NonNullable<Engagement['kept']> = [];
    const findings = checked.findings.flatMap((finding): Finding[] => {
      const ref = finding.decision;
      if (!ref) return [finding];
      const choice = remembered(row.id, ref);
      if (!choice) return [finding];
      kept.push({
        kind: ref.kind,
        subject: ref.subject,
        label: finding.price
          ? `${finding.price.written.join(' et ')} € gardé, la carte indique ${finding.price.current} €.`
          : `Maintenu : ${finding.fact}`,
        decidedAt: choice.decidedAt.toISOString(),
      });
      return [];
    });
    const state = stateOf(row, findings, ended, now);

    const messages = messagesOf.get(row.id) ?? [];
    const delivery = { accepted: 0, toVerify: 0, notSent: 0 };
    const reached = new Set<string>();
    for (const message of messages) {
      const outcome = messageOutcome(message);
      delivery[outcome]++;
      // Même règle que la reprise : un message peut-être reçu n'est pas renvoyé.
      if (outcome !== 'notSent') reached.add(message.customerId);
    }

    let audience: Engagement['audience'] = null;
    let recipientIds: string[] = [];
    const members = membersOf(row);
    // Aucun client retenu : c'est un fait enregistré, pas une lecture manquante.
    if (live && !members.length) audience = { captured: 0, reachable: 0, excluded: {} };
    const upcomingSend = row.scheduledAt && row.scheduledAt > now ? row.scheduledAt : null;
    if (live && state !== 'OBSOLETE' && members.length) {
      try {
        const eligibility = await eligibilities.get(row.id)!;
        const withdrawn = await consents.get(row.channel)!;
        recipientIds = eligibility.eligible.filter((id) => !withdrawn.has(id)).sort();
        const excluded: Record<string, number> = {};
        for (const { customerId } of members) {
          if (reached.has(customerId)) continue;
          const reason = eligibility.refused.get(customerId);
          const label = withdrawn.get(customerId) ?? (reason && EXCLUSIONS[reason]);
          if (label) excluded[label] = (excluded[label] ?? 0) + 1;
        }
        audience = { captured: members.length, reachable: recipientIds.length, excluded };
        if (!recipientIds.length) {
          findings.push({
            code: 'PLUS_PERSONNE',
            level: 'OBSTACLE',
            fact: `Aucun des ${members.length} destinataires ne recevrait ce message à cette date : ${Object.entries(
              excluded,
            )
              .map(([label, count]) => `${label} (${count})`)
              .join(', ')}.`,
            obsoleteWhen: 'la date ou les destinataires changent',
          });
        } else if (recipientIds.length < members.length - reached.size) {
          findings.push({
            code: 'PUBLIC_REDUIT',
            level: 'OBSERVATION',
            fact: `${recipientIds.length} des ${members.length} destinataires prévus le recevraient.`,
            obsoleteWhen: 'les réservations ou les invitations récentes changent',
          });
        }
      } catch {
        findings.push({
          code: 'PUBLIC_INVERIFIABLE',
          level: 'INVERIFIABLE',
          fact: 'Les destinataires n’ont pas pu être relus.',
          obsoleteWhen: 'la lecture réussit',
        });
      }
    }

    const age = Math.floor((now.getTime() - row.updatedAt.getTime()) / DAY_MS);
    if (
      (row.status === Status.DRAFT || row.status === Status.READY) &&
      !row.scheduledAt &&
      !row.targetServiceStart &&
      age >= FORGOTTEN_DAYS
    ) {
      forgotten.set(row.id, age);
    }

    if (row.status === Status.SENT || row.status === Status.PAUSED) {
      const { accepted } = delivery;
      if (row.status === Status.PAUSED) {
        findings.unshift({
          code: 'ENVOI_ARRETE',
          level: 'OBSTACLE',
          fact: `L’envoi est arrêté : ${accepted ? `${accepted} message(s) déjà parti(s)` : 'aucun message n’est parti'}. ${STOP_REASONS[row.lastErrorCode ?? ''] ?? ''}`.trim(),
          obsoleteWhen: 'la campagne est reprise ou abandonnée',
        });
      }
      if (row.status === Status.SENT || accepted) {
        results.push({
          id: row.id,
          title: row.name,
          status: row.status,
          accepted,
          notSent: delivery.notSent,
          reservations: totals.get(row.id)?.reservations ?? 0,
          covers: totals.get(row.id)?.covers ?? 0,
        });
      }
    }

    engagements.push({
      id: row.id,
      title: row.name,
      state,
      source: {
        type: 'marketing_campaign',
        id: row.id,
        status: row.status,
        lastErrorCode: row.lastErrorCode,
      },
      plannedSendAt: row.scheduledAt?.toISOString() ?? null,
      service: target,
      deadline:
        upcomingSend && (!checked.deadline || upcomingSend.toISOString() < checked.deadline.at)
          ? { at: upcomingSend.toISOString(), reason: 'envoi prévu' }
          : checked.deadline,
      audience,
      ...(row.status === Status.PAUSED && { delivery }),
      findings,
      actions: actionsFor(row, state, sendsOpen),
      kept,
    });

    // Un conflit ne se juge qu'entre deux départs datés, et encore possibles.
    if (
      upcomingSend &&
      (row.status === Status.SCHEDULED ||
        row.status === Status.DRAFT ||
        row.status === Status.READY) &&
      !findings.some((f) => f.level === 'OBSTACLE') &&
      recipientIds.length
    ) {
      planned.push({
        id: row.id,
        title: row.name,
        channel: row.channel,
        sendAt: upcomingSend,
        latest: row.targetServiceEnd,
        target: target ? `${target.date}:${target.service}` : null,
        timezone: row.timezone,
        recipientIds,
      });
    }
  }

  const conflicts: Conflict[] = [];
  for (let i = 0; i < planned.length; i++) {
    for (let j = i + 1; j < planned.length; j++) {
      const conflict = arbitrate(planned[i]!, planned[j]!, timeZone, now);
      if (conflict) conflicts.push(conflict);
    }
  }

  const byId = new Map(engagements.map((e) => [e.id, e]));
  // Au départ, la règle des 7 jours écarte qui vient d'être invité : l'annoncer avant.
  const invited = new Map<string, Planned>();
  for (const send of [...planned].sort((a, b) => a.sendAt.getTime() - b.sendAt.getTime())) {
    const engagement = byId.get(send.id)!;
    const takers = new Map<string, string>();
    const free = send.recipientIds.filter((id) => {
      const earlier = invited.get(id);
      const gap = earlier ? send.sendAt.getTime() - earlier.sendAt.getTime() : Infinity;
      if (gap >= PILOT_GAP_HOURS * 3_600_000) return true;
      takers.set(earlier!.id, earlier!.title);
      return false;
    });
    if (engagement.audience) engagement.audience.expected = free.length;
    if (takers.size) {
      if (engagement.audience) engagement.audience.takenBy = [...takers.values()];
      engagement.limit = conflicts.find((c) => c.b.id === send.id && takers.has(c.a.id));
    }
    // Seul un envoi programmé est acquis : un brouillon daté ne prend la place de personne.
    if (engagement.source.status === Status.SCHEDULED) for (const id of free) invited.set(id, send);
  }
  // La seconde annonce porte le constat, que le recoupement demande un choix ou non.
  const rowOf = new Map(rows.map((row) => [row.id, row]));
  for (const conflict of conflicts) {
    // Un choix par paire : garder les dates face à une annonce ne dit rien des autres.
    const ref = datesRef(rowOf.get(conflict.a.id)!, rowOf.get(conflict.b.id)!);
    const choice = remembered(conflict.b.id, ref);
    if (choice) {
      byId.get(conflict.b.id)!.kept!.push({
        kind: ref.kind,
        subject: ref.subject,
        label: `Dates gardées face à « ${conflict.a.title} » : ${conflict.shared} clients en commun.`,
        decidedAt: choice.decidedAt.toISOString(),
      });
    } else conflict.decision = ref;
    byId.get(conflict.b.id)!.findings.push({
      code: 'PUBLIC_PARTAGE',
      level: 'OBSERVATION',
      fact: `${conflict.shared} clients communs avec « ${conflict.a.title} », qui part avant : sans choix, ${conflict.b.alone} recevront ce message.`,
      obsoleteWhen: 'la première annonce est retirée ou les dates s’écartent de 7 jours',
    });
  }
  const decisions: Proposal[] = [];
  for (const e of engagements) {
    const blocking = e.findings.filter((f) => f.level === 'OBSTACLE' || f.level === 'A_RELIRE');
    const age = forgotten.get(e.id);
    const needs: Partial<Record<EngagementState, string>> = {
      DECISION_EN_ATTENTE: blocking.some((f) => f.level === 'OBSTACLE')
        ? `« ${e.title} » ne peut pas partir en l’état`
        : `À relire avant l’envoi : « ${e.title} »`,
      OBSOLETE: `« ${e.title} » : le service est passé, à reprogrammer ou abandonner`,
      A_REPROGRAMMER: `« ${e.title} » n’est pas partie : à reprogrammer`,
      SUSPENDUE: `« ${e.title} » est arrêtée`,
      EN_ECHEC: `« ${e.title} » a échoué`,
    };
    let title = needs[e.state];
    if (title && e.delivery && e.delivery.accepted + e.delivery.toVerify > 0) {
      title = `« ${e.title} » est partie en partie : ${e.delivery.notSent} envois restants`;
    }
    let code: string = blocking[0]?.code ?? e.state;
    const facts = blocking.map((f) => f.fact);
    if (!title && age !== undefined) {
      title = `« ${e.title} » attend depuis ${age} jours`;
      code = 'OUBLIEE';
      facts.push(
        `Préparée le ${frDay(new Date(now.getTime() - age * DAY_MS), timeZone)}, jamais programmée, sans date ni service.`,
      );
    }
    if (!title) continue;
    if (!facts.length && e.source.lastErrorCode) facts.push(`Motif : ${e.source.lastErrorCode}.`);
    decisions.push({
      id: `${e.id}:${code}`,
      title,
      facts,
      deadline: e.deadline,
      source: e.source,
      actions: e.actions,
      obsoleteWhen: blocking.length
        ? blocking.map((f) => f.obsoleteWhen)
        : ['l’annonce est programmée, reprise ou abandonnée'],
      details: { findings: e.findings },
      kind: kindOf(e, blocking),
    });
  }
  for (const conflict of conflicts.filter((c) => c.significant && c.decision)) {
    decisions.push({
      id: conflict.id,
      title: `« ${conflict.a.title} » et « ${conflict.b.title} » visent les mêmes clients`,
      facts: [`${conflict.shared} clients communs.`, conflict.withoutChoice],
      deadline: { at: conflict.a.sendAt, reason: 'premier envoi' },
      source: { type: 'audience_overlap', ids: [conflict.a.id, conflict.b.id] },
      actions: [...byId.get(conflict.a.id)!.actions, ...byId.get(conflict.b.id)!.actions],
      obsoleteWhen: ['les dates ou les destinataires changent', 'la première annonce part'],
      details: { conflict },
      kind: 'ECHEANCE',
    });
  }
  // La plus pressante d'abord : obstacle, échéance, facultatif, ancien ; puis la date la plus proche.
  const proposals = groupSameCause(decisions).sort(
    (a, b) =>
      KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
      (a.deadline?.at ?? '9').localeCompare(b.deadline?.at ?? '9') ||
      a.id.localeCompare(b.id),
  );

  const concerned = new Set(
    proposals.flatMap((p) => ('ids' in p.source ? p.source.ids : [p.source.id])),
  );
  const programmed = ['SCHEDULED', 'SENDING'];
  const upcoming = engagements
    .filter((e) => programmed.includes(e.source.status))
    .sort((a, b) => (a.plannedSendAt ?? '').localeCompare(b.plannedSendAt ?? ''));
  const drafts = engagements.filter((e) => ['DRAFT', 'READY', 'PAUSED'].includes(e.source.status));
  return {
    asOf: now.toISOString(),
    sendsOpen,
    main: proposals[0] ?? null,
    decisions: proposals.slice(1),
    upcoming,
    drafts,
    untouched: engagements
      .filter((e) => !concerned.has(e.id) && !['TERMINEE', 'EN_ECHEC'].includes(e.state))
      .map((e) => e.id),
    attention: engagements.flatMap((e) => e.findings.map((f) => ({ ...f, engagementId: e.id }))),
    abandoned,
    results,
    quiet: proposals.length
      ? null
      : upcoming.length
        ? `Rien à décider. ${upcoming.length} annonce${upcoming.length > 1 ? 's' : ''} programmée${upcoming.length > 1 ? 's' : ''}, aucun obstacle vu.`
        : 'Rien à décider aujourd’hui.',
    notCovered: NOT_COVERED,
  };
}
