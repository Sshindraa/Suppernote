import { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { clerkClient } from '@clerk/fastify';
import { db } from '../../shared/db/client';
import { queues } from '../../shared/queue/queues';
import { requireOrg } from '../../plugins/clerk';
import { lockAccountMemberships } from '../restaurants/site-context';
import { scheduleOnboardingJob } from '../restaurants/reengagement-schedule';
import {
  reserveLine,
  activateReservedLine,
  alertPhonePoolEmpty,
  alertPoolLevel,
} from '../provisioning/phone-pool.service';

export async function authSyncRoutes(app: FastifyInstance) {
  /**
   * POST /api/auth/sync
   * Sync Clerk organization → Restaurant dans PostgreSQL.
   * Appelé depuis le dashboard après sign-up / login.
   */
  app.post('/api/auth/sync', { preHandler: requireOrg() }, async (req, reply) => {
    const orgId = req.restaurantId;

    // Vérifier si le restaurant existe déjà
    const existing = await db.restaurant.findUnique({ where: { id: orgId } });
    if (existing) {
      if (existing.accountId && req.userId) {
        const accountMembership = await db.restaurantAccountMembership.findFirst({
          where: { accountId: existing.accountId },
        });
        if (!accountMembership) {
          let creator: string | undefined;
          try {
            const org = await clerkClient.organizations.getOrganization({
              organizationId: req.clerkOrganizationId!,
            });
            creator = org.createdBy;
          } catch {
            return reply.status(503).send({ error: 'OWNER_VERIFICATION_UNAVAILABLE' });
          }
          if (!creator || creator !== req.userId)
            return reply.status(403).send({ error: 'OWNER_VERIFICATION_REQUIRED' });
          const bootstrapped = await db.$transaction(async (tx) => {
            await lockAccountMemberships(tx, existing.accountId!);
            const any = await tx.restaurantAccountMembership.findFirst({
              where: { accountId: existing.accountId! },
            });
            if (any) return true;
            const transfer = await tx.reservationAuditLog.findFirst({
              where: {
                event: 'account_ownership_transferred',
                metadata: { path: ['accountId'], equals: existing.accountId! },
              },
              select: { id: true },
            });
            if (transfer) return false;
            await tx.restaurantAccountMembership.create({
              data: {
                accountId: existing.accountId!,
                restaurantId: null,
                clerkUserId: req.userId!,
                role: 'OWNER',
              },
            });
            return true;
          });
          if (!bootstrapped)
            return reply.status(403).send({ error: 'OWNER_VERIFICATION_REQUIRED' });
        }
      }
      return reply.send({ synced: true, restaurant: existing });
    }

    // Le premier propriétaire doit être le créateur vérifié de l'organisation.
    let orgName = 'Mon Restaurant';
    let orgSlug: string | undefined;
    try {
      const org = await clerkClient.organizations.getOrganization({
        organizationId: req.clerkOrganizationId ?? orgId,
      });
      if (!req.userId || !org.createdBy || org.createdBy !== req.userId) {
        return reply.status(403).send({ error: 'OWNER_VERIFICATION_REQUIRED' });
      }
      orgName = org.name || orgName;
      orgSlug = org.slug;
    } catch {
      return reply.status(503).send({ error: 'OWNER_VERIFICATION_UNAVAILABLE' });
    }

    // Le compte, son propriétaire initial et le premier établissement doivent
    // être créés dans la même transaction. Sinon un timeout ou une contrainte
    // concurrente peut laisser un compte sans site ou sans propriétaire.
    const { restaurant, reservation } = await db.$transaction(
      async (tx: Prisma.TransactionClient) => {
        // Le compte commercial est créé avant le premier établissement. Cette
        // relation additive permet au resolver multi-site de conserver l'ID Clerk
        // historique comme clé de rattachement sans changer les routes existantes.
        const account = await tx.restaurantAccount.upsert({
          where: { clerkOrganizationId: orgId },
          create: { clerkOrganizationId: orgId, name: orgName, subscriptionRequired: true },
          update: { name: orgName },
        });
        await lockAccountMemberships(tx, account.id);

        // Deux synchros simultanés de la même organisation (premier chargement du dashboard :
        // SyncOrganization et le provider d'onboarding appellent /api/auth/sync en parallèle) sont
        // sérialisés par le verrou ci-dessus. Le second arrive donc sur un établissement que le
        // premier vient de créer : c'est un doublon idempotent, pas une erreur. Sans cette relecture
        // il cassait plus bas sur la garde « Account already has memberships » et répondait 500.
        // La clé primaire de Restaurant est l'identifiant d'organisation Clerk, donc cette ligne est
        // par construction celle de ce compte.
        // tenant-scoping: global — relecture par clé primaire de l'organisation validée par
        // requireOrg, pas d'un identifiant fourni par le client.
        const racedRestaurant = await tx.restaurant.findUnique({ where: { id: orgId } });
        if (racedRestaurant) return { restaurant: racedRestaurant, reservation: null };

        if (req.userId) {
          const existingMembership = await tx.restaurantAccountMembership.findFirst({
            where: { accountId: account.id },
          });
          if (existingMembership) throw new Error('Account already has memberships');
          await tx.restaurantAccountMembership.create({
            data: {
              accountId: account.id,
              restaurantId: null,
              clerkUserId: req.userId,
              role: 'OWNER',
            },
          });
        }

        // Créer le restaurant dans PostgreSQL
        const createdRestaurant = await tx.restaurant.create({
          data: {
            id: orgId,
            accountId: account.id,
            isPrimary: true,
            siteStatus: 'ACTIVE',
            name: orgName,
            // Numéro provisoire conservé seulement si le pool est vide ou la vérification reste en attente.
            phoneNumber: `+000${orgSlug ?? orgId.slice(0, 8)}`,
            managerPhone: '',
            managerEmail: '',
            openingHours: {},
            plan: 'STARTER',
            provisioningStatus: 'PENDING',
          },
        });
        const reservation = await reserveLine(tx, createdRestaurant.id);
        return { restaurant: createdRestaurant, reservation };
      },
    );

    // Doublon d'un sync concurrent : l'établissement existait déjà, aucune ligne n'a été réservée et
    // rien n'a été enfilé. On répond comme le sync idempotent d'un établissement déjà présent.
    if (!reservation) {
      req.log.info({ orgId }, 'Concurrent sync absorbed: restaurant already created');
      return reply.send({ synced: true, restaurant });
    }

    if (reservation.reason === 'POOL_EMPTY') {
      await alertPhonePoolEmpty();
    } else if (reservation.line) {
      await activateReservedLine(restaurant.id);
      // Une ligne vient d'être consommée : le niveau du pool est alerté quel que soit le verdict
      // Telnyx (activée, en attente de vérification ou mise en quarantaine).
      await alertPoolLevel();
    }

    // reserveLine et activateReservedLine écrivent le numéro et le statut après la création :
    // relire la ligne pour que la réponse 201 décrive l'état réel et non l'instantané d'avant
    // l'attribution.
    // tenant-scoping: global — relecture par clé primaire de l'établissement créé dans la
    // transaction ci-dessus ; l'identifiant vient de requireOrg, pas d'un paramètre client.
    const syncedRestaurant = await db.restaurant.findUniqueOrThrow({
      where: { id: restaurant.id },
    });

    // Planifier le cycle de vie de l'inscription. Enfilage best-effort : une file indisponible ne
    // doit jamais faire échouer la création du restaurant. La bienvenue part tout de suite, la
    // relance « stalled » à J+3 ; le PATCH d'onboarding réarmera ensuite le bon type.
    try {
      await scheduleOnboardingJob(queues.onboarding, {
        restaurantId: restaurant.id,
        type: 'welcome',
        delayMs: 0,
      });
      await scheduleOnboardingJob(queues.onboarding, {
        restaurantId: restaurant.id,
        type: 'stalled',
        delayMs: 3 * 24 * 60 * 60 * 1000,
      });
    } catch (err) {
      req.log.warn({ err }, 'Failed to schedule onboarding emails');
    }

    // Planifier le rapport du soir
    try {
      await queues.eveningReport.upsertJobScheduler(
        `nightly-${restaurant.id}`,
        { pattern: '0 23 * * *', tz: 'Europe/Paris' },
        { name: 'nightly', data: { restaurantId: restaurant.id } },
      );
    } catch (err) {
      req.log.warn({ err }, 'Failed to schedule evening report');
    }

    req.log.info({ orgId, orgName }, 'Restaurant created from Clerk organization');
    return reply.status(201).send({ synced: true, restaurant: syncedRestaurant });
  });
}
