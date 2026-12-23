/**
 * Les cas du banc. Chaque cas produit une ligne : instant, faits, reste pour réserver, verdict
 * simulé, preuve manquante. `BANC_RAPPORT=1` réécrit RESULTATS.md.
 */
import { writeFileSync } from 'node:fs';
import {
  fakeDb,
  fakeRedis,
  type Tables,
} from '../../../../apps/api/src/modules/marketing-arbiter/__tests__/fake-db';
import {
  probeBooking,
  readAudience,
} from '../../../../apps/api/src/modules/marketing-arbiter/readers';
import { plannedAtForDeadline } from '../../../../apps/api/src/modules/service-book-memory/service-book-memory.deadlines';
import { capturer, duree, fenetre, relire, rythme, vetos, type Envoi, type Faits } from './banc';
import {
  base,
  campagneRecente,
  d,
  FUSEAU,
  JEUDI,
  MAISON,
  MARDI_16H,
  MERCREDI_1614,
  MERCREDI_1615,
  MERCREDI_16H,
  paris,
  reservations,
  serviceDu,
  type Service,
} from './monde';

const state = vi.hoisted(() => ({ db: null as any, redis: null as any }));
vi.mock('../../../../apps/api/src/shared/db/client', () => ({
  db: new Proxy({}, { get: (_t, model) => state.db[model as string] }),
}));
vi.mock('../../../../apps/api/src/shared/redis/client', () => ({
  redisCache: new Proxy({}, { get: (_t, method) => state.redis[method as string] }),
}));

const COURT = 30;
const LONG = 24 * 60;
const MARDI_1615 = paris('2027-03-16', '16:15');

function monter(args: Parameters<typeof base>[0]): Tables {
  const tables = base(args);
  state.db = fakeDb(tables);
  state.redis = fakeRedis();
  return tables;
}

const lignes: string[] = [];
function noter(
  cas: string,
  instant: string,
  faits: string,
  reste: string,
  verdict: string,
  manque: string,
) {
  lignes.push(`| ${cas} | ${instant} | ${faits} | ${reste} | ${verdict} | ${manque} |`);
}
const titre = (t: string) =>
  lignes.push(
    `\n## ${t}\n\n| Cas | Instant | Faits connus | Reste pour réserver | Verdict simulé | Preuve manquante |\n| --- | --- | --- | --- | --- | --- |`,
  );

const reste = async (service: Service, delaiMinutes: number, instant: Date, personnes = 2) => {
  const f = await fenetre({ service, personnes, delaiMinutes, instant });
  if (!f.premier || !f.dernier) return 'aucune';
  return `${f.premier.heure} : ${duree(f.premier.resteMinutes)} ; ${f.dernier.heure} : ${duree(f.dernier.resteMinutes)}`;
};

afterAll(() => {
  if (!process.env.BANC_RAPPORT) return;
  writeFileSync(
    new URL('./RESULTATS.md', import.meta.url),
    `# Résultats du banc hors ligne (données fictives)\n\nProduit par \`banc.test.ts\`, à ne pas modifier à la main. Jeudi 18 mars 2027, heures de Paris, 2 personnes sauf mention. « Reste pour réserver » donne le premier et le dernier créneau encore ouverts.\n${lignes.join('\n')}\n`,
  );
});

describe('instants des échéances, au fuseau du restaurant', () => {
  const instants = (date: string, timeZone: string) => {
    const service = { operatingDate: date, start: d(`${date}T11:00:00Z`) };
    return (['J_MINUS_2', 'J_MINUS_1'] as const).map((deadline) =>
      plannedAtForDeadline({ service, deadline, timeZone }).toISOString(),
    );
  };

  it('16 h locales, avant et après le passage à l’heure d’été, et hors métropole', () => {
    expect(instants(JEUDI, FUSEAU)).toEqual([
      '2027-03-16T15:00:00.000Z',
      '2027-03-17T15:00:00.000Z',
    ]);
    expect(instants('2027-04-01', FUSEAU)).toEqual([
      '2027-03-30T14:00:00.000Z',
      '2027-03-31T14:00:00.000Z',
    ]);
    expect(instants(JEUDI, 'Indian/Reunion')[1]).toBe('2027-03-17T12:00:00.000Z');
  });

  it('une capture à 16 h 04 compte, à 16 h 06 elle est manquée', async () => {
    const rows = reservations('soir', 10, paris('2027-03-15', '10:00'));
    const capture = (heure: string) =>
      capturer({
        service: 'soir',
        echeance: 'J_MINUS_1',
        lignes: rows,
        horloge: paris('2027-03-17', heure),
      });
    expect((await capture('16:04')).resultat).toMatchObject({ outcome: 'captured', late: true });
    expect((await capture('16:06')).resultat).toMatchObject({ outcome: 'missed' });
    expect((await capture('16:00')).releve?.confirmedCovers).toBe(10);
  });
});

