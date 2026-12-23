import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb, fakeRedis, type Tables } from './fake-db';

import { probeBooking, readAudience, readSnapshots } from '../readers';

const state = vi.hoisted(() => ({ db: null as any, redis: null as any }));
vi.mock('../../../shared/db/client', () => ({
  db: new Proxy({}, { get: (_t, model) => state.db[model as string] }),
}));
vi.mock('../../../shared/redis/client', () => ({
  redisCache: new Proxy({}, { get: (_t, method) => state.redis[method as string] }),
}));

const d = (iso: string) => new Date(iso);
const window = { start: d('2026-12-17T16:00:00+01:00'), end: d('2026-12-18T00:00:00+01:00') };
const customerAt = d('2026-12-17T10:30:00+01:00');
const knownAt = d('2026-12-15T16:00:00+01:00');

function world(over: Tables = {}, lead = 30): Tables {
  return {
    restaurant: [
      {
        id: 'r1',
        timezone: 'Europe/Paris',
        slug: 'maison',
        publishedAt: new Date('2026-01-01'),
        agenticOptIn: true,
        siteStatus: 'PUBLISHED',
        openingHours: { thu: { open: '19:00', close: '23:00', lastBooking: '20:00' } },
        closures: [],
        exposureSettings: { connectPublished: true, maxPartySize: 7, capacitySpecials: {} },
      },
    ],
    restaurantExposureSettings: [{ restaurantId: 'r1', minLeadTimeMinutes: lead }],
    table: [
      {
        id: 't1',
        capacity: 2,
        minCapacity: 1,
        isActive: true,
        floorPlan: { restaurantId: 'r1', isActive: true },
      },
    ],
    ...over,
  };
}
const probe = () =>
  probeBooking({
    restaurantId: 'r1',
    date: '2026-12-17',
    window,
    partySize: 2,
    customerAt,
    knownAt,
  });

beforeEach(() => {
  state.db = fakeDb(world());
  state.redis = fakeRedis();
});

