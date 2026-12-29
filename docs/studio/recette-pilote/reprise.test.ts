/** Une annonce dont le service est passé sert de modèle : elle ne repart que pour un nouveau service, relue. */
import { afterAll, beforeEach, expect, it } from 'vitest';
import * as m from './monde';
import { constat, issue } from './monde';

const JEUDI_10H = m.paris(m.JEUDI, '10:00');
const VENDREDI = '2030-03-15';
const VENDREDI_10H = m.paris(VENDREDI, '10:00');
const NOUVEAU = { targetService: { date: VENDREDI, service: 'midi' }, contentReviewed: true };

beforeEach(async () => {
  await m.viderFile();
  m.horloge(m.LUNDI_10H);
  m.fauxResend.remettre();
});
afterAll(async () => {
  m.ecrireComptes('reprise', 'Reprise d’une annonce expirée');
  await m.fermer();
});

/** 6 destinataires : 2 acceptés, 1 réponse perdue, puis le service se termine. Reprise le jeudi à 16 h 05. */
async function repriseExpiree() {
  const restaurant = await m.creerRestaurant();
  await m.invites(restaurant, 6);
  const { id } = await m.brouillon(restaurant);
  await m.programmer(restaurant, id, JEUDI_10H);
  m.fauxResend.remettre(() => {
    if (m.fauxResend.appels.length < 2) return 'accepte';
    m.horloge(m.paris(m.JEUDI, '16:05'));
    return 'coupe';
  });
  await m.laisserPartir(id, JEUDI_10H);
  const dejaVus = new Set(m.fauxResend.appels.map((appel) => appel.to));
  const { statut, corps } = await m.gerant(
    restaurant,
    'POST',
    `/marketing/campaigns/${id}/resume`,
    {},
  );
  expect(statut).toBe(201);
  m.fauxResend.remettre();
  const modifier = (changes: object) =>
    m.gerant(restaurant, 'PATCH', `/marketing/campaigns/${corps.data.id}`, changes);
  const programmer = async (quand = VENDREDI_10H) => {
    const reponse = await m.programmer(restaurant, corps.data.id, quand);
    return reponse.statut === 200 ? 'acceptée' : reponse.corps.error;
  };
  return { restaurant, id: corps.data.id as string, modifier, programmer, dejaVus };
}

it('retoucher le texte ne suffit jamais', async () => {
  for (const [nom, bodyTemplate] of [
    ['texte inchangé', undefined],
    ['une espace ajoutée', `${m.TEXTE} `],
    ['une phrase changée, « Jeudi midi » gardé', `Bonne semaine à vous. ${m.TEXTE}`],
  ] as const) {
    m.horloge(m.LUNDI_10H);
    const { restaurant, id, modifier, programmer } = await repriseExpiree();
    const sauvegarde = bodyTemplate ? (await modifier({ bodyTemplate })).statut : 200;
    const programmation = await programmer();
    if (programmation === 'acceptée') await m.laisserPartir(id, VENDREDI_10H);
    else m.horloge(VENDREDI_10H);
    const envoi = await m.gerant(restaurant, 'POST', `/marketing/campaigns/${id}/send`);
    constat(
      `Reprise, ${nom}`,
      { sauvegarde, programmation, envoi: envoi.statut, appels: m.fauxResend.appels.length },
      { sauvegarde: 200, programmation: 'TARGET_SERVICE_ENDED', envoi: 409, appels: 0 },
    );
  }
});

it('un nouveau service à venir, relu, puis lancé : seules les personnes jamais appelées', async () => {
  const { id, modifier, programmer, dejaVus } = await repriseExpiree();
  const refus = async (changes: object) => (await modifier(changes)).corps.error;
  constat(
    'Nouveau service refusé : sans relecture, puis déjà passé',
    [
      await refus({ targetService: NOUVEAU.targetService }),
      await refus({ ...NOUVEAU, targetService: { date: m.JEUDI, service: 'midi' } }),
    ],
    ['CAMPAIGN_REVIEW_REQUIRED', 'TARGET_SERVICE_ENDED'],
  );
  // La relecture cochée ne suffit pas : « jeudi midi » est resté dans le message.
  expect((await modifier(NOUVEAU)).statut).toBe(200);
  constat('Ancienne date gardée : envoi refusé', await programmer(), 'CAMPAIGN_STALE_DATE');
  const restaurantId = (await m.campagne(id)).restaurantId;
  const liste = await m.gerant({ id: restaurantId }, 'GET', '/marketing/campaigns');
  constat(
    'La liste le sait aussi, sans tenter l’envoi',
    (liste.corps.data as Array<{ id: string; stale?: unknown[] }>).find((c) => c.id === id)?.stale
      ?.length,
    2,
  );
  const relu = await modifier({
    ...NOUVEAU,
    subject: 'Vendredi midi, la blanquette à 17 €',
    bodyTemplate: m.TEXTE.replace('Jeudi midi', 'Vendredi midi'),
  });
  constat(
    'Nouveau service relu : toujours un brouillon, rien n’est parti',
    { statut: relu.statut, etat: relu.corps.data?.status, appels: m.fauxResend.appels.length },
    { statut: 200, etat: 'DRAFT', appels: 0 },
  );
  constat(
    'Programmée après la fin du nouveau service',
    await programmer(m.paris(VENDREDI, '16:30')),
    'TARGET_SERVICE_ENDED',
  );
  constat('Programmée avant', await programmer(), 'acceptée');
  await m.laisserPartir(id, VENDREDI_10H);
  constat(
    'Départ : les 3 personnes jamais appelées, aucune déjà vue ou incertaine',
    {
      ...(await issue(id)),
      dejaAppelees: m.fauxResend.appels.filter((appel) => dejaVus.has(appel.to)).length,
      bonJour: m.fauxResend.appels.every(
        ({ html }) => html.includes('Vendredi midi') && !html.includes('Jeudi midi'),
      ),
    },
    {
      appels: 3,
      messages: { ACCEPTED: 3 },
      campagne: 'SENT',
      motif: null,
      dejaAppelees: 0,
      bonJour: true,
    },
  );
});

it('les destinataires filtrés et l’origine sont gardés', async () => {
  const { restaurant, id, modifier } = await repriseExpiree();
  const { segmentId } = await m.campagne((await m.brouillon(restaurant, { service: null })).id);
  const change = await modifier({ segmentId });
  const membres = await m.db.campaignAudienceMember.findMany({ where: { campaignId: id } });
  constat(
    'Changer de segment ramènerait les personnes déjà appelées',
    {
      reponse: change.corps.error ?? 'acceptée',
      destinataires: membres.length,
      origineConnue: membres.every(
        ({ snapshot }) =>
          typeof (snapshot as object & { [cle: string]: unknown }).resumedFromCampaignId ===
          'string',
      ),
    },
    { reponse: 'CAMPAIGN_AUDIENCE_FROZEN', destinataires: 3, origineConnue: true },
  );
});

it('une campagne générale garde son fonctionnement', async () => {
  const restaurant = await m.creerRestaurant();
  await m.invites(restaurant, 2);
  const { id } = await m.brouillon(restaurant, { service: null });
  await m.programmer(restaurant, id, VENDREDI_10H);
  await m.laisserPartir(id, VENDREDI_10H);
  constat('Campagne générale, « Jeudi midi » envoyé vendredi', await issue(id), {
    appels: 2,
    messages: { ACCEPTED: 2 },
    campagne: 'SENT',
    motif: null,
  });
});