describe('A. la réservation est-elle encore possible ?', () => {
  beforeAll(() => titre('A. La réservation est-elle encore possible ?'));

  const etat = async (service: Service, personnes = 2) => {
    const resolu = serviceDu(JEUDI, service, MERCREDI_1615);
    const probe = await probeBooking({
      restaurantId: MAISON,
      date: JEUDI,
      window: { start: resolu.start, end: resolu.end },
      partySize: personnes,
      customerAt: MERCREDI_1615,
      knownAt: MERCREDI_1615,
    });
    return probe.ok ? probe.value.state : probe.error;
  };

  it('délai de 24 h : le déjeuner est fermé', async () => {
    monter({ delaiMinutes: LONG });
    expect(await etat('midi')).toBe('REFUS_DELAI');
    expect(await reste('midi', LONG, MERCREDI_1615)).toBe('aucune');
    noter(
      'A1 déjeuner, délai 24 h',
      'mer. 16 h 15',
      'page publique active, créneaux 12 h à 14 h',
      'aucune',
      'Réservation devenue impossible',
      'le lien n’a pas été appelé pour de vrai',
    );
  });

  it('délai de 24 h : le dîner reste ouvert, 2 h 45 pour 19 h', async () => {
    monter({ delaiMinutes: LONG });
    const texte = await reste('soir', LONG, MERCREDI_1615);
    expect(texte).toBe('19:00 : 2 h 45 ; 22:30 : 6 h 15');
    noter(
      'A2 dîner, délai 24 h',
      'mer. 16 h 15',
      'tables libres sur les 8 créneaux',
      texte,
      'Possible, mais 2 h 45 pour le créneau de 19 h',
      'que le client lise à temps',
    );
  });

  it('un groupe de 6 ne peut pas réserver, même si le lien s’ouvre', async () => {
    monter({ delaiMinutes: COURT });
    expect(await etat('soir', 6)).toBe('COMPLET');
    expect(await reste('soir', COURT, MERCREDI_1615, 6)).toBe('aucune');
    noter(
      'A3 dîner, groupe de 6',
      'mer. 16 h 15',
      'aucune table seule pour 6, combinaisons non comptées en ligne',
      'aucune',
      'Réservation impossible en ligne pour ce groupe',
      'si la maison rapproche des tables au téléphone',
    );
  });

  it('délai de 30 min : les deux services restent ouverts', async () => {
    monter({ delaiMinutes: COURT });
    const midi = await reste('midi', COURT, MERCREDI_1615);
    const soir = await reste('soir', COURT, MERCREDI_1615);
    expect(midi).toBe('12:00 : 19 h 15 ; 14:00 : 21 h 15');
    expect(soir).toBe('19:00 : 26 h 15 ; 22:30 : 29 h 45');
    noter(
      'A4 déjeuner, délai 30 min',
      'mer. 16 h 15',
      'tables libres',
      midi,
      'Possible',
      'que le client lise à temps',
    );
    noter(
      'A5 dîner, délai 30 min',
      'mer. 16 h 15',
      'tables libres',
      soir,
      'Possible',
      'que le client lise à temps',
    );
  });

  it('service rempli : plus aucun créneau', async () => {
    const plein = ['19:00', '21:00'].flatMap((heure, k) =>
      reservations('soir', 24, paris('2027-03-10', '10:00')).map((l, i) => ({
        ...l,
        id: `plein-${k}-${i}`,
        partySize: 2,
        reservedAt: paris(JEUDI, heure),
      })),
    );
    monter({ delaiMinutes: COURT, lignes: plein });
    expect(await etat('soir')).toBe('COMPLET');
    noter(
      'A6 dîner complet',
      'mer. 16 h 15',
      'toutes les tables prises sur la soirée',
      'aucune',
      'Absence de besoin (complet)',
      'aucune',
    );
  });
});