describe('parcours de réservation d’un client', () => {
  it('réservable, sans lire ni écrire le cache', async () => {
    const result = await probe();
    expect(result.ok && result.value.state).toBe('RESERVABLE');
    expect(state.redis.writes).toEqual([]);
  });

  it('distingue le refus par délai, avec l’habitude observée', async () => {
    const late = ['11-19', '11-26', '12-03', '12-10'].map((day, i) => ({
      id: `h${i}`,
      restaurantId: 'r1',
      isTest: false,
      state: 'HONORED',
      partySize: 2,
      channel: 'WEB',
      reservedAt: d(`2026-${day}T19:30:00+01:00`),
      createdAt: d(`2026-${day}T10:00:00+01:00`),
    }));
    state.db = fakeDb(world({ reservation: late }, 1440));
    const result = await probe();
    expect(result.ok && result.value).toMatchObject({ state: 'REFUS_DELAI', habitual: true });
    state.db = fakeDb(world({}, 1440));
    const without = await probe();
    expect(without.ok && without.value).toMatchObject({ state: 'REFUS_DELAI', habitual: false });
  });

  const DAYS = ['11-19', '11-26', '12-03', '12-10'];
  const lateRows = (extra: Record<string, unknown>, prefix = 'p') =>
    DAYS.map((day, i) => ({
      id: `${prefix}${i}`,
      restaurantId: 'r1',
      isTest: false,
      state: 'CONFIRMED',
      partySize: 2,
      reservedAt: d(`2026-${day}T19:30:00+01:00`),
      createdAt: d(`2026-${day}T10:00:00+01:00`),
      ...extra,
    }));
  const lateOf = async (reservation: Record<string, unknown>[]) => {
    state.db = fakeDb(world({ reservation }, 1440));
    const result = await probe();
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
  const four = { services: 4, reservations: 4 };
  const zero = { services: 0, reservations: 0 };

  it.each([
    ['sans canal renseigné', {}, { web: zero, other: zero, unknown: four }],
    [
      'PHONE par défaut, sans appel',
      { channel: 'PHONE' },
      { web: zero, other: zero, unknown: four },
    ],
    [
      'téléphone avec appel',
      { channel: 'PHONE', callId: 'c' },
      { web: zero, other: four, unknown: zero },
    ],
    ['assistant', { channel: 'MCP' }, { web: zero, other: four, unknown: zero }],
    ['saisie par l’équipe', { channel: 'ADMIN' }, { web: zero, other: four, unknown: zero }],
    [
      'liste d’attente',
      { channel: 'WEB', source: 'waiting_list' },
      { web: zero, other: four, unknown: zero },
    ],
    ['lien web', { channel: 'WEB' }, { web: four, other: zero, unknown: zero }],
  ])('range les réservations tardives : %s', async (_name, extra, expected) => {
    const value = await lateOf(lateRows(extra));
    expect(value.late).toMatchObject(expected);
    expect(value.habitual).toBe(expected.web === four);
  });

  it('compte services et réservations à part, avec les chevauchements', async () => {
    const value = await lateOf([
      ...lateRows({ channel: 'WEB' }, 'w'),
      ...lateRows({ channel: 'WEB' }, 'x').slice(0, 1),
      ...lateRows({}, 'u').slice(0, 2),
    ]);
    expect(value.late).toMatchObject({
      services: 4,
      web: { services: 4, reservations: 5 },
      unknown: { services: 2, reservations: 2 },
      overlap: 2,
      webOrUnknown: 4,
    });
  });

  it('n’apprend rien d’une réservation postérieure à la décision', async () => {
    // Saisie après le mardi 15, même si elle porte sur un jeudi passé.
    const value = await lateOf(
      lateRows({ channel: 'WEB' }).map((r) => ({
        ...r,
        createdAt: d('2026-12-16T09:00:00+01:00'),
      })),
    );
    expect(value.late.services).toBe(0);
  });

  it('précise date, taille, créneaux et dernière heure de réservation en ligne', async () => {
    const result = await probe();
    expect(result.ok && result.value).toMatchObject({
      date: '2026-12-17',
      partySize: 2,
      at: customerAt,
      closesAt: d('2026-12-17T19:30:00+01:00'),
    });
  });

  it('une page non publiée n’a pas de lien utilisable', async () => {
    for (const change of [{ publishedAt: null }, { siteStatus: 'SUSPENDED' }]) {
      const tables = world();
      Object.assign(tables.restaurant![0]!, change);
      state.db = fakeDb(tables);
      const result = await probe();
      expect(result.ok && result.value.state).toBe('RESTRICTION');
    }
  });

  it('complet à cause d’une réservation temporaire : non vérifiable à une autre heure', async () => {
    state.db = fakeDb(
      world({
        agenticHold: [
          {
            id: 'x',
            restaurantId: 'r1',
            type: 'HOLD',
            status: 'ACTIVE',
            partySize: 2,
            tableId: 't1',
            slotStart: d('2026-12-17T19:00:00+01:00'),
            slotEnd: d('2026-12-17T23:00:00+01:00'),
            expiresAt: new Date(Date.now() + 600_000),
          },
        ],
      }),
    );
    const result = await probe();
    expect(result.ok && result.value.state).toBe('INCERTAIN');
  });

  it('distingue complet, fermé, restriction et échec technique', async () => {
    const full = {
      id: 'a',
      restaurantId: 'r1',
      isTest: false,
      state: 'CONFIRMED',
      partySize: 2,
      tableId: 't1',
      startsAt: null,
      endsAt: null,
      reservedAt: d('2026-12-17T19:30:00+01:00'),
      createdAt: d('2026-12-10T10:00:00+01:00'),
    };
    const stateOf = async (tables: Tables) => {
      state.db = fakeDb(tables);
      const result = await probe();
      return result.ok ? result.value.state : 'ECHEC';
    };
    expect(await stateOf(world({ reservation: [full] }))).toBe('COMPLET');
    const closed = world();
    closed.restaurant![0]!.closures = [{ startDate: '2026-12-17', endDate: '2026-12-17' }];
    expect(await stateOf(closed)).toBe('FERME');
    const hidden = world();
    hidden.restaurant![0]!.exposureSettings.connectPublished = false;
    expect(await stateOf(hidden)).toBe('RESTRICTION');
    expect(await stateOf({})).toBe('ECHEC');
  });
});

describe('public libre', () => {
  const customer = (id: string, email: string, restaurantId = 'r1') => ({
    id,
    restaurantId,
    name: id,
    isVip: false,
    phone: `+3360000${id}`,
    emailNormalized: email,
    archivedAt: null,
    mergedIntoId: null,
    updatedAt: d('2026-12-01T00:00:00Z'),
  });
  const optIn = (customerId: string, channel: string) => ({
    restaurantId: 'r1',
    customerId,
    channel,
    status: 'OPTED_IN',
    source: 'TEST',
  });
  const campaign = (
    status: string,
    customerId: string,
    sentAt: Date | null,
    scheduledAt: Date | null = null,
    restaurantId = 'r1',
  ) => ({
    restaurantId,
    status,
    scheduledAt,
    automationDispatches: [],
    legacyReactivation: null,
    audienceMembers: [
      { customerId, inclusionReason: 'CHANNEL_OPT_IN', message: { status: 'SENT', sentAt } },
    ],
  });
  const sendAt = d('2026-12-16T10:00:00+01:00');
  const audience = async (tables: Tables) => {
    state.db = fakeDb(tables);
    const result = await readAudience({
      restaurantId: 'r1',
      sendAt,
      knownAt,
      slot: { date: '2026-12-17', service: 'soir' },
    });
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
  const base = {
    customer: ['01', '02', '03'].map((id) => customer(id, `${id}@x.test`)),
    marketingPermission: ['01', '02', '03'].map((id) => optIn(id, 'EMAIL')),
  };

  /** Une visite close par l'équipe, avec la date à laquelle la présence a été saisie. */
  const visit = (id: string, iso: string, recordedAt = iso) => ({
    reservation: {
      id,
      restaurantId: 'r1',
      isTest: false,
      state: 'HONORED',
      customerId: '02',
      reservedAt: d(iso),
      createdAt: d(iso),
    },
    log: { reservationId: id, toState: 'HONORED', createdAt: d(recordedAt) },
  });
  const tables = (visits: ReturnType<typeof visit>[]) => ({
    reservation: visits.map((v) => v.reservation),
    reservationAuditLog: visits.map((v) => v.log),
  });
  const thursdays = [
    visit('v1', '2026-11-26T19:30:00+01:00'),
    visit('v2', '2026-12-03T19:30:00+01:00'),
  ];

  it('compte les habitués du créneau parmi les libres', async () => {
    const value = await audience({
      ...base,
      ...tables(thursdays),
      marketingCampaign: [campaign('SENT', '01', d('2026-12-14T12:00:00+01:00'))],
    });
    expect(value.slotRegulars).toBe(1);
    expect(value.history).toEqual({ attested: 1, bookedOnly: 0, none: 2, protectedAttested: 0 });
  });

  it('une réservation confirmée n’est pas une visite', async () => {
    const booked = thursdays.map((v) => ({ ...v.reservation, state: 'CONFIRMED' }));
    const value = await audience({ ...base, reservation: booked });
    expect(value.slotRegulars).toBeNull();
    expect(value.history).toMatchObject({ attested: 0, bookedOnly: 1 });
  });

  it('une table confirmée pour mercredi n’est pas une visite à la décision du mardi', async () => {
    const wednesday = { ...thursdays[0]!.reservation, state: 'CONFIRMED' };
    wednesday.reservedAt = d('2026-12-16T09:00:00+01:00');
    wednesday.createdAt = d('2026-12-14T09:00:00+01:00');
    const value = await audience({ ...base, reservation: [wednesday] });
    expect(value.history).toMatchObject({ attested: 0, bookedOnly: 0 });
  });

  it('ignore une présence saisie après la décision, ou sans date', async () => {
    const later = await audience({
      ...base,
      ...tables([
        visit('v1', '2026-11-26T19:30:00+01:00', '2026-12-16T09:00:00+01:00'),
        visit('v2', '2026-12-03T19:30:00+01:00', '2026-12-16T09:00:00+01:00'),
      ]),
    });
    expect([later.slotRegulars, later.history.attested]).toEqual([null, 0]);
    const undated = await audience({ ...base, reservation: tables(thursdays).reservation });
    expect([undated.slotRegulars, undated.history.bookedOnly]).toEqual([null, 1]);
  });

  it('seuls les protégés ont un historique : affinité des libres inconnue', async () => {
    const value = await audience({
      ...base,
      ...tables(thursdays),
      marketingCampaign: [campaign('SENT', '02', d('2026-12-14T12:00:00+01:00'))],
    });
    expect(value.slotRegulars).toBeNull();
    expect(value.history.protectedAttested).toBe(1);
  });

  it('reconnaît le jour et le service à l’heure du restaurant, pas de Paris', async () => {
    // 19 h 30 à Fort-de-France un jeudi = vendredi 00 h 30 à Paris.
    const value = await audience({
      ...base,
      restaurant: [{ id: 'r1', timezone: 'America/Martinique' }],
      ...tables([
        visit('v1', '2026-11-26T19:30:00-04:00'),
        visit('v2', '2026-12-03T19:30:00-04:00'),
      ]),
    });
    expect([value.protected, value.slotRegulars]).toEqual([0, 1]);
  });

  it('au changement d’heure, garde le jeudi du restaurant', async () => {
    const value = await audience({
      ...base,
      ...tables([
        visit('v1', '2026-10-22T23:30:00+02:00'),
        visit('v2', '2026-10-29T23:30:00+01:00'),
      ]),
    });
    expect(value.slotRegulars).toBe(1);
  });

  it('sans aucune visite rattachée à un contact, l’affinité est inconnue, pas nulle', async () => {
    expect((await audience(base)).slotRegulars).toBeNull();
  });

  it('protège un contact joint par un autre canal, ignore brouillons et autres maisons', async () => {
    const value = await audience({
      ...base,
      marketingCampaign: [
        campaign('SENT', '01', d('2026-12-14T12:00:00+01:00')),
        campaign('DRAFT', '02', null),
        campaign('SCHEDULED', '03', null, d('2026-12-17T10:00:00+01:00'), 'r2'),
      ],
    });
    expect(value).toMatchObject({ eligible: 3, free: 2, protected: 1, uncertain: 0 });
  });

  it('ne déclare pas libres les envois sans heure ni les identités en double', async () => {
    const paused = campaign('PAUSED', '01', null);
    paused.audienceMembers[0]!.message.status = 'PENDING';
    const value = await audience({
      customer: [
        customer('01', 'a@x.test'),
        customer('02', 'b@x.test'),
        customer('03', 'b@x.test'),
      ],
      marketingPermission: base.marketingPermission,
      marketingCampaign: [paused],
    });
    expect(value).toMatchObject({ free: 0, uncertain: 3 });
  });
});

describe('relevés du carnet', () => {
  it('apparie J−2 et H−2 du même service, sans mêler les empreintes', async () => {
    const snap = (date: string, deadline: string, covers: number, fingerprint = 'f') => ({
      restaurantId: 'r1',
      operatingDate: date,
      serviceId: `svc:${date}:0`,
      deadline,
      comparisonFingerprint: fingerprint,
      confirmedCovers: covers,
      pendingCovers: 0,
    });
    state.db = fakeDb({
      serviceBookSnapshot: [
        snap('2026-12-10', 'H_MINUS_2', 35),
        snap('2026-12-17', 'J_MINUS_2', 19),
        snap('2026-12-10', 'J_MINUS_2', 24),
        snap('2026-12-03', 'J_MINUS_2', 40),
        snap('2026-11-26', 'J_MINUS_2', 90, 'autre'),
      ],
    });
    const result = await readSnapshots({ restaurantId: 'r1', serviceId: 'svc:2026-12-17:0' });
    expect(result.target).toMatchObject({ ok: true, value: { confirmed: 19, pending: 0 } });
    expect(result.comparables.ok && result.comparables.value).toEqual([
      { date: '2026-12-03', confirmed: 40, h2: null, origin: 'RELEVE' },
      { date: '2026-12-10', confirmed: 24, h2: 35, origin: 'RELEVE' },
    ]);
  });
});
