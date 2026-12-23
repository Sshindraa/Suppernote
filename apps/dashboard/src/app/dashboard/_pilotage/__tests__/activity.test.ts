import { describe, expect, it } from 'vitest';
import {
  buildActivityFacts,
  buildJournalEntries,
  callOutcomeLabel,
  formatActivityTime,
  parseActivityPerformance,
  parseRecentActivity,
  reservationChannelLabel,
  type ActivityPerformancePayload,
  type RecentActivityRaw,
} from '../activity';

const PERFORMANCE: ActivityPerformancePayload = {
  timeZone: 'Europe/Paris',
  summary: {
    callsReceived: 29,
    linkedReservations: 13,
    confirmedReservations: 12,
    confirmedCovers: 31,
    conversionRate: 0.448,
  },
  messagesLeft: 2,
};

function rawActivity(): unknown {
  return {
    reservations: [
      {
        id: 'r1',
        createdAt: '2026-12-21T18:17:00.000Z',
        partySize: 8,
        channel: 'PHONE',
        source: 'voice',
        callId: 'c1',
        customerName: 'Nom Interdit',
        customerPhone: '+33600000000',
        customerEmail: 'interdit@example.fr',
      },
      {
        id: 'r2',
        createdAt: '2026-12-21T10:05:00.000Z',
        partySize: 2,
        channel: 'WEB',
        source: 'google',
        callId: null,
        customerName: 'Autre Nom Interdit',
      },
    ],
    calls: [
      {
        id: 'c1',
        createdAt: '2026-12-21T18:15:00.000Z',
        outcome: 'RESERVED',
        intent: 'RESERVATION',
        durationSec: 76,
        callerPhone: '+33600000000',
        transcript: 'Texte interdit',
      },
      {
        id: 'c2',
        createdAt: '2026-12-21T09:30:00.000Z',
        outcome: 'MESSAGE',
        intent: 'OTHER',
        durationSec: null,
        callerPhone: '+33600000001',
      },
    ],
  };
}

describe('activity — lecture des réponses API', () => {
  it('lit calls/performance?periode=today et son activité', () => {
    const parsed = parseActivityPerformance({
      period: { timeZone: 'Europe/Paris' },
      summary: {
        callsReceived: 29,
        linkedReservations: 13,
        confirmedReservations: 12,
        confirmedCovers: 31,
        conversionRate: 0.448,
      },
      activity: { messagesLeft: 2 },
    });
    expect(parsed).toEqual(PERFORMANCE);
  });

  it('retombe sur Europe/Paris sans fuseau et tolère une activité absente', () => {
    const parsed = parseActivityPerformance({
      summary: {
        callsReceived: 0,
        linkedReservations: 0,
        confirmedReservations: 0,
        confirmedCovers: 0,
        conversionRate: null,
      },
    });
    expect(parsed?.timeZone).toBe('Europe/Paris');
    expect(parsed?.messagesLeft).toBeNull();
  });

  it('renvoie null pour une réponse mal formée', () => {
    expect(parseActivityPerformance(null)).toBeNull();
    expect(parseActivityPerformance({})).toBeNull();
    expect(parseActivityPerformance({ summary: { callsReceived: '29' } })).toBeNull();
  });

  it('lit recent-activity en ne gardant aucun champ nominatif', () => {
    const parsed = parseRecentActivity(rawActivity());
    expect(parsed).not.toBeNull();
    expect(parsed!.reservations).toHaveLength(2);
    expect(parsed!.calls).toHaveLength(2);
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('Nom Interdit');
    expect(serialized).not.toContain('+33600000000');
    expect(serialized).not.toContain('interdit@example.fr');
    expect(serialized).not.toContain('Texte interdit');
    expect(Object.keys(parsed!.reservations[0]).sort()).toEqual([
      'callId',
      'channel',
      'createdAt',
      'id',
      'partySize',
      'source',
    ]);
    expect(Object.keys(parsed!.calls[0]).sort()).toEqual([
      'createdAt',
      'durationSec',
      'id',
      'outcome',
    ]);
  });

  it('ignore les entrées invalides et refuse une forme racine incorrecte', () => {
    const parsed = parseRecentActivity({
      reservations: [
        { id: 'r1', createdAt: 'pas-une-date', partySize: 2 },
        { id: 'r2', createdAt: '2026-12-21T10:00:00.000Z', partySize: 4 },
      ],
      calls: [
        { id: 'c1', createdAt: '2026-12-21T09:00:00.000Z', outcome: null, durationSec: null },
      ],
    });
    expect(parsed?.reservations).toHaveLength(1);
    expect(parsed?.reservations[0].id).toBe('r2');
    expect(parseRecentActivity(null)).toBeNull();
    expect(parseRecentActivity({ reservations: [] })).toBeNull();
  });
});