describe('B. à l’échéance de référence (observation seule)', () => {
  beforeAll(() => titre('B. À l’échéance de référence (observation seule)'));

  it('dîner sous le rythme à J−2 puis à J−1', async () => {
    const tables = monter({ delaiMinutes: LONG });
    const j2 = await rythme({
      tables,
      service: 'soir',
      echeance: 'J_MINUS_2',
      confirmes: 6,
      instant: MARDI_1615,
    });
    expect(j2.decision).toMatchObject({ reason: 'SOUS_LE_RYTHME', observation: true });
    noter(
      'B1 dîner J−2',
      'mar. 16 h 15',
      `6 confirmés, minimum ${j2.minimum} sur ${j2.nombre} jeudis, fin estimée sous le minimum H−2`,
      await reste('soir', LONG, MARDI_1615),
      'Retard établi à J−2, consigné sans proposition',
      'qu’une invitation changerait quelque chose',
    );
    const j1 = await rythme({
      tables,
      service: 'soir',
      echeance: 'J_MINUS_1',
      confirmes: 10,
      instant: MERCREDI_16H,
    });
    expect(j1.decision).toMatchObject({ reason: 'SOUS_LE_RYTHME', observation: true });
    expect(j1.minimum).toBe(18);
    noter(
      'B2 dîner J−1',
      'mer. 16 h 15',
      `10 confirmés, minimum ${j1.minimum} sur ${j1.nombre} jeudis`,
      await reste('soir', LONG, MERCREDI_1615),
      'Retard établi à J−1 (règle adaptée, non branchée)',
      'la normale après 16 h',
    );
  });

  it('contradiction : en retard à J−2, dans le rythme à J−1', async () => {
    const tables = monter({ delaiMinutes: COURT });
    const j2 = await rythme({
      tables,
      service: 'soir',
      echeance: 'J_MINUS_2',
      confirmes: 6,
      instant: MARDI_16H,
    });
    const j1 = await rythme({
      tables,
      service: 'soir',
      echeance: 'J_MINUS_1',
      confirmes: 20,
      instant: MERCREDI_16H,
    });
    expect([j2.decision.reason, j1.decision.reason]).toEqual(['SOUS_LE_RYTHME', 'DANS_LE_RYTHME']);
    noter(
      'B3 dîner J−2 puis J−1',
      'mer. 16 h 15',
      '6 confirmés mardi, 20 mercredi (minimum 18)',
      await reste('soir', COURT, MERCREDI_1615),
      'Absence de besoin : agir mardi aurait sollicité pour rien',
      'aucune',
    );
  });

  it('déjeuner : J−2 dit d’attendre, mais le délai ferme avant J−1', async () => {
    const tables = monter({ delaiMinutes: LONG });
    const j2 = await rythme({
      tables,
      service: 'midi',
      echeance: 'J_MINUS_2',
      confirmes: 6,
      instant: MARDI_1615,
    });
    expect(j2.decision).toMatchObject({ reason: 'PROGRESSION_HABITUELLE', choice: 'ATTENDRE' });
    const fenetreJ2 = await reste('midi', LONG, MARDI_1615);
    expect(fenetreJ2).toBe('12:00 : 19 h 45 ; 14:00 : 21 h 45');
    expect(await reste('midi', LONG, MERCREDI_1615)).toBe('aucune');
    noter(
      'B4 déjeuner J−2',
      'mar. 16 h 15',
      `6 confirmés (minimum ${j2.minimum}), la progression habituelle rejoint le minimum H−2`,
      fenetreJ2,
      'Attendre, en sachant que la fenêtre en ligne sera fermée à J−1',
      'que les réservations naturelles arriveront cette semaine-là',
    );
  });

  it('déjeuner sous le rythme à J−1 avec 24 h de délai : trop tard', async () => {
    const tables = monter({ delaiMinutes: LONG });
    const j1 = await rythme({
      tables,
      service: 'midi',
      echeance: 'J_MINUS_1',
      confirmes: 6,
      instant: MERCREDI_16H,
    });
    expect(j1.decision.reason).toBe('LIEN_BLOQUE');
    noter(
      'B5 déjeuner J−1',
      'mer. 16 h 15',
      `6 confirmés (minimum ${j1.minimum}), délai 24 h`,
      'aucune',
      'Réservation devenue impossible, malgré le retard',
      'aucune',
    );
  });

  it('les demandes en attente couvrent l’écart', async () => {
    const tables = monter({ delaiMinutes: COURT });
    const j1 = await rythme({
      tables,
      service: 'soir',
      echeance: 'J_MINUS_1',
      confirmes: 14,
      attente: 5,
      instant: MERCREDI_16H,
    });
    expect(j1.decision.reason).toBe('EN_ATTENTE_DE_CONFIRMATION');
    noter(
      'B6 dîner J−1',
      'mer. 16 h 15',
      '14 confirmés et 5 en attente (minimum 18)',
      await reste('soir', COURT, MERCREDI_1615),
      'Absence de besoin pour l’instant : attendre les confirmations',
      'le sort des demandes',
    );
  });

  it('sept références à J−1 : on n’emprunte pas la huitième à J−2', async () => {
    const tables = monter({ delaiMinutes: COURT });
    tables.serviceBookSnapshot = tables.serviceBookSnapshot!.filter(
      (r) => !(r.operatingDate === '2027-03-11' && r.deadline === 'J_MINUS_1'),
    );
    const j1 = await rythme({
      tables,
      service: 'soir',
      echeance: 'J_MINUS_1',
      confirmes: 10,
      instant: MERCREDI_16H,
    });
    expect(j1.decision.reason).toBe('CONSTAT_DESCRIPTIF');
    expect(j1.nombre).toBe(7);
    noter(
      'B7 dîner J−1',
      'mer. 16 h 15',
      '10 confirmés, 7 références J−1 (8 existent à J−2)',
      await reste('soir', COURT, MERCREDI_1615),
      'Comparaison impossible',
      'une huitième mesure à J−1',
    );
  });

  it('relevé de 16 h manqué', async () => {
    const tables = monter({ delaiMinutes: COURT });
    const j1 = await rythme({
      tables,
      service: 'soir',
      echeance: 'J_MINUS_1',
      confirmes: null,
      instant: MERCREDI_16H,
    });
    expect(j1.decision.reason).toBe('RELEVE_ABSENT');
    noter(
      'B8 dîner J−1',
      'mer. 16 h 15',
      'capture tentée à 16 h 06, hors des 5 min',
      await reste('soir', COURT, MERCREDI_1615),
      'Comparaison impossible',
      'le relevé de mercredi 16 h, jamais reconstitué',
    );
  });
});

