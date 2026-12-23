import { describe, expect, it } from 'vitest';
import { arbitrate, decideService } from '../arbiter';
import { contactPressure } from '../pressure';
import { at, comps, house, probe, read, service } from './builders';

const paris = (iso: string) => new Date(iso);
const contacts = (n: number, when: Date | null, kind: 'ENVOYE' | 'PROGRAMME' | 'BROUILLON') =>
  Array.from({ length: n }, (_, i) => ({ customerId: `c${i}`, at: when, kind }));
const ids = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`);

describe('plafond glissant de 168 heures', () => {
  const sendAt = paris('2026-12-16T10:00:00+01:00');
  const free = (when: Date, kind: 'ENVOYE' | 'PROGRAMME' | 'BROUILLON' = 'ENVOYE') =>
    contactPressure({ eligibleIds: ['c0'], contacts: contacts(1, when, kind), sendAt }).free.length;

  it('libère à exactement 168 h, protège une milliseconde avant, des deux côtés', () => {
    const week = 168 * 3600_000;
    expect(free(new Date(sendAt.getTime() - week))).toBe(1);
    expect(free(new Date(sendAt.getTime() - week + 1))).toBe(0);
    expect(free(new Date(sendAt.getTime() + week), 'PROGRAMME')).toBe(1);
    expect(free(new Date(sendAt.getTime() + week - 1), 'PROGRAMME')).toBe(0);
  });

  it('ne repart pas à zéro le lundi', () => {
    const monday = paris('2026-12-14T09:00:00+01:00');
    const sunday = paris('2026-12-13T20:00:00+01:00');
    const result = contactPressure({
      eligibleIds: ['c0'],
      contacts: contacts(1, sunday, 'ENVOYE'),
      sendAt: monday,
    });
    expect(result.free).toEqual([]);
    expect(result.freeAgainAt?.toISOString()).toBe('2026-12-20T19:00:00.000Z');
  });

  it('compte des heures réelles aux changements d’heure', () => {
    // Recul d'octobre : même heure locale une semaine après = 169 h.
    const fall = contactPressure({
      eligibleIds: ['c0'],
      contacts: contacts(1, paris('2026-10-22T10:30:00+02:00'), 'ENVOYE'),
      sendAt: paris('2026-10-29T10:30:00+01:00'),
    });
    expect(fall.free).toEqual(['c0']);
    // Avance de mars : même heure locale une semaine après = 167 h.
    const spring = contactPressure({
      eligibleIds: ['c0'],
      contacts: contacts(1, paris('2026-03-26T10:30:00+01:00'), 'ENVOYE'),
      sendAt: paris('2026-04-02T10:30:00+02:00'),
    });
    expect(spring.free).toEqual([]);
  });

  it('ne compte pas un brouillon, garde une règle de maison plus stricte', () => {
    expect(free(sendAt, 'BROUILLON')).toBe(1);
    const strict = contactPressure({
      eligibleIds: ['c0'],
      contacts: contacts(1, new Date(sendAt.getTime() - 20 * 24 * 3600_000), 'ENVOYE'),
      sendAt,
      houseGapHours: 30 * 24,
    });
    expect(strict.free).toEqual([]);
  });

  it('ne qualifie pas de libre un contact à l’heure ou à l’identité incertaine', () => {
    const result = contactPressure({
      eligibleIds: ['c0', 'c1'],
      contacts: contacts(1, null, 'PROGRAMME'),
      sendAt,
      unreliableIds: ['c1'],
    });
    expect(result.free).toEqual([]);
    expect(result.uncertain).toBe(2);
  });

  it('protège 61 contacts sur 86', () => {
    const result = contactPressure({
      eligibleIds: ids(86),
      contacts: contacts(61, paris('2026-12-14T10:00:00+01:00'), 'PROGRAMME'),
      sendAt,
    });
    expect([result.free.length, result.protected]).toEqual([25, 61]);
  });
});

describe('rythme : mêmes échéances', () => {
  it('ne diagnostique rien avec moins de quatre comparables', () => {
    const d = decideService(house(), service({ comparables: comps([30, 32, 34]) }));
    expect([d.choice, d.category, d.reason]).toEqual([
      'SILENCE',
      'DONNEES_INSUFFISANTES',
      'MOINS_DE_QUATRE_COMPARABLES',
    ]);
  });

  it('reste descriptif de quatre à sept', () => {
    const d = decideService(house(), service({ comparables: comps([30, 32, 34, 36]) }));
    expect([d.choice, d.reason]).toEqual(['SILENCE', 'CONSTAT_DESCRIPTIF']);
  });

  it('ne sollicite jamais spontanément sur un passé reconstitué', () => {
    const d = decideService(
      house(),
      service({ comparables: comps([30, 32, 34, 36, 38, 40, 42, 44], null, 'RECONSTITUE') }),
    );
    expect([d.choice, d.reason]).toEqual(['SILENCE', 'PASSE_RECONSTITUE']);
  });

  it('sollicite à huit comparables quand le relevé est sous le minimum', () => {
    const d = decideService(house(), service({}));
    expect([d.choice, d.category, d.reason]).toEqual(['SOLLICITER', 'OCCASION', 'SOUS_LE_RYTHME']);
  });

  it('attend quand la fin estimée rejoint le minimum H−2, pas le minimum J−2', () => {
    // J−2 9, fourchette J−2 14–18, progression +12, fin estimée 21, minimum H−2 27.
    const h2 = [27, 27, 29, 29, 27, 28, 27, 29];
    const j2 = [15, 14, 17, 16, 15, 16, 14, 18];
    const d = decideService(
      house(),
      service({ target: read({ confirmed: 9, pending: 0 }), comparables: comps(j2, h2) }),
    );
    expect(d.choice).toBe('SOLLICITER');
    expect(d.hypothesis).toEqual({ estimateH2: 21, minH2: 27, pairs: 8 });
  });

  it('attend avec un prochain contrôle quand l’estimation H−2 suffit', () => {
    const d = decideService(
      house(),
      service({
        comparables: comps([30, 32, 34, 36, 38, 40, 42, 44], [31, 44, 46, 48, 50, 52, 54, 56]),
      }),
    );
    expect([d.choice, d.category, d.reason]).toEqual([
      'ATTENDRE',
      'ATTENTE',
      'PROGRESSION_HABITUELLE',
    ]);
    expect(d.nextCheck).toEqual(at('2026-12-16T16:00:00+01:00'));
  });

  it('n’utilise pas la progression avec moins de huit paires complètes', () => {
    const c = comps([30, 32, 34, 36, 38, 40, 42, 44], Array(8).fill(40));
    if (c.ok) c.value[0]!.h2 = null;
    const d = decideService(house(), service({ comparables: c }));
    expect(d.choice).toBe('SOLLICITER');
    expect(d.unknowns.join(' ')).toContain('7 paires');
  });

  it('signale qu’une seule semaine basse change le verdict', () => {
    const d = decideService(
      house(),
      service({
        target: read({ confirmed: 27, pending: 0 }),
        comparables: comps([24, 30, 32, 34, 36, 38, 40, 42]),
      }),
    );
    expect(d.reason).toBe('DANS_LE_RYTHME');
    expect(d.fragile).toContain('semaine la plus basse');
  });

  it('une erreur de lecture ne vaut jamais zéro', () => {
    for (const broken of [
      { target: { ok: false as const, error: 'timeout' } },
      { comparables: { ok: false as const, error: 'timeout' } },
      { booking: { ok: false as const, error: 'timeout' } },
      { audience: { ok: false as const, error: 'timeout' } },
    ]) {
      const d = decideService(house(), service(broken));
      expect([d.choice, d.category]).toEqual(['SILENCE', 'DONNEES_INSUFFISANTES']);
    }
  });
});

describe('réservation, demande, objectif, public', () => {
  const refused = probe({ state: 'REFUS_DELAI', minLeadTimeMinutes: 1440, habitual: true });

  it('pose une question quand un refus par délai a une intention inconnue', () => {
    const d = decideService(house(), service({ booking: refused, comparables: comps([]) }));
    expect([d.choice, d.reason]).toEqual(['VERIFIER_PARCOURS', 'DELAI_A_CONFIRMER']);
    expect(d.question).toContain('24 h');
  });

  it('ne signale pas une restriction voulue', () => {
    const d = decideService(house({ bookingIntent: 'VOULU' }), service({ booking: refused }));
    expect(d.choice).not.toBe('VERIFIER_PARCOURS');
  });

  it('ne compare plus à un rythme mesuré avant une restriction voulue qui le change', () => {
    const d = decideService(house({ bookingIntent: 'VOULU' }), service({ booking: refused }));
    expect([d.choice, d.category, d.reason]).toEqual([
      'SILENCE',
      'DONNEES_INSUFFISANTES',
      'RYTHME_A_REMESURER',
    ]);
  });

  it('un refus sans habitude observée ne prouve rien', () => {
    const d = decideService(
      house(),
      service({
        booking: probe({ state: 'REFUS_DELAI', minLeadTimeMinutes: 1440 }),
      }),
    );
    expect([d.choice, d.reason]).toEqual(['SILENCE', 'HABITUDE_EN_LIGNE_NON_OBSERVEE']);
  });

  it('service complet : aucune occasion', () => {
    const d = decideService(
      house(),
      service({
        booking: probe({ state: 'COMPLET' }),
      }),
    );
    expect([d.choice, d.category, d.reason]).toEqual([
      'SILENCE',
      'PAS_D_OCCASION',
      'SERVICE_COMPLET',
    ]);
  });

  it('respecte le refus du gérant, rouvert par une indisponibilité', () => {
    expect(decideService(house(), service({ declined: true })).category).toBe('REFUS_GERANT');
    expect(decideService(house(), service({ declined: true, booking: refused })).choice).toBe(
      'VERIFIER_PARCOURS',
    );
  });

  it('traite une demande dès le premier jour et interroge une offre non confirmée', () => {
    const base = { target: read(null), comparables: comps([]) };
    expect(
      decideService(house(), service({ ...base, request: { offerConfirmed: true } })).reason,
    ).toBe('DEMANDE_DU_GERANT');
    const d = decideService(house(), service({ ...base, request: { offerConfirmed: false } }));
    expect([d.choice, d.reason]).toEqual(['SOLLICITER', 'OFFRE_A_CONFIRMER']);
  });

  it('fait retirer une annonce approuvée dont l’offre n’existe plus', () => {
    const d = decideService(house(), service({ approvedOfferWithdrawn: true }));
    expect([d.choice, d.reason]).toEqual(['SOLLICITER', 'ANNONCE_A_RETIRER']);
  });

  it('suit un objectif actif et ignore un objectif expiré', () => {
    const until = at('2026-12-24T23:59:00+01:00');
    const objective = { label: 'x', fillSuspended: true, until };
    expect(decideService(house({ objective }), service({})).reason).toBe('OBJECTIF_AUTRE');
    const expired = { ...objective, until: at('2026-12-01T00:00:00+01:00') };
    expect(decideService(house({ objective: expired }), service({})).choice).toBe('SOLLICITER');
  });

  const audience = (v: Partial<Parameters<typeof read>[0] & object>) =>
    read({
      eligible: 86,
      free: 86,
      protected: 0,
      uncertain: 0,
      slotRegulars: null,
      freeAgainAt: null,
      freeSince: null,
      history: { attested: 20, bookedOnly: 0, none: 66, protectedAttested: 0 },
      ...v,
    });

  it('se tait quand personne ne doit être sollicité', () => {
    const d = decideService(house(), service({ audience: audience({ free: 0, protected: 86 }) }));
    expect([d.choice, d.category, d.reason]).toEqual([
      'SILENCE',
      'PAS_D_OCCASION',
      'PERSONNE_A_SOLLICITER',
    ]);
  });

  it('ne sollicite pas un reliquat sans habitué du créneau', () => {
    const d = decideService(
      house(),
      service({ audience: audience({ free: 25, protected: 61, slotRegulars: 0 }) }),
    );
    expect(d.reason).toBe('AUCUN_HABITUE_LIBRE');
  });

  it('ne qualifie pas de sûr un public au chevauchement inconnu', () => {
    const d = decideService(house(), service({ audience: audience({ free: 25, uncertain: 61 }) }));
    expect([d.choice, d.category, d.reason]).toEqual([
      'SILENCE',
      'DONNEES_INSUFFISANTES',
      'CHEVAUCHEMENT_INCERTAIN',
    ]);
  });

  it('refuse un contexte mêlant deux établissements', () => {
    const d = decideService(
      house(),
      service({ comparables: comps([30, 32, 34, 36, 38, 40, 42, 44], null, 'RELEVE', 'autre') }),
    );
    expect(d.reason).toBe('AUTRE_ETABLISSEMENT');
    expect(d.facts).toEqual([]);
  });
});

describe('plusieurs services', () => {
  it('retient une seule intervention et explique la meilleure écartée', () => {
    const result = arbitrate(house(), [
      service({}),
      service({
        key: '2026-12-18:soir',
        booking: probe({ state: 'REFUS_DELAI', minLeadTimeMinutes: 1440, habitual: true }),
      }),
    ]);
    expect(result.priority.choice).toBe('VERIFIER_PARCOURS');
    expect(result.discarded?.serviceKey).toBe('2026-12-17:soir');
    expect(result.discarded?.why).toContain('une seule');
  });
});