describe('activity — synthèse factuelle du jour', () => {
  it('formule des faits sans mérite attribué à Suppernote', () => {
    const facts = buildActivityFacts(PERFORMANCE);
    expect(facts.map((fact) => `${fact.value} ${fact.label}`)).toEqual([
      '29 appels reçus',
      '13 réservations rattachées à un appel',
      '2 messages laissés',
    ]);
    expect(facts[0].caption).toBe('depuis minuit');
    expect(facts[1].caption).toBe('sur les appels du jour');
    expect(facts[2].caption).toBe('enregistrés par l’assistant vocal');
    const copy = facts.map((fact) => `${fact.label} ${fact.caption}`).join(' ');
    expect(copy).not.toMatch(/grâce|obtenu|récupér|économis|revenu|chiffre d’affaires/i);
  });

  it('accorde le singulier', () => {
    const facts = buildActivityFacts({
      ...PERFORMANCE,
      summary: { ...PERFORMANCE.summary, callsReceived: 1, linkedReservations: 1 },
      messagesLeft: 1,
    });
    expect(facts.map((fact) => fact.label)).toEqual([
      'appel reçu',
      'réservation rattachée à un appel',
      'message laissé',
    ]);
  });

  it('n’affiche aucun fait quand aucun appel n’a été reçu', () => {
    const facts = buildActivityFacts({
      ...PERFORMANCE,
      summary: {
        callsReceived: 0,
        linkedReservations: 0,
        confirmedReservations: 0,
        confirmedCovers: 0,
        conversionRate: null,
      },
      messagesLeft: 0,
    });
    expect(facts).toEqual([]);
  });

  it('garde la ligne réservations à 0 quand des appels ont eu lieu sans réservation', () => {
    const facts = buildActivityFacts({
      ...PERFORMANCE,
      summary: { ...PERFORMANCE.summary, callsReceived: 4, linkedReservations: 0 },
      messagesLeft: 0,
    });
    expect(facts.map((fact) => fact.value)).toEqual([4, 0]);
    expect(facts.map((fact) => fact.key)).toEqual(['calls', 'linked']);
  });

  it('omet les messages quand aucun message n’a été laissé', () => {
    const facts = buildActivityFacts({ ...PERFORMANCE, messagesLeft: 0 });
    expect(facts.map((fact) => fact.key)).toEqual(['calls', 'linked']);
  });
});

describe('activity — journal', () => {
  it('trie les entrées par date décroissante et limite la liste', () => {
    const parsed = parseRecentActivity(rawActivity())!;
    const entries = buildJournalEntries(parsed, 3);
    expect(entries.map((entry) => entry.id)).toEqual([
      'reservation:r1',
      'call:c1',
      'reservation:r2',
    ]);
    expect(entries[0]).toMatchObject({
      kind: 'reservation',
      title: 'Réservation enregistrée',
      detail: '8 personnes · par téléphone, rattachée à un appel',
    });
    expect(entries[1]).toMatchObject({
      kind: 'call',
      title: 'Appel reçu',
      detail: 'Réservation enregistrée · 1 min 16 s',
    });
    expect(entries[2].detail).toBe('2 personnes · via Google');
    const all = buildJournalEntries(parsed);
    expect(all.map((entry) => entry.id)).toEqual([
      'reservation:r1',
      'call:c1',
      'reservation:r2',
      'call:c2',
    ]);
    expect(all[3].detail).toBe('Message laissé');
  });

  it('ne recopie aucune PII dans les entrées du journal', () => {
    const entries = buildJournalEntries(parseRecentActivity(rawActivity())!);
    const serialized = JSON.stringify(entries);
    expect(serialized).not.toContain('Nom Interdit');
    expect(serialized).not.toContain('+33600000000');
    expect(serialized).not.toContain('interdit@example.fr');
    expect(serialized).not.toContain('Texte interdit');
  });

  it('attribue chaque canal à partir des seuls champs disponibles', () => {
    const base = { source: null, callId: null };
    expect(reservationChannelLabel({ ...base, channel: 'PHONE', callId: 'c1' })).toBe(
      'par téléphone, rattachée à un appel',
    );
    expect(reservationChannelLabel({ ...base, channel: 'PHONE' })).toBe('par téléphone');
    expect(reservationChannelLabel({ ...base, channel: 'WEB', source: 'google' })).toBe(
      'via Google',
    );
    expect(reservationChannelLabel({ ...base, channel: 'WEB', source: 'chatgpt' })).toBe(
      'via un assistant IA',
    );
    expect(reservationChannelLabel({ ...base, channel: 'WEB', source: 'restaurant_website' })).toBe(
      'via le site ou un lien en ligne',
    );
    expect(reservationChannelLabel({ ...base, channel: 'MCP' })).toBe('via un assistant IA');
    expect(reservationChannelLabel({ ...base, channel: 'OPENAI_RESERVE' })).toBe(
      'via un assistant IA',
    );
    expect(reservationChannelLabel({ ...base, channel: 'API' })).toBe('via une intégration');
    expect(reservationChannelLabel({ ...base, channel: 'ADMIN' })).toBe('par l’équipe');
    expect(reservationChannelLabel({ ...base, channel: null })).toBe('canal non renseigné');
    expect(reservationChannelLabel({ ...base, channel: 'AUTRE' })).toBe('canal non renseigné');
  });

  it('nomme les issues d’appel sans inventer de résultat', () => {
    expect(callOutcomeLabel('RESERVED')).toBe('Réservation enregistrée');
    expect(callOutcomeLabel('MESSAGE')).toBe('Message laissé');
    expect(callOutcomeLabel('HANDOFF')).toBe('Transfert au restaurant');
    expect(callOutcomeLabel('NO_ACTION')).toBe('Sans suite');
    expect(callOutcomeLabel('ERROR')).toBe('Erreur de traitement');
    expect(callOutcomeLabel(null)).toBe('Résultat non renseigné');
    expect(callOutcomeLabel('INCONNU')).toBe('Résultat non renseigné');
  });

  it('gère une activité récente vide', () => {
    const empty: RecentActivityRaw = { reservations: [], calls: [] };
    expect(buildJournalEntries(empty)).toEqual([]);
  });

  it('horodate dans le fuseau du restaurant', () => {
    expect(formatActivityTime('2026-12-21T18:17:00.000Z', 'Europe/Paris')).toBe(
      'lun. 21 déc. · 19:17',
    );
    expect(formatActivityTime('pas-une-date', 'Europe/Paris')).toBe('Date indisponible');
  });
});
