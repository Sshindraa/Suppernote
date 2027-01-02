import { describe, expect, it } from 'vitest';
import { selectRecipients, type Occasion, type Profile } from '../recipient-selection';

const now = new Date('2030-03-11T09:00:00Z'); // lundi 11 mars 2030, 10 h à Paris
const DAY = 86_400_000;
const daysAgo = (n: number, hour = 19) => {
  const at = new Date(now.getTime() - n * DAY);
  at.setUTCHours(hour, 0, 0, 0);
  return at;
};
let next = 0;
const client = (over: Partial<Profile> = {}): Profile => ({
  id: `c${String(next++).padStart(4, '0')}`,
  name: 'Client fictif',
  visitDates: [],
  event: null,
  invitedBookingAt: null,
  consentedAt: daysAgo(400),
  ...over,
  ...(over.visitDates && {
    visitDates: [...over.visitDates].sort((a, b) => a.getTime() - b.getTime()),
  }),
});
/** Assez de clients connus pour que le tri sur les habitudes s'applique. */
const crowd = () => Array.from({ length: 25 }, () => client({ visitDates: [daysAgo(30, 12)] }));
const jeudiSoir: Occasion = {
  goal: 'service',
  now,
  target: { date: '2030-03-14', service: 'soir' },
};
const pickOf = (profile: Profile, occasion: Occasion, others = crowd()) =>
  selectRecipients([profile, ...others], occasion).picks.find((pick) => pick.id === profile.id)!;

describe('sélection des destinataires', () => {
  describe('remplir un service', () => {
    it('une seule visite le jeudi soir ne fait pas un habitué du jeudi', () => {
      const once = client({ visitDates: [daysAgo(4)] }); // jeudi 7 mars, 20 h
      expect(pickOf(once, jeudiSoir)).toMatchObject({ group: 'AUTRE_MOMENT', recommended: false });
      const twice = client({ visitDates: [daysAgo(4), daysAgo(11)] });
      expect(pickOf(twice, jeudiSoir)).toMatchObject({
        group: 'CRENEAU',
        recommended: true,
        fact: '2 réservations le jeudi soir en un an, la dernière il y a 3 jours',
      });
    });

    it('distingue les habitués du dîner de ceux du déjeuner', () => {
      const dinner = client({ visitDates: [daysAgo(6), daysAgo(20)] });
      const lunch = client({ visitDates: [daysAgo(6, 12), daysAgo(20, 12), daysAgo(41, 12)] });
      expect(pickOf(dinner, jeudiSoir).group).toBe('MEME_REPAS');
      expect(pickOf(lunch, jeudiSoir)).toMatchObject({
        group: 'AUTRE_MOMENT',
        recommended: false,
      });
    });

    it('ne propose pas plus d’invitations que le plafond, habitués d’abord', () => {
      const regulars = Array.from({ length: 5 }, () =>
        client({ visitDates: [daysAgo(4), daysAgo(11)] }),
      );
      const { picks } = selectRecipients([...crowd(), ...regulars], jeudiSoir, 3);
      expect(picks.filter((pick) => pick.recommended).map((pick) => pick.group)).toEqual([
        'CRENEAU',
        'CRENEAU',
        'CRENEAU',
      ]);
      expect(picks.filter((pick) => pick.group === 'AU_DELA')).toHaveLength(2);
    });
  });

  describe('inscrits aux nouvelles', () => {
    it('ne les écarte ni pour des visites anciennes ni pour un autre service', () => {
      const old = client({ visitDates: [daysAgo(1500)], subscribed: true });
      const otherSlot = client({ visitDates: [daysAgo(6, 12)], subscribed: true });
      for (const subscriber of [old, otherSlot]) {
        expect(pickOf(subscriber, jeudiSoir)).toMatchObject({
          group: 'ABONNES',
          recommended: true,
        });
        expect(pickOf(subscriber, { goal: 'occasion', now })).toMatchObject({ recommended: true });
      }
      // Une relance « retour » vise les habitudes rompues, pas l'inscription.
      expect(pickOf(old, { goal: 'return', now }).recommended).toBe(false);
    });
  });

  describe('peu de données', () => {
    it('propose toute la base importée le premier jour, sans prétendre la connaître', () => {
      const imported = Array.from({ length: 50 }, () => client());
      const { knowledge, picks } = selectRecipients(imported, { goal: 'occasion', now });
      expect(knowledge).toBe('AUCUNE');
      expect(picks.every((pick) => pick.recommended && pick.group === 'SANS_HISTORIQUE')).toBe(
        true,
      );
      expect(picks[0]!.fact).toBe('Accepte vos messages, aucune réservation connue');
    });

    it('un nouveau contact reste invité même quand la maison a un historique riche', () => {
      const fresh = client({ consentedAt: daysAgo(12) });
      expect(pickOf(fresh, jeudiSoir)).toMatchObject({ group: 'NOUVEAUX', recommended: true });
      expect(pickOf(fresh, { goal: 'occasion', now })).toMatchObject({ recommended: true });
    });
  });

  describe('annoncer une occasion', () => {
    const occasion: Occasion = { goal: 'occasion', now };
    it('sépare l’intérêt montré, la possibilité et l’absence d’information', () => {
      const attended = client({ event: { name: 'Soirée accords', at: daysAgo(120) } });
      expect(pickOf(attended, occasion)).toMatchObject({
        group: 'EVENEMENT',
        recommended: true,
        fact: 'A réservé « Soirée accords », il y a 3 mois',
      });
      expect(pickOf(client({ visitDates: [daysAgo(20)] }), occasion).group).toBe('ACTUELS');
      expect(pickOf(client(), occasion)).toMatchObject({
        group: 'SANS_HISTORIQUE',
        recommended: false,
      });
    });
  });

  describe('faire revenir', () => {
    const comeBack: Occasion = { goal: 'return', now };
    const every = (days: number, last: number, count = 4) =>
      client({ visitDates: Array.from({ length: count }, (_, i) => daysAgo(last + i * days)) });

    it('respecte le rythme propre à chaque client', () => {
      expect(pickOf(every(90, 28), comeBack).group).toBe('A_LEUR_RYTHME');
      expect(pickOf(every(90, 150), comeBack).group).toBe('A_LEUR_RYTHME');
      expect(pickOf(every(90, 200), comeBack).group).toBe('RYTHME_ROMPU');
      expect(pickOf(every(14, 60), comeBack)).toMatchObject({
        group: 'RYTHME_ROMPU',
        recommended: true,
        fact: '4 réservations, 2 semaines entre deux en général, la dernière il y a 8 semaines',
      });
      // Tous les six mois : pas « perdu » à sept mois, bien que le CRM le dise endormi.
      expect(pickOf(every(182, 210), comeBack).group).toBe('A_LEUR_RYTHME');
    });

    it('ne relance ni un client jamais venu, ni une visite de plus de trois ans', () => {
      expect(pickOf(client(), comeBack).recommended).toBe(false);
      expect(pickOf(client({ visitDates: [daysAgo(1_200)] }), comeBack)).toMatchObject({
        group: 'TRES_ANCIENS',
        recommended: false,
      });
      expect(pickOf(client({ visitDates: [daysAgo(250)] }), comeBack)).toMatchObject({
        group: 'PEU_VENUS',
        recommended: true,
      });
    });
  });
});

