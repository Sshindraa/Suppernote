import { describe, expect, it } from 'vitest';
import { decideService } from '../arbiter';
import { at, comps, house, probe, read, service } from './builders';

/** La Cantine : envoi jeudi 10 h 30 avec un lien, délai en ligne de 24 h, des places libres. */
const blocked = (habitual = false) =>
  probe({
    state: 'REFUS_DELAI',
    minLeadTimeMinutes: 1440,
    habitual,
    closesAt: at('2026-12-16T13:00:00+01:00'),
  });
const cantine = (over = {}) =>
  service({
    key: '2026-12-17:midi',
    booking: blocked(),
    reception: blocked(),
    send: { at: at('2026-12-17T10:30:00+01:00'), basis: 'DECLAREE' },
    request: { offerConfirmed: true },
    ...over,
  });
const noHistory = { target: read(null), comparables: comps([]) };

describe('un lien bloqué n’est jamais recommandé', () => {
  it('demande du gérant et délai voulu : information sans lien, réglage respecté', () => {
    for (const habitual of [true, false]) {
      const d = decideService(
        house({ bookingIntent: 'VOULU' }),
        cantine({ booking: blocked(habitual), reception: blocked(habitual) }),
      );
      expect([d.choice, d.reason, d.link]).toEqual([
        'SOLLICITER',
        'INFORMATION_SANS_LIEN',
        'BLOQUE',
      ]);
      expect(d.question).toBeUndefined();
    }
  });

  it('demande du gérant et intention inconnue, sans historique : une question', () => {
    const d = decideService(house(), cantine(noHistory));
    expect([d.choice, d.reason, d.link]).toEqual([
      'VERIFIER_PARCOURS',
      'DELAI_BLOQUE_LE_LIEN',
      'BLOQUE',
    ]);
    expect(d.question).toContain('24 h');
  });

  it('sans demande ni habitude en ligne : silence, et aucune invitation ensuite', () => {
    const d = decideService(house(), cantine({ request: undefined }));
    expect([d.choice, d.category, d.reason]).toEqual([
      'SILENCE',
      'PAS_D_OCCASION',
      'HABITUDE_EN_LIGNE_NON_OBSERVEE',
    ]);
  });

  it('lien refusé à la réception seulement : jamais d’invitation avec lien', () => {
    const d = decideService(house(), cantine({ booking: probe(), request: undefined }));
    expect(d.choice).not.toBe('SOLLICITER');
    expect(d.link).toBe('BLOQUE');
  });

  it('mercredi matin le lien fonctionne, avec sa limite dite', () => {
    const d = decideService(
      house(),
      cantine({
        reception: probe({ closesAt: at('2026-12-16T13:00:00+01:00') }),
        send: { at: at('2026-12-16T10:30:00+01:00'), basis: 'DECLAREE' },
      }),
    );
    expect([d.choice, d.reason, d.link]).toEqual(['SOLLICITER', 'DEMANDE_DU_GERANT', 'UTILISABLE']);
    expect(d.unknowns.join(' ')).toContain('16/12 13:00');
  });

  it('lien illisible ou réservations temporaires : invérifiable, jamais utilisable', () => {
    for (const reception of [
      { ok: false as const, error: 'timeout' },
      probe({ state: 'INCERTAIN' }),
    ]) {
      const asked = decideService(house(), cantine({ booking: probe(), reception }));
      expect([asked.choice, asked.reason, asked.link]).toEqual([
        'VERIFIER_PARCOURS',
        'LIEN_INVERIFIABLE',
        'INVERIFIABLE',
      ]);
      const alone = decideService(
        house(),
        cantine({ booking: probe(), reception, request: undefined }),
      );
      expect([alone.choice, alone.category]).toEqual(['SILENCE', 'DONNEES_INSUFFISANTES']);
    }
  });
});

