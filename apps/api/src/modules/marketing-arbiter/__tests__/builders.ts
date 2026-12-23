import type { BookingProbe, Comparable, HouseInput, Origin, Read, ServiceInput } from '../types';

export const at = (iso: string) => new Date(iso);
export const read = <T>(value: T, restaurantId = 'r1'): Read<T> => ({
  ok: true,
  restaurantId,
  value,
});

export function comps(
  j2: number[],
  h2: number[] | null = null,
  origin: Origin = 'RELEVE',
  restaurantId = 'r1',
): Read<Comparable[]> {
  return read(
    j2.map((confirmed, i) => ({ date: `s${i}`, confirmed, h2: h2?.[i] ?? null, origin })),
    restaurantId,
  );
}

export function house(over: Partial<HouseInput> = {}): HouseInput {
  return {
    restaurantId: 'r1',
    now: at('2026-12-15T16:00:00+01:00'),
    bookingIntent: 'INCONNU',
    ...over,
  };
}

export function probe(over: Partial<BookingProbe> = {}): Read<BookingProbe> {
  return read({
    state: 'RESERVABLE',
    minLeadTimeMinutes: 30,
    habitual: false,
    at: at('2026-12-17T10:30:00+01:00'),
    date: '2026-12-17',
    partySize: 2,
    slots: '12:00 à 13:00',
    closesAt: at('2026-12-17T12:30:00+01:00'),
    late: {
      services: 8,
      web: { services: 0, reservations: 0 },
      other: { services: 0, reservations: 0 },
      unknown: { services: 0, reservations: 0 },
      overlap: 0,
      webOrUnknown: 0,
    },
    ...over,
  });
}

export function service(over: Partial<ServiceInput> = {}): ServiceInput {
  return {
    key: '2026-12-17:soir',
    nextCheckpoint: at('2026-12-16T16:00:00+01:00'),
    booking: probe(),
    reception: probe(),
    send: { at: at('2026-12-16T10:00:00+01:00'), basis: 'DECLAREE' },
    target: read({ confirmed: 19, pending: 0 }),
    comparables: comps([30, 32, 34, 36, 38, 40, 42, 44]),
    audience: read({
      eligible: 86,
      free: 86,
      protected: 0,
      uncertain: 0,
      slotRegulars: 5,
      freeAgainAt: null,
      freeSince: null,
      history: { attested: 20, bookedOnly: 0, none: 66, protectedAttested: 0 },
    }),
    offerConfirmed: true,
    ...over,
  };
}