describe('annonce datée plafonnée : l’habitude du repas départage', () => {
  const now = new Date('2030-03-11T09:00:00Z');
  const profile = (id: string, dates: string[]) => ({
    id,
    name: id,
    visitDates: dates.map((at) => new Date(at)),
    event: null,
    invitedBookingAt: null,
    consentedAt: null,
  });
  const profiles = [
    profile('soir', ['2030-02-01T19:00:00Z', '2030-03-08T19:00:00Z']),
    profile('midi', ['2030-01-11T11:30:00Z', '2030-02-08T11:30:00Z']),
  ];
  const occasion = {
    goal: 'occasion' as const,
    now,
    target: { date: '2030-03-15', service: 'midi' as const },
  };

  it('passe devant dans son groupe quand tous ne peuvent pas être invités', () => {
    const { picks } = selectRecipients(profiles, occasion, 1);
    expect(picks.map((p) => [p.id, p.recommended])).toEqual([
      ['midi', true],
      ['soir', false],
    ]);
    expect(picks[0]!.fact).toBe('A réservé 2 fois le vendredi midi en 6 mois');
  });

  it('ne change rien quand tous les clients peuvent être invités', () => {
    const { picks } = selectRecipients(profiles, occasion, 2);
    expect(picks.map((p) => p.id)).toEqual(['soir', 'midi']);
    expect(picks.every((p) => p.recommended && !p.fact.startsWith('A réservé'))).toBe(true);
  });

  it('ne touche ni une liste choisie à la main, ni l’ordre des groupes', () => {
    const manual = selectRecipients(profiles, { ...occasion, goal: 'group' }, 1);
    expect(manual.picks.map((p) => p.id)).toEqual(['soir', 'midi']);
    const invited = { ...profiles[0]!, invitedBookingAt: new Date('2030-02-01T19:00:00Z') };
    const { picks } = selectRecipients([invited, profiles[1]!], occasion, 1);
    expect(picks.map((p) => [p.id, p.recommended])).toEqual([
      ['soir', true],
      ['midi', false],
    ]);
  });
});