describe('heure d’envoi', () => {
  const audience = (freeSince: string | null) =>
    read({
      eligible: 86,
      free: 86,
      protected: 0,
      uncertain: 0,
      slotRegulars: 3,
      freeAgainAt: null,
      freeSince: freeSince ? at(freeSince) : null,
      history: { attested: 20, bookedOnly: 0, none: 66, protectedAttested: 0 },
    });
  it('signale une décision qui dépend d’une heure supposée', () => {
    const d = decideService(
      house(),
      service({
        send: { at: at('2026-12-16T10:00:00+01:00'), basis: 'ESTIMEE' },
        audience: audience('2026-12-16T10:00:00+01:00'),
      }),
    );
    expect(d.condition).toContain('16/12 10:00');
  });
  it('pas de note si toute heure encore possible donne le même public', () => {
    const d = decideService(
      house(),
      service({
        send: { at: at('2026-12-16T10:00:00+01:00'), basis: 'ESTIMEE' },
        audience: audience('2026-11-04T10:00:00+01:00'),
      }),
    );
    expect(d.condition).toBeUndefined();
  });
  it('signale qu’un lien refusé l’est à cause de l’heure supposée', () => {
    const d = decideService(
      house(),
      cantine({ send: { at: at('2026-12-17T10:30:00+01:00'), basis: 'ESTIMEE' } }),
    );
    expect(d.condition).toContain('16/12 13:00');
  });
  it('sans heure, aucune invitation spontanée', () => {
    const d = decideService(
      house(),
      service({
        send: { at: null, basis: 'ABSENTE' },
        reception: { ok: false, error: 'HEURE_ABSENTE' },
      }),
    );
    expect([d.choice, d.reason]).toEqual(['SILENCE', 'HEURE_D_ENVOI_ABSENTE']);
  });
  it('n’attend pas une libération du public après la fermeture de la réservation', () => {
    const d = decideService(
      house(),
      service({
        request: { offerConfirmed: true },
        audience: read({
          eligible: 86,
          free: 0,
          protected: 86,
          uncertain: 0,
          slotRegulars: 0,
          freeAgainAt: at('2026-12-19T10:00:00+01:00'),
          freeSince: null,
          history: { attested: 20, bookedOnly: 0, none: 66, protectedAttested: 0 },
        }),
      }),
    );
    expect([d.choice, d.reason, d.nextCheck]).toEqual([
      'SILENCE',
      'TROP_TARD_POUR_CE_SERVICE',
      null,
    ]);
  });
});

describe('public autorisé et public pertinent', () => {
  const audience = (slotRegulars: number | null, protectedCount = 61) =>
    read({
      eligible: 86,
      free: 86 - protectedCount,
      protected: protectedCount,
      uncertain: 0,
      slotRegulars,
      freeAgainAt: null,
      freeSince: null,
      history: { attested: 20, bookedOnly: 0, none: 66, protectedAttested: 0 },
    });
  it.each([61, 0])('affinité inconnue ou nulle (%i protégés) : pas d’invitation', (n) => {
    expect(decideService(house(), service({ audience: audience(null, n) })).reason).toBe(
      'AFFINITE_INCONNUE',
    );
    expect(decideService(house(), service({ audience: audience(0, n) })).reason).toBe(
      'AUCUN_HABITUE_LIBRE',
    );
  });
  it.each([1, 7])('%i habitué(s) : eux seuls, et en observation', (n) => {
    const d = decideService(house(), service({ audience: audience(n) }));
    expect([d.choice, d.publicCible, d.observation]).toEqual(['SOLLICITER', n, true]);
  });
});

describe('objectif et suspension', () => {
  const until = at('2026-12-24T23:59:00+01:00');
  it('un objectif prioritaire ne suspend pas le remplissage', () => {
    const d = decideService(
      house({ objective: { label: 'bons cadeaux', fillSuspended: false, until } }),
      service({}),
    );
    expect(d.reason).not.toBe('OBJECTIF_AUTRE');
    expect(d.facts.map((f) => f.value).join(' ')).toContain('bons cadeaux');
  });
  it('une suspension explicite tait, puis expire', () => {
    const objective = { label: 'bons cadeaux', fillSuspended: true, until };
    expect(decideService(house({ objective }), service({})).reason).toBe('OBJECTIF_AUTRE');
    const later = house({ objective, now: at('2026-12-29T16:00:00+01:00') });
    expect(decideService(later, service({})).reason).not.toBe('OBJECTIF_AUTRE');
  });
});
