/** Les cinq incohérences relevées sur la démonstration, et la correction groupée du prix. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { checkRecipientEligibility } from '../../../apps/api/src/modules/marketing/recipient-eligibility';
import { listMarketingCampaigns } from '../../../apps/api/src/modules/marketing/marketing-campaign.service';
import { readStudio } from '../../../apps/api/src/modules/marketing-studio/reading';
import type { StudioReading } from '../../../apps/api/src/modules/marketing-studio/types';
import * as m from '../recette-pilote/monde';
import { queues } from '../../../apps/api/src/shared/queue/queues';
import { semer } from './semaine';

describe('atelier : lecture et corrections', () => {
  let semaine: Awaited<ReturnType<typeof semer>>;
  const lire = async () =>
    (await m.gerant(semaine.restaurant, 'GET', '/marketing/studio')).corps.data as StudioReading;
  const fiche = (lecture: StudioReading, id: string) =>
    [...lecture.upcoming, ...lecture.drafts].find((e) => e.id === id)!;
  const ligne = (id: string) => m.db.marketingCampaign.findUniqueOrThrow({ where: { id } });
  const corriger = async (ids: string[], changes: Record<string, unknown> = {}) =>
    m.gerant(semaine.restaurant, 'POST', '/marketing/studio/price-correction', {
      dish: 'Parmentier de canard',
      from: '18',
      to: '19',
      campaigns: await Promise.all(
        ids.map(async (id) => ({ id, updatedAt: (await ligne(id)).updatedAt.toISOString() })),
      ),
      ...changes,
    });

  beforeAll(async () => {
    vi.useRealTimers();
    semaine = await semer();
  }, 60_000);

  it('une campagne partie en partie n’est pas dite « pas partie »', async () => {
    const lecture = await lire();
    const demande = [lecture.main!, ...lecture.decisions].find((p) =>
      p.id.startsWith(semaine.ids.vignerons),
    )!;
    expect(demande.title).not.toContain('n’est pas partie');
    expect(fiche(lecture, semaine.ids.vignerons).delivery).toEqual({
      accepted: 5,
      toVerify: 0,
      notSent: 7,
    });
  });

  it('les destinataires d’une reprise excluent ceux déjà servis', async () => {
    expect(fiche(await lire(), semaine.ids.vignerons).audience).toMatchObject({
      captured: 12,
      reachable: 7,
    });
  });

  it('une annonce précédée par une autre annonce compte ce qu’elle atteindra vraiment', async () => {
    const lecture = await lire();
    expect(fiche(lecture, semaine.ids.nouvelleCarte).audience).toMatchObject({
      captured: 10,
      expected: 0,
    });
    expect(fiche(lecture, semaine.ids.blanquette).audience).toMatchObject({ expected: 14 });
  });

  it('l’écart de prix est une donnée, pas seulement une phrase', async () => {
    const prix = fiche(await lire(), semaine.ids.samedi).findings.find(
      (f) => f.code === 'PRIX_DIFFERENT',
    );
    expect(prix?.price).toEqual({ dish: 'Parmentier de canard', current: '19', written: ['18'] });
  });

  it('une annonce du samedi vise un service du samedi', async () => {
    const { service } = fiche(await lire(), semaine.ids.samedi);
    expect(new Date(`${service!.date}T12:00:00Z`).getUTCDay()).toBe(6);
  });

  it('rien n’est corrigé si une seule annonce a changé entre-temps', async () => {
    const { samedi, midi } = semaine.ids;
    const avant = [await ligne(samedi), await ligne(midi)];
    const reponse = await corriger([samedi, midi], {
      campaigns: [
        { id: samedi, updatedAt: avant[0]!.updatedAt.toISOString() },
        { id: midi, updatedAt: new Date(0).toISOString() },
      ],
    });
    expect(reponse).toMatchObject({ statut: 409, corps: { error: 'ANNONCE_MODIFIEE' } });
    expect((await ligne(samedi)).bodyTemplate).toBe(avant[0]!.bodyTemplate);
  });

  it('un montant répété dans le même texte n’est pas remplacé à l’aveugle', async () => {
    const { midi } = semaine.ids;
    const avant = await ligne(midi);
    const double = `${avant.bodyTemplate}\nLe menu à 18 € reste servi.`;
    await m.db.marketingCampaign.update({ where: { id: midi }, data: { bodyTemplate: double } });
    expect(await corriger([midi])).toMatchObject({ statut: 409, corps: { error: 'PRIX_AMBIGU' } });
    expect((await ligne(midi)).bodyTemplate).toBe(double);
    await m.db.marketingCampaign.update({
      where: { id: midi },
      data: { bodyTemplate: avant.bodyTemplate },
    });
  });

  it('un prix qui ne vient pas de la carte est refusé', async () => {
    expect(await corriger([semaine.ids.midi], { to: '21' })).toMatchObject({
      statut: 409,
      corps: { error: 'CARTE_CHANGEE' },
    });
  });

  it('le report proposé tient même si la première part avec un peu de retard', async () => {
    const lecture = await lire();
    const conflit = [lecture.main!, ...lecture.decisions]
      .map((p) => p.details.conflict)
      .find(Boolean)!;
    const report = conflit.options.find((o) => o.code === 'REPORTER')!.at!;
    const depart = new Date(conflit.a.sendAt);
    await m.db.campaignMessage.updateMany({
      where: { campaignId: semaine.ids.blanquette },
      data: { status: 'DELIVERED', sentAt: new Date(depart.getTime() + 90_000) },
    });
    const membres = await m.db.campaignAudienceMember.findMany({
      where: { campaignId: semaine.ids.nouvelleCarte },
      select: { customerId: true },
    });
    const { eligible } = await checkRecipientEligibility({
      restaurantId: semaine.restaurant.id,
      channel: 'EMAIL',
      customerIds: membres.map((x) => x.customerId),
      sendAt: new Date(report),
      moment: 'SEND',
      campaignId: semaine.ids.nouvelleCarte,
    });
    expect(eligible).toHaveLength(10);
  });

  it('les deux annonces changent ensemble et l’envoi programmé le reste', async () => {
    const { samedi, midi } = semaine.ids;
    const avant = await ligne(samedi);
    expect((await corriger([samedi, midi])).statut).toBe(200);
    const apres = await ligne(samedi);
    expect(apres).toMatchObject({ status: 'SCHEDULED', scheduledAt: avant.scheduledAt });
    expect(apres.subject).toBe('Parmentier de canard, 19 €');
    expect(apres.bodyTemplate).toBe(avant.bodyTemplate.replace('18 €', '19 €'));
    expect((await ligne(midi)).bodyTemplate).toContain('19 €');
  });

  const reporter = (id: string, quand: Date, version: Date, dryRun?: boolean) =>
    m.gerant(semaine.restaurant, 'POST', `/marketing/campaigns/${id}/reschedule`, {
      scheduledAt: quand.toISOString(),
      updatedAt: version.toISOString(),
      dryRun,
    });
  const plusTard = (depart: Date, heures: number) =>
    new Date(depart.getTime() + heures * 3_600_000);
  const tache = (id: string) => m.queues.marketingCampaign.getJob(`marketing-campaign-${id}`);

  it('une correction rejouée avec l’ancienne version réussit sans rien réécrire', async () => {
    const { samedi } = semaine.ids;
    const avant = await ligne(samedi);
    const rejeu = await corriger([samedi], {
      campaigns: [{ id: samedi, updatedAt: new Date(0).toISOString() }],
    });
    expect(rejeu.statut).toBe(200);
    expect((await ligne(samedi)).updatedAt).toEqual(avant.updatedAt);
  });

  it('un report refusé laisse la programmation et sa tâche intactes', async () => {
    const { samedi } = semaine.ids;
    const avant = await ligne(samedi);
    const depart = avant.scheduledAt!;
    for (const [quand, version, code] of [
      [plusTard(depart, 13), avant.updatedAt, 'CAMPAIGN_OUTSIDE_HOURS'],
      [plusTard(depart, -1), avant.updatedAt, 'CAMPAIGN_RESCHEDULE_EARLIER'],
      [plusTard(depart, 1), new Date(0), 'CAMPAIGN_CHANGED'],
      [plusTard(depart, 24 * 60), avant.updatedAt, 'TARGET_SERVICE_ENDED'],
    ] as const) {
      expect(await reporter(samedi, quand, version)).toMatchObject({
        statut: 409,
        corps: { error: code },
      });
    }
    expect(await ligne(samedi)).toEqual(avant);
    expect(await tache(samedi)).toBeTruthy();
  });

  it('la prévision n’écrit rien, le report garde la tâche et se rejoue', async () => {
    const { samedi } = semaine.ids;
    const avant = await ligne(samedi);
    const quand = plusTard(avant.scheduledAt!, 1);
    const prevision = await reporter(samedi, quand, avant.updatedAt, true);
    expect(prevision).toMatchObject({ statut: 200, corps: { data: { changed: false } } });
    expect(await ligne(samedi)).toEqual(avant);
    expect((await reporter(samedi, quand, avant.updatedAt)).corps.data.changed).toBe(true);
    expect((await reporter(samedi, quand, avant.updatedAt)).corps.data.changed).toBe(false);
    expect(await ligne(samedi)).toMatchObject({ status: 'SCHEDULED', scheduledAt: quand });
    expect(await tache(samedi)).toBeTruthy();
  });

  it('de deux reports simultanés, un seul passe', async () => {
    const { samedi } = semaine.ids;
    const avant = await ligne(samedi);
    const reponses = await Promise.all(
      [1, 2].map((h) => reporter(samedi, plusTard(avant.scheduledAt!, h), avant.updatedAt)),
    );
    expect(reponses.map((r) => r.statut).sort()).toEqual([200, 409]);
  });

  it('correction et report simultanés sur la même version : un seul écrit', async () => {
    const { samedi } = semaine.ids;
    // Un prix à corriger de nouveau.
    const ancien = await ligne(samedi);
    await m.db.marketingCampaign.update({
      where: { id: samedi },
      data: { subject: ancien.subject!.replace('19 €', '18 €') },
    });
    await m.db.marketingCampaign.update({
      where: { id: samedi },
      data: { bodyTemplate: ancien.bodyTemplate.replace('19 €', '18 €') },
    });
    const avant = await ligne(samedi);
    const version = avant.updatedAt.toISOString();
    const reponses = await Promise.all([
      corriger([samedi], { campaigns: [{ id: samedi, updatedAt: version }] }),
      reporter(samedi, plusTard(avant.scheduledAt!, 1), avant.updatedAt),
    ]);
    expect(reponses.map((r) => r.statut).sort()).toEqual([200, 409]);
    const apres = await ligne(samedi);
    const corrige = apres.subject !== avant.subject;
    const reporte = apres.scheduledAt!.getTime() !== avant.scheduledAt!.getTime();
    expect([corrige, reporte].filter(Boolean)).toHaveLength(1);
  });

  it('après un report, la tâche réveillée à l’ancienne heure n’envoie rien et se repousse', async () => {
    const { samedi } = semaine.ids;
    const avant = await ligne(samedi);
    const ancienne = plusTard(avant.scheduledAt!, -1);
    m.horloge(ancienne);
    await (await tache(samedi))!.promote();
    await m.jusqua(async () => (await (await tache(samedi))!.getState()) === 'delayed', 'report');
    vi.useRealTimers();
    expect(await ligne(samedi)).toMatchObject({ status: 'SCHEDULED', startedAt: null });
    expect(await (await tache(samedi))!.getState()).toBe('delayed');
    expect(
      await m.db.campaignMessage.count({
        where: { campaignId: samedi, status: { not: 'PENDING' } },
      }),
    ).toBe(0);
  });

  it('après le début d’un envoi, ni correction ni report', async () => {
    const { samedi } = semaine.ids;
    await m.db.marketingCampaign.update({ where: { id: samedi }, data: { status: 'SENDING' } });
    const avant = await ligne(samedi);
    await m.db.marketingCampaign.update({
      where: { id: samedi },
      data: { subject: 'Parmentier de canard, 18 €', bodyTemplate: 'Au prix de 18 €.' },
    });
    expect(await corriger([samedi])).toMatchObject({
      statut: 409,
      corps: { error: 'ANNONCE_NON_MODIFIABLE' },
    });
    expect(await reporter(samedi, plusTard(avant.scheduledAt!, 1), avant.updatedAt)).toMatchObject({
      statut: 409,
      corps: { error: 'CAMPAIGN_NOT_SCHEDULED' },
    });
  });

  it('retirer l’établissement de la liste ne touche ni les campagnes ni les programmations', async () => {
    const photo = async () => ({
      campagnes: await m.db.marketingCampaign.findMany({
        where: { restaurantId: semaine.restaurant.id },
        orderBy: { id: 'asc' },
      }),
      taches: (await queues.marketingCampaign.getDelayed())
        .map((job) => [job.id, job.timestamp + job.delay])
        .sort(),
    });
    const avant = await photo();
    expect(avant.taches.length).toBeGreaterThan(0);
    const ouverts = process.env.MARKETING_STUDIO_RESTAURANT_IDS;
    process.env.MARKETING_STUDIO_RESTAURANT_IDS = '';
    try {
      const acces = await m.gerant(semaine.restaurant, 'GET', '/marketing/studio/access');
      expect(acces.corps.data).toEqual({ enabled: false });
      expect((await m.gerant(semaine.restaurant, 'GET', '/marketing/studio')).statut).toBe(404);
      expect((await corriger([semaine.ids.blanquette])).statut).toBe(404);
      // L'ancienne page lit les mêmes campagnes, programmations comprises.
      const liste = await m.gerant(semaine.restaurant, 'GET', '/marketing/campaigns?limit=100');
      expect(liste.corps.data).toHaveLength(avant.campagnes.length);
      expect(await photo()).toEqual(avant);
    } finally {
      process.env.MARKETING_STUDIO_RESTAURANT_IDS = ouverts;
    }
  });

  it('un restaurant neuf, sans contact ni annonce, se lit sans rien inventer', async () => {
    const neuf = await m.creerRestaurant();
    const lecture = await readStudio(neuf.id);
    expect(lecture).toMatchObject({ main: null, decisions: [], upcoming: [], drafts: [] });
    expect(await listMarketingCampaigns({ restaurantId: neuf.id, scope: 'open' })).toEqual([]);
  });
});