describe('C. relecture juste avant un envoi simulé à 16 h 15', () => {
  beforeAll(() =>
    titre('C. Relecture à 16 h 14, avant un envoi simulé à 16 h 15 (dîner, retard établi à 16 h)'),
  );

  const tot = reservations('soir', 10, paris('2027-03-15', '10:00'));
  const invitation: Envoi = {
    type: 'invitation',
    canal: 'EMAIL',
    public: ['01', '02', '03'],
    heure: '2027-03-17T16:15',
    minimum: 18,
  };

  it.each([
    [
      'C1 retard disparu',
      reservations('soir', 8, paris('2027-03-17', '16:05')),
      '18 confirmés',
      ['retard disparu'],
      'Absence de besoin : retenu',
      'aucune',
    ],
    [
      'C2 lecture absente',
      null,
      'le carnet ne répond pas',
      ['lecture récente absente'],
      'Comparaison impossible : retenu',
      'une lecture récente',
    ],
    [
      'C3 conditions réunies en apparence',
      reservations('soir', 2, paris('2027-03-17', '16:05')),
      '12 confirmés',
      [],
      'Aucun veto, observation seule',
      'la normale à 16 h 14 : F.1 retiendrait cet envoi',
    ],
    [
      'C4 demandes en attente',
      reservations('soir', 8, paris('2027-03-17', '16:05'), 'PENDING'),
      '10 confirmés, 8 en attente',
      ['demandes en attente couvrant l’écart'],
      'Retenu',
      'le sort des demandes',
    ],
  ] as const)('%s', async (cas, recentes, faits, attendu, verdict, manque) => {
    monter({ delaiMinutes: LONG });
    const carnet = relire(recentes ? [...tot, ...recentes] : null, 'soir', MERCREDI_1614);
    expect(vetos(invitation, { carnet })).toEqual(attendu);
    noter(cas, 'mer. 16 h 14', faits, await reste('soir', LONG, MERCREDI_1615), verdict, manque);
  });
});

