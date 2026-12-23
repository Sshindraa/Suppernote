import { describe, expect, it } from 'vitest';
import { decideService } from '../arbiter';
import type { Audience, BookingProbe } from '../types';
import { at, house, probe, read, service } from './builders';

/** Huit services avec une réservation tardive, rangés par ce que l'on sait de leur canal. */
const late = (web: number, other: number, unknown: number): BookingProbe['late'] => ({
  services: 8,
  web: { services: web, reservations: web * 3 },
  other: { services: other, reservations: other * 3 },
  unknown: { services: unknown, reservations: unknown * 3 },
  overlap: 0,
  webOrUnknown: Math.min(8, web + unknown),
});
const refused = (value: BookingProbe['late'], habitual = false) =>
  probe({ state: 'REFUS_DELAI', minLeadTimeMinutes: 1440, habitual, late: value });
const cantine = (value: BookingProbe['late'], habitual = false) =>
  service({
    booking: refused(value, habitual),
    reception: refused(value, habitual),
    send: { at: at('2026-12-17T10:30:00+01:00'), basis: 'DECLAREE' },
  });

describe('canal inconnu', () => {
  it('garde le silence et dit que le canal manque', () => {
    const d = decideService(house(), cantine(late(0, 0, 8)));
    expect([d.choice, d.category, d.reason]).toEqual([
      'SILENCE',
      'DONNEES_INSUFFISANTES',
      'CANAL_INDETERMINE',
    ]);
    expect(d.unknowns.join(' ')).toContain('8 services sur 8');
    expect(d.facts.map((f) => f.value).join(' ')).not.toContain('autres canaux 8');
  });

  it('signale aussi le manque quand le gérant demande une invitation', () => {
    const d = decideService(house(), {
      ...cantine(late(0, 0, 8)),
      request: { offerConfirmed: true },
    });
    expect(d.reason).toBe('DELAI_BLOQUE_LE_LIEN');
    expect(d.unknowns.join(' ')).toContain('sans canal établi');
  });

  it('avec des canaux tous identifiés hors web : rien à signaler, sans donnée manquante', () => {
    const d = decideService(house(), cantine(late(0, 8, 0)));
    expect([d.choice, d.category, d.reason]).toEqual([
      'SILENCE',
      'PAS_D_OCCASION',
      'HABITUDE_EN_LIGNE_NON_OBSERVEE',
    ]);
    // Une absence observée sous un délai peut venir du délai lui-même.
    expect(d.unknowns.join(' ')).toContain('depuis quand');
  });

  it('avec trop peu de services observés : manque de recul', () => {
    const d = decideService(house(), cantine({ ...late(0, 2, 0), services: 2 }));
    expect([d.category, d.reason]).toEqual(['DONNEES_INSUFFISANTES', 'HABITUDE_EN_LIGNE_INCONNUE']);
  });
});

describe('réservation et visite', () => {
  const audience = (over: Partial<Audience>) =>
    read({
      eligible: 86,
      free: 25,
      protected: 61,
      uncertain: 0,
      slotRegulars: null,
      freeAgainAt: at('2026-12-16T10:00:00+01:00'),
      freeSince: null,
      history: { attested: 0, bookedOnly: 0, none: 86, protectedAttested: 0 },
      ...over,
    });

  it('des réservations sans présence établie ne disent pas qui est habitué', () => {
    const d = decideService(
      house(),
      service({
        audience: audience({
          free: 86,
          protected: 0,
          history: { attested: 0, bookedOnly: 7, none: 79, protectedAttested: 0 },
        }),
      }),
    );
    expect(d.reason).toBe('AFFINITE_INCONNUE');
    expect(d.unknowns.join(' ')).toContain('aucune présence');
  });

  const onlyProtected = { attested: 7, bookedOnly: 0, none: 79, protectedAttested: 7 };

  it('seuls les protégés ont un historique et se libèrent à temps : attendre', () => {
    const d = decideService(house(), service({ audience: audience({ history: onlyProtected }) }));
    expect([d.choice, d.reason]).toEqual(['ATTENDRE', 'PUBLIC_DEJA_SOLLICITE']);
    expect(d.nextCheck).toEqual(at('2026-12-16T10:00:00+01:00'));
  });

  it('seuls les protégés ont un historique et se libèrent trop tard : silence', () => {
    const d = decideService(
      house(),
      service({
        audience: audience({
          history: onlyProtected,
          freeAgainAt: at('2026-12-31T17:00:00+01:00'),
        }),
      }),
    );
    expect([d.choice, d.reason]).toEqual(['SILENCE', 'AFFINITE_INCONNUE']);
  });
});
