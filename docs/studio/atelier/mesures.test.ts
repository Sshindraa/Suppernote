/** Durée et poids de la lecture Studio sur des restaurants fictifs de trois tailles. */
import { it, vi } from 'vitest';
import { listMarketingCampaigns } from '../../../apps/api/src/modules/marketing/marketing-campaign.service';
import { readStudio } from '../../../apps/api/src/modules/marketing-studio/reading';
import * as m from '../recette-pilote/monde';

const TAILLES = [
  { nom: 'petit', clients: 100, ouvertes: 5, terminees: 10, parAnnonce: 30 },
  { nom: 'moyen', clients: 1000, ouvertes: 15, terminees: 100, parAnnonce: 200 },
  { nom: 'grand', clients: 5000, ouvertes: 40, terminees: 500, parAnnonce: 500 },
];

async function semer(t: (typeof TAILLES)[number]) {
  const restaurant = await m.creerRestaurant();
  const clients = Array.from({ length: t.clients }, (_, i) => ({
    id: `${restaurant.id}-c${i}`,
    restaurantId: restaurant.id,
    phone: `+33${6 + TAILLES.indexOf(t)}${String(i).padStart(8, '0')}`,
    emailNormalized: `c${i}-${t.nom}@recette.localhost`,
  }));
  await m.db.customer.createMany({ data: clients });
  // Deux réservations passées par client, sans quoi la lecture des réservations ne coûte rien.
  await m.db.reservation.createMany({
    data: clients.flatMap((c, i) =>
      [30, 200].map((jours) => ({
        restaurantId: restaurant.id,
        customerId: i % 4 ? c.id : null,
        customerName: 'Fictif',
        customerPhone: c.phone,
        customerEmail: c.emailNormalized,
        partySize: 2,
        reservedAt: new Date(Date.now() - (jours + (i % 20)) * 86_400_000),
      })),
    ),
  });
  for (let i = 0; i < t.ouvertes + t.terminees; i++) {
    const ouverte = i < t.ouvertes;
    const quand = new Date(Date.now() + (ouverte ? 1 + i : -(1 + (i % 25))) * 86_400_000);
    const membres = clients.slice(0, t.parAnnonce);
    const campagne = await m.db.marketingCampaign.create({
      data: {
        restaurantId: restaurant.id,
        name: `Annonce ${i}`,
        objective: 'announce',
        channel: 'EMAIL',
        status: ouverte ? 'SCHEDULED' : 'SENT',
        subject: 'Fictif',
        bodyTemplate: 'Bonjour {{customer.firstName}} {{unsubscribeUrl}}',
        scheduledAt: quand,
        completedAt: ouverte ? null : quand,
        audienceCount: membres.length,
        createdByHash: 'mesure',
        audienceMembers: {
          create: membres.map((c) => ({
            id: `${restaurant.id}-${i}-${c.id}`,
            customerId: c.id,
            capturedAt: quand,
            audienceVersion: 1,
            inclusionReason: 'SEGMENT',
            snapshot: {},
          })),
        },
      },
    });
    if (ouverte) continue;
    await m.db.campaignMessage.createMany({
      data: membres.map((c) => ({
        campaignId: campagne.id,
        audienceMemberId: `${restaurant.id}-${i}-${c.id}`,
        customerId: c.id,
        channel: 'EMAIL' as const,
        status: 'DELIVERED' as const,
        idempotencyKey: `${restaurant.id}-${i}-${c.id}`,
      })),
    });
  }
  return restaurant;
}

it('mesure la lecture', async () => {
  vi.useRealTimers();
  const lignes: string[] = [];
  for (const taille of TAILLES) {
    const restaurant = await semer(taille);
    // Comme en service, où Postgres tient ses statistiques à jour : sans elles les plans sont faux.
    await m.db.$executeRawUnsafe('ANALYZE');
    const durees: number[] = [];
    const listes: number[] = [];
    for (let essai = 0; essai < 3; essai++) {
      const debut = performance.now();
      await Promise.all([
        listMarketingCampaigns({ restaurantId: restaurant.id, scope: 'open' }),
        listMarketingCampaigns({ restaurantId: restaurant.id, scope: 'closed', limit: 20 }),
      ]);
      listes.push(performance.now() - debut);
    }
    listes.sort((a, b) => a - b);
    let octets = 0;
    for (let essai = 0; essai < 5; essai++) {
      const debut = performance.now();
      const lecture = await readStudio(restaurant.id);
      durees.push(performance.now() - debut);
      octets = JSON.stringify(lecture).length;
    }
    durees.sort((a, b) => a - b);
    lignes.push(
      `${taille.nom} : ${taille.ouvertes} ouvertes × ${taille.parAnnonce} destinataires, ${taille.terminees} terminées, liste ${Math.round(listes[1]!)} ms, vérification ${Math.round(durees[2]!)} ms, ${Math.round(octets / 1024)} Ko`,
    );
  }
  process.stdout.write(`MESURES\n${lignes.join('\n')}\n`);
}, 600_000);