describe('D. annonce demandée ou invitation de remplissage', () => {
  beforeAll(() =>
    lignes.push(
      '\n## D. Annonce demandée et invitation de remplissage, mêmes faits (dîner, mer. 16 h 14)\n\n| Cas | Invitation de remplissage | Annonce demandée |\n| --- | --- | --- |',
    ),
  );

  const envoi = (type: Envoi['type']): Envoi => ({
    type,
    canal: 'EMAIL',
    public: ['01', '02', '03'],
    heure: '2027-03-17T16:15',
    ...(type === 'invitation' ? { minimum: 18 } : {}),
  });
  const bas = { confirmes: 12, attente: 0 };
  const cas: Array<[string, Faits, boolean, boolean]> = [
    [
      'service rempli entre-temps',
      { complet: true, carnet: { confirmes: 48, attente: 0 } },
      true,
      true,
    ],
    ['prix modifié', { prixChange: true, carnet: bas }, true, true],
    ['droit photo retiré', { droitPhotoRetire: true, carnet: bas }, true, true],
    ['lien indisponible', { lienIndisponible: true, carnet: bas }, true, true],
    ['public déjà sollicité', { publicDejaSollicite: true, carnet: bas }, true, true],
    ['reprise après l’heure validée', { repriseApresInterruption: true, carnet: bas }, true, true],
    ['retard disparu', { carnet: { confirmes: 20, attente: 0 } }, true, false],
    ['lecture du carnet absente', { carnet: null }, true, false],
  ];

  it.each(cas)('%s', (nom, faits, retientInvitation, retientAnnonce) => {
    const invitation = envoi('invitation');
    const annonce = envoi('annonce');
    const avant = structuredClone([invitation, annonce]);
    expect(vetos(invitation, faits).length > 0).toBe(retientInvitation);
    expect(vetos(annonce, faits).length > 0).toBe(retientAnnonce);
    // Ni canal, ni public, ni heure ne changent sans validation.
    expect([invitation, annonce]).toEqual(avant);
    const mot = (retenu: boolean) => (retenu ? 'retenue' : 'rien ne s’y oppose');
    noter_d(nom, mot(retientInvitation), mot(retientAnnonce));
  });

  function noter_d(nom: string, invitation: string, annonce: string) {
    lignes.push(`| ${nom} | ${invitation} | ${annonce} |`);
  }

  afterAll(() =>
    lignes.push(
      '\nSIMULÉ (règle reprise de F.1, sauf le complet et les 168 h) : une retenue ne repart jamais seule. Le produit actuel fait autrement : son worker envoie une campagne programmée même après son heure (`marketing-campaign.worker.ts`, commentaire « avant ou après sa date »).',
    ),
  );

  it('la pression commerciale vient du lecteur de public existant (168 h)', async () => {
    monter({ delaiMinutes: COURT, campagnes: [campagneRecente(paris('2027-03-14', '10:00'))] });
    const public_ = await readAudience({
      restaurantId: MAISON,
      sendAt: MERCREDI_1615,
      knownAt: MERCREDI_1614,
      slot: { date: JEUDI, service: 'soir' },
    });
    expect(public_).toMatchObject({ ok: true, value: { eligible: 3, free: 0, protected: 3 } });
  });
});
