/**
 * Essai obligatoire pour les nouveaux établissements — vraies routes, vraie base PostgreSQL
 * jetable, Stripe et Clerk simulés. Aucune opération externe.
 *
 *   TRIAL_GATE_TEST_DATABASE_URL=postgresql://localhost/sokar_trial_gate_x \
 *     npx vitest run src/modules/billing/__tests__/trial-gate.postgres.integration.test.ts
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

vi.unmock('@prisma/client');

const fake = vi.hoisted(() => {
  const url = process.env.TRIAL_GATE_TEST_DATABASE_URL;
  if (url) {
    const target = new URL(url);
    if (
      !['localhost', '127.0.0.1'].includes(target.hostname) ||
      !/^\/sokar_trial_gate_[a-z0-9_]+$/.test(target.pathname)
    ) {
      throw new Error('Trial gate tests require a dedicated local database');
    }
    Object.assign(process.env, {
      DATABASE_URL: url,
      DATABASE_DIRECT_URL: url,
      CLERK_PUBLISHABLE_KEY: 'pk_test_fake',
      CLERK_SECRET_KEY: 'sk_test_fake',
      STRIPE_SECRET_KEY: 'sk_test_fake',
      STRIPE_PRICE_ESSENTIAL_MONTHLY: 'price_essential_m',
      STRIPE_PRICE_PRO_MONTHLY: 'price_pro_m',
      STRIPE_PRICE_PRO_ANNUAL: 'price_pro_a',
      TEST_BOOKING_ENABLED: 'true',
      TEST_BOOKING_SECRET: 'ab'.repeat(32),
      EXPERIENCES_ENABLED: 'true',
      EXPERIENCE_BOOKING_ENABLED: 'true',
      RESERVATION_MANAGEMENT_ENABLED: 'true',
      RESERVATION_MANAGEMENT_SECRET: 'cd'.repeat(32),
      RESERVATION_SELF_CANCELLATION_ENABLED: 'true',
      RESERVATION_SERVICE_TOKEN: 'ef'.repeat(32),
      DASHBOARD_URL: 'http://localhost:3000',
    });
    delete process.env.DEMO_RESTAURANT_ID;
    delete process.env.DEMO_STAGING;
  }
  // Stripe simulé : clients et abonnements en mémoire, clés d'idempotence comprises.
  return {
    url,
    mode: 'ok' as 'ok' | 'unavailable' | 'lost-response',
    customers: new Map<string, { id: string; email?: string }>(),
    subscriptions: [] as Array<Record<string, any>>,
    idempotency: new Map<string, any>(),
    creations: 0,
    checkouts: [] as Array<Record<string, any>>,
  };
});

vi.mock('stripe', () => {
  const once = <T>(key: string | undefined, make: () => T): T => {
    if (key && fake.idempotency.has(key)) return fake.idempotency.get(key) as T;
    const value = make();
    if (key) fake.idempotency.set(key, value);
    return value;
  };
  const up = () => {
    if (fake.mode === 'unavailable') throw new Error('Stripe unavailable');
  };
  class Stripe {
    billingPortal = {
      sessions: { create: async () => (up(), { url: 'https://billing.stripe.com/p/test' }) },
      configurations: {
        list: async () => (up(), { data: [] }),
        create: async () => (up(), { id: 'bpc_test' }),
      },
    };
    prices = { retrieve: async (id: string) => (up(), { id, product: `prod_${id}` }) };
    customers = {
      create: async (params: { email?: string }, options?: { idempotencyKey?: string }) => {
        up();
        return once(options?.idempotencyKey, () => {
          const customer = { id: `cus_${crypto.randomUUID()}`, email: params.email };
          fake.customers.set(customer.id, customer);
          return customer;
        });
      },
      retrieve: async (id: string) => (up(), fake.customers.get(id)),
      update: async (id: string) => (up(), fake.customers.get(id)),
    };
    subscriptions = {
      list: async ({ customer }: { customer: string }) => {
        up();
        return {
          data: fake.subscriptions.filter((s) => s.customer === customer),
          has_more: false,
        };
      },
      retrieve: async (id: string) => (up(), fake.subscriptions.find((s) => s.id === id)),
      create: async (params: Record<string, any>, options?: { idempotencyKey?: string }) => {
        up();
        const subscription = once(options?.idempotencyKey, () => {
          fake.creations += 1;
          const now = Math.floor(Date.now() / 1000);
          const created = {
            id: `sub_${crypto.randomUUID()}`,
            customer: params.customer,
            status: 'trialing',
            created: now,
            trial_start: now,
            trial_end: now + params.trial_period_days * 86400,
            current_period_end: now + params.trial_period_days * 86400,
            cancel_at_period_end: false,
            metadata: params.metadata,
            items: { data: [{ price: { id: params.items[0].price }, quantity: 1 }] },
          };
          fake.subscriptions.push(created);
          return created;
        });
        if (fake.mode === 'lost-response') throw new Error('socket hang up');
        return subscription;
      },
    };
    checkout = {
      sessions: {
        list: async () => (up(), { data: [], has_more: false }),
        create: async (params: Record<string, any>) => {
          up();
          fake.checkouts.push(params);
          const id = `cs_${crypto.randomUUID()}`;
          return { id, url: `https://checkout.stripe.com/${id}` };
        },
      },
    };
  }
  return { default: Stripe };
});

vi.mock('@clerk/fastify', () => ({
  clerkPlugin: async () => {},
  getAuth: (req: { headers: Record<string, string> }) => ({
    orgId: req.headers['x-org'],
    userId: req.headers['x-user'],
  }),
  clerkClient: {
    organizations: {
      getOrganization: async ({ organizationId }: { organizationId: string }) => ({
        name: 'Chez Essai',
        slug: organizationId,
        createdBy: `user-${organizationId}`,
      }),
    },
    users: {
      getUser: async () => ({ primaryEmailAddress: null, emailAddresses: [] }),
    },
  },
}));

describe.skipIf(!fake.url)('essai obligatoire (PostgreSQL)', () => {
  let app: FastifyInstance;
  let db: typeof import('../../../shared/db/client').db;

  beforeAll(async () => {
    db = (await import('../../../shared/db/client')).db;
    const { buildApp } = await import('../../../main');
    app = await buildApp();
    await app.ready();
  }, 60000);

  afterEach(() => {
    fake.mode = 'ok';
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  const call = (
    org: string,
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    payload?: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method,
      url,
      payload,
      headers: { 'x-org': org, 'x-user': `user-${org}`, ...headers },
    });

  const signUp = async () => {
    const org = `org_${randomUUID().replace(/-/g, '')}`;
    const res = await call(org, 'POST', '/api/auth/sync', {});
    expect(res.statusCode, res.body).toBeLessThan(300);
    return org;
  };

  const week = Object.fromEntries(
    ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => [
      day,
      { open: '12:00', close: '22:00' },
    ]),
  );

  /** Horaires, salle, règles et page publiée : ce que fait l'inscription avant la formule. */
  const completeSetup = async (restaurantId: string) => {
    const slug = `essai-${restaurantId.slice(-12)}`;
    await db.restaurant.update({
      where: { id: restaurantId },
      data: {
        openingHours: week,
        slug,
        publishedAt: new Date(),
        agenticOptIn: true,
      },
    });
    const settings = {
      connectPublished: true,
      mcpEnabled: true,
      maxPartySize: 8,
      minLeadTimeMinutes: 0,
      capacitySpecials: { serviceDurationMinutes: 90 },
    };
    await db.restaurantExposureSettings.upsert({
      where: { restaurantId },
      create: { restaurantId, ...settings },
      update: settings,
    });
    const plan =
      (await db.floorPlan.findFirst({ where: { restaurantId, isActive: true } })) ??
      (await db.floorPlan.create({ data: { restaurantId, name: 'Salle', isActive: true } }));
    await db.table.create({ data: { floorPlanId: plan.id, name: 'T1', capacity: 4 } });
    return slug;
  };

  const holdBody = () => ({
    date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
    time: '19:00',
    partySize: 2,
  });
  const hold = (slug: string) =>
    app.inject({ method: 'POST', url: `/public/r/${slug}/hold`, payload: holdBody() });

  const startTrial = (org: string) =>
    call(org, 'POST', '/billing/trial', { plan: 'pro', billing: 'monthly' });
  const checkout = (org: string) =>
    call(org, 'POST', '/billing/checkout-session', { plan: 'pro', billing: 'monthly' });
  const staffBooking = (org: string) => call(org, 'POST', '/reservations/staff', {});
  const status = async (org: string) => (await call(org, 'GET', '/billing/status')).json();
  const setSubscription = async (org: string, subscriptionStatus: string) => {
    const account = await db.restaurantAccount.findUniqueOrThrow({
      where: { clerkOrganizationId: org },
    });
    await db.restaurantAccountBilling.update({
      where: { accountId: account.id },
      data: { subscriptionStatus },
    });
    await db.restaurantBilling.updateMany({
      where: { restaurantId: org },
      data: { subscriptionStatus },
    });
  };

  it('inscription abandonnée puis reprise : aucun essai consommé, rien d’ouvert', async () => {
    const org = await signUp();
    const creations = fake.creations;
    // Reprise sur un autre appareil : même établissement, toujours sans essai.
    expect((await call(org, 'POST', '/api/auth/sync', {})).statusCode).toBeLessThan(300);

    expect(fake.creations).toBe(creations);
    expect(await status(org)).toMatchObject({
      subscriptionStatus: null,
      subscriptionRequired: true,
      accessClosed: true,
    });
    const refused = await staffBooking(org);
    expect(refused.statusCode, refused.body).toBe(402);
    expect(refused.json().error).toBe('SUBSCRIPTION_REQUIRED');
    // La configuration reste ouverte, la lecture aussi.
    expect((await call(org, 'PATCH', '/restaurant/onboarding', {})).statusCode).not.toBe(402);
    expect((await call(org, 'GET', '/restaurant/onboarding')).statusCode).toBe(200);
    // Aucun second établissement pour contourner.
    const site = await call(org, 'POST', '/restaurants/sites', { name: 'Bis' });
    expect(site.statusCode, site.body).toBe(402);
    expect(site.json().error).toBe('SUBSCRIPTION_REQUIRED');
  });

  it('l’essai ne démarre pas avant la configuration : aucun jour perdu', async () => {
    const org = await signUp();
    const creations = fake.creations;
    const res = await startTrial(org);
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().error).toBe('BILLING_SETUP_INCOMPLETE');
    expect(fake.creations).toBe(creations);
  });

  it('Checkout suit la même règle : pas d’essai avant la configuration', async () => {
    const org = await signUp();
    const sessions = fake.checkouts.length;
    const refused = await checkout(org);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json().error).toBe('BILLING_SETUP_INCOMPLETE');
    expect(fake.checkouts).toHaveLength(sessions);

    await completeSetup(org);
    const ready = await checkout(org);
    expect(ready.statusCode, ready.body).toBe(200);
    expect(fake.checkouts.at(-1)!.subscription_data.trial_period_days).toBe(14);
  });

  it('Checkout sans essai à donner : souscrire reste possible, configuration finie ou non', async () => {
    const org = await signUp();
    await completeSetup(org);
    expect((await startTrial(org)).statusCode).toBe(200);
    fake.subscriptions.at(-1)!.status = 'canceled';
    await setSubscription(org, 'canceled');
    await db.restaurant.update({ where: { id: org }, data: { openingHours: {} } });

    const again = await checkout(org);
    expect(again.statusCode, again.body).toBe(200);
    expect(fake.checkouts.at(-1)!.subscription_data.trial_period_days).toBeUndefined();
  });

  it('réservation publique et IA fermées sans essai, ouvertes dès l’essai', async () => {
    const org = await signUp();
    const slug = await completeSetup(org);

    expect((await hold(slug)).statusCode).toBe(404);
    const waiting = await app.inject({
      method: 'POST',
      url: `/public/r/${slug}/waiting-list`,
      payload: {
        ...holdBody(),
        customer: { firstName: 'A', lastName: 'B', phone: '+33612345678' },
      },
    });
    expect(waiting.statusCode, waiting.body).toBe(404);
    const { subscriptionAccessWhere } = await import('../subscription-access');
    const visible = () =>
      db.restaurant.count({ where: { id: org, AND: [subscriptionAccessWhere()] } });
    expect(await visible()).toBe(0);

    const trial = await startTrial(org);
    expect(trial.statusCode, trial.body).toBe(200);
    const days = (Date.parse(trial.json().trialEndsAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThanOrEqual(14);

    expect((await status(org)).accessClosed).toBe(false);
    const held = await hold(slug);
    expect(held.statusCode, held.body).toBeLessThan(300);
    expect(await visible()).toBe(1);
    expect((await staffBooking(org)).statusCode).not.toBe(402);
  });

  it('sans essai : la page publique reste, aucun créneau n’est montré aux clients', async () => {
    const org = await signUp();
    // Le lien de réservation test n'accepte qu'un identifiant UUID : un second établissement.
    const { accountId } = await db.restaurant.findUniqueOrThrow({ where: { id: org } });
    const { id: siteId } = await db.restaurant.create({
      data: {
        accountId,
        name: 'Second',
        phoneNumber: `audit-${randomUUID()}`,
        managerPhone: '',
        managerEmail: '',
        openingHours: {},
      },
    });
    const slug = await completeSetup(siteId);
    await db.restaurant.update({ where: { id: siteId }, data: { giftCardEnabled: true } });
    const { date } = holdBody();
    const startsAt = new Date(`${date}T18:00:00Z`);
    const experience = await db.experience.create({
      data: {
        restaurantId: siteId,
        key: 'menu',
        name: 'Menu du chef',
        durationMinutes: 90,
        priceCents: 5000,
        capacity: 4,
        status: 'ACTIVE',
        createdByHash: 'test',
      },
    });
    await db.experienceSession.create({
      data: {
        restaurantId: siteId,
        experienceId: experience.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 5_400_000),
      },
    });
    const giftCard = await db.giftCard.create({
      data: {
        restaurantId: siteId,
        amount: 50,
        remainingAmount: 50,
        suppernoteCommissionAmount: 0,
        stripePaymentStatus: 'succeeded',
      },
    });

    const get = async (url: string) => await app.inject({ method: 'GET', url });
    const views = async (token?: string) => {
      const test = token ? `&testBooking=${token}` : '';
      const query = `date=${date}&partySize=2${test}`;
      const page = (await get(`/public/r/${slug}`)).json();
      const gift = await app.inject({
        method: 'POST',
        url: `/public/gift-cards/${giftCard.code}/slots`,
        payload: {},
      });
      return {
        name: page.name,
        acceptsReservations: page.acceptsReservations,
        connectSlots: (await get(`/public/r/${slug}/availability?${query}`)).statusCode,
        bookSlots: (await get(`/restaurants/${siteId}/availability?${query}`)).statusCode,
        widget: (await get(`/public/widget/${slug}?x=1${test}`)).json().bookingEnabled,
        widgetById: (await get(`/restaurants/${siteId}/public?x=1${test}`)).json().bookingEnabled,
        experiences: (await get(`/public/r/${slug}/experiences`)).json().data.experiences.length,
        giftSlots: gift.json().slots.length > 0,
      };
    };
    const closed = {
      name: 'Second',
      acceptsReservations: false,
      connectSlots: 404,
      bookSlots: 404,
      widget: false,
      widgetById: false,
      experiences: 0,
      giftSlots: false,
    };
    const open = {
      name: 'Second',
      acceptsReservations: true,
      connectSlots: 200,
      bookSlots: 200,
      widget: true,
      widgetById: true,
      experiences: 1,
      giftSlots: true,
    };
    expect(await views()).toEqual(closed);
    // Un jeton de test invalide n'ouvre rien.
    // (le lien abîmé est refusé comme à la réservation).
    expect(await views('a'.repeat(27) + '.' + 'b'.repeat(43))).toEqual({
      ...closed,
      connectSlots: 403,
    });
    // Le restaurateur, lui, peut essayer son parcours avant de démarrer l'essai.
    const { issueTestBookingToken } = await import('../../connect/test-booking');
    expect(await views(issueTestBookingToken(siteId))).toMatchObject({
      connectSlots: 200,
      bookSlots: 200,
      widget: true,
      widgetById: true,
    });

    const trial = await call(org, 'POST', '/billing/trial', {}, { 'x-suppernote-site-id': siteId });
    expect(trial.statusCode, trial.body).toBe(200);
    // Ouvert dès l'essai, sans attendre l'expiration d'un cache.
    expect(await views()).toEqual(open);
  });

  it('IA, cartes cadeaux : rien de neuf sans abonnement', async () => {
    const org = await signUp();
    // Les outils IA n'acceptent qu'un identifiant UUID : un second établissement du compte.
    const { accountId } = await db.restaurant.findUniqueOrThrow({ where: { id: org } });
    const { id: siteId } = await db.restaurant.create({
      data: {
        accountId,
        name: 'Second',
        phoneNumber: `audit-${randomUUID()}`,
        managerPhone: '',
        managerEmail: '',
        openingHours: {},
      },
    });
    await completeSetup(siteId);
    await db.restaurant.update({ where: { id: siteId }, data: { giftCardEnabled: true } });
    const { McpToolRegistry } = await import('../../agentic-reservations/mcp/tools/registry');
    const { GiftCardCheckoutService } = await import('../../gift-cards/gift-card-checkout.service');
    const registry = new McpToolRegistry(db, {
      check: async () => ({ allowed: true }),
    } as never);
    const ai = () =>
      registry.createReservation(
        {
          restaurantId: siteId,
          partySize: 2,
          startsAt: `${holdBody().date}T19:00:00+01:00`,
          endsAt: `${holdBody().date}T20:30:00+01:00`,
          customerName: 'Alice',
          customerPhone: '+33612345678',
          idempotencyKey: randomUUID(),
          consents: { reservationProcessing: true },
        },
        {
          scopes: ['mcp:reserve'],
          clientId: 'test',
          actor: 'mcp:test',
          restaurantId: null,
        } as never,
      );
    const giftCard = () =>
      new GiftCardCheckoutService(db).purchase({
        restaurantId: siteId,
        amount: 50,
        idempotencyKey: randomUUID(),
      } as never);

    expect(await ai()).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    await expect(giftCard()).rejects.toThrow('Cartes cadeaux non disponibles');

    const trial = await call(org, 'POST', '/billing/trial', {}, { 'x-suppernote-site-id': siteId });
    expect(trial.statusCode, trial.body).toBe(200);
    expect(await ai()).not.toMatchObject({ code: 'NOT_FOUND' });
    await expect(giftCard()).rejects.not.toThrow('Cartes cadeaux non disponibles');
  });

  it('activation simultanée depuis deux appareils : un seul abonnement', async () => {
    const org = await signUp();
    await completeSetup(org);
    const creations = fake.creations;
    const [first, second] = await Promise.all([startTrial(org), startTrial(org)]);
    expect([first.statusCode, second.statusCode], `${first.body} ${second.body}`).toContain(200);
    expect(fake.creations).toBe(creations + 1);
  });

  it('Stripe indisponible puis réponse perdue : rien d’ouvert, puis un seul essai', async () => {
    const org = await signUp();
    await completeSetup(org);
    const creations = fake.creations;

    fake.mode = 'unavailable';
    expect((await startTrial(org)).statusCode).toBe(502);
    expect((await staffBooking(org)).statusCode).toBe(402);

    fake.mode = 'lost-response';
    expect((await startTrial(org)).statusCode).toBe(502);
    expect((await staffBooking(org)).statusCode).toBe(402);

    fake.mode = 'ok';
    const retried = await startTrial(org);
    expect(retried.statusCode, retried.body).toBe(200);
    expect(fake.creations).toBe(creations + 1);
    expect((await staffBooking(org)).statusCode).not.toBe(402);
  });

  it('essai consommé et terminé : lecture seule, pas de second essai', async () => {
    const org = await signUp();
    const slug = await completeSetup(org);
    expect((await startTrial(org)).statusCode).toBe(200);
    const subscription = fake.subscriptions.at(-1)!;
    subscription.status = 'canceled';
    await setSubscription(org, 'canceled');

    expect(await status(org)).toMatchObject({ suspended: true, accessClosed: true });
    expect((await staffBooking(org)).statusCode).toBe(402);
    expect((await hold(slug)).statusCode).toBe(404);
    expect((await call(org, 'GET', '/reservations')).statusCode).toBe(200);
    // Les réservations déjà prises restent gérables.
    const noShow = await call(org, 'POST', `/reservations/${randomUUID()}/no-show`, {});
    expect(noShow.statusCode).not.toBe(402);
    const again = await startTrial(org);
    expect(again.statusCode, again.body).toBe(409);
    expect(again.json().error).toBe('BILLING_TRIAL_ALREADY_USED');

    // Paiement en retard : Stripe relance, l'accès reste ouvert.
    await setSubscription(org, 'past_due');
    expect((await staffBooking(org)).statusCode).not.toBe(402);
  });

  const billingPatch = async (org: string, data: Record<string, unknown>) => {
    const account = await db.restaurantAccount.findUniqueOrThrow({
      where: { clerkOrganizationId: org },
    });
    await db.restaurantAccountBilling.update({ where: { accountId: account.id }, data });
    await db.restaurantBilling.updateMany({ where: { restaurantId: org }, data });
  };
  const slotsStatus = async (slug: string) =>
    (
      await app.inject({
        method: 'GET',
        url: `/public/r/${slug}/availability?date=${holdBody().date}&partySize=2`,
      })
    ).statusCode;
  const confirm = (slug: string, holdToken: string) =>
    app.inject({
      method: 'POST',
      url: `/public/r/${slug}/confirm`,
      payload: { holdToken, customer: { firstName: 'Alice', phone: '+33612345678' } },
    });
  const webhook = async (type: string, subscription: Record<string, any>) => {
    const { handleBillingWebhook } = await import('../billing.service');
    await handleBillingWebhook({
      id: `evt_${randomUUID()}`,
      type,
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      data: { object: subscription },
    } as never);
  };

  it('l’accès se ferme à l’échéance, même sans le signal de Stripe', async () => {
    const org = await signUp();
    const slug = await completeSetup(org);
    expect((await startTrial(org)).statusCode).toBe(200);
    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
    const { subscriptionAccessWhere } = await import('../subscription-access');
    const state = async () => ({
      accessClosed: (await status(org)).accessClosed,
      staff: (await staffBooking(org)).statusCode === 402,
      slots: await slotsStatus(slug),
      listed: await db.restaurant.count({ where: { id: org, AND: [subscriptionAccessWhere()] } }),
    });
    const open = { accessClosed: false, staff: false, slots: 200, listed: 1 };
    const closed = { accessClosed: true, staff: true, slots: 404, listed: 0 };

    // Un créneau retenu avant la fermeture ne devient pas une réservation après.
    const held = await hold(slug);
    expect(held.statusCode, held.body).toBeLessThan(300);

    // Fin d'essai : un jour de marge pour la confirmation de Stripe, puis fermé.
    await billingPatch(org, { subscriptionCurrentPeriodEnd: inDays(-0.5) });
    expect(await state()).toEqual(open);
    await billingPatch(org, { subscriptionCurrentPeriodEnd: inDays(-1.5) });
    expect(await state()).toEqual(closed);
    const late = await confirm(slug, held.json().holdToken);
    expect(late.statusCode, late.body).toBe(404);
    const legacy = await app.inject({
      method: 'POST',
      url: '/reservations',
      headers: { 'x-suppernote-reservation-token': process.env.RESERVATION_SERVICE_TOKEN! },
      payload: {
        restaurantId: org,
        reservedAt: `${holdBody().date}T18:00:00.000Z`,
        partySize: 2,
        customerName: 'Alice',
        customerPhone: '+33612345678',
      },
    });
    expect(legacy.statusCode, legacy.body).toBe(402);

    // Résiliation programmée : ouvert jusqu'à la date, fermé dès qu'elle est passée.
    const canceling = { subscriptionStatus: 'active', subscriptionCancelAtPeriodEnd: true };
    await billingPatch(org, { ...canceling, subscriptionCurrentPeriodEnd: inDays(1) });
    expect(await state()).toEqual(open);
    await billingPatch(org, { ...canceling, subscriptionCurrentPeriodEnd: inDays(-0.01) });
    expect(await state()).toEqual(closed);

    // Renouvellement dont le signal tarde : un abonnement actif reste ouvert.
    await billingPatch(org, {
      subscriptionCancelAtPeriodEnd: false,
      subscriptionCurrentPeriodEnd: inDays(-3),
    });
    expect(await state()).toEqual(open);
  });

  it('résiliation : réservations conservées et gérables, réactivation simple', async () => {
    const org = await signUp();
    const slug = await completeSetup(org);
    expect((await startTrial(org)).statusCode).toBe(200);
    const subscription = fake.subscriptions.at(-1)!;
    const held = await hold(slug);
    const booked = await confirm(slug, held.json().holdToken);
    expect(booked.statusCode, booked.body).toBeLessThan(300);
    const reservations = () => db.reservation.findMany({ where: { restaurantId: org } });
    const [reservation] = await reservations();

    subscription.status = 'canceled';
    await webhook('customer.subscription.deleted', subscription);
    expect((await status(org)).accessClosed).toBe(true);

    // Rien de perdu, et le restaurateur garde la main sur ce qui est pris.
    expect(await reservations()).toHaveLength(1);
    const list = await call(org, 'GET', '/reservations');
    expect(list.body).toContain(reservation.id);

    // Le client gère toujours sa réservation depuis son lien.
    const { reservationManagementUrl } = await import('../../reservations/reservation-management');
    const token = reservationManagementUrl(reservation)!.split('#')[1]!;
    const manage = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/public/reservation-management',
        payload: { token, ...payload },
      });
    const view = await manage({ action: 'view' });
    expect(view.statusCode, view.body).toBe(200);
    const cancelled = await manage({
      action: 'cancel',
      confirmed: true,
      confirmationToken: view.json().cancellation.confirmationToken,
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect((await reservations())[0]!.status).toBe('CANCELLED');

    // Facturation accessible, nouvelle souscription sans second essai.
    const portal = await call(org, 'POST', '/billing/portal-session', {});
    expect(portal.statusCode, portal.body).toBe(200);
    const again = await checkout(org);
    expect(again.statusCode, again.body).toBe(200);
    expect(fake.checkouts.at(-1)!.subscription_data.trial_period_days).toBeUndefined();

    const now = Math.floor(Date.now() / 1000);
    const renewed = {
      ...subscription,
      id: `sub_${randomUUID()}`,
      status: 'active',
      created: now + 1,
      trial_start: null,
      trial_end: null,
      current_period_end: now + 30 * 86400,
    };
    fake.subscriptions.push(renewed);
    await webhook('customer.subscription.created', renewed);
    expect((await status(org)).accessClosed).toBe(false);
    expect(await slotsStatus(slug)).toBe(200);
  });

  it('plusieurs établissements : les droits suivent le compte', async () => {
    const org = await signUp();
    await completeSetup(org);
    const { accountId } = await db.restaurant.findUniqueOrThrow({ where: { id: org } });
    const other = await db.restaurant.create({
      data: {
        accountId,
        name: 'Second',
        phoneNumber: `audit-${randomUUID()}`,
        managerPhone: '',
        managerEmail: '',
        openingHours: {},
      },
    });
    const onOther = () =>
      call(org, 'POST', '/reservations/staff', {}, { 'x-suppernote-site-id': other.id });

    expect((await onOther()).statusCode).toBe(402);
    expect((await startTrial(org)).statusCode).toBe(200);
    expect((await onOther()).statusCode).not.toBe(402);
    const second = await call(
      org,
      'POST',
      '/billing/trial',
      {},
      {
        'x-suppernote-site-id': other.id,
      },
    );
    expect(second.statusCode, second.body).toBe(409);
    expect(fake.subscriptions.filter((s) => s.metadata.accountId === accountId)).toHaveLength(1);
  });

  it('compte existant sans abonnement (pilote, historique) : rien ne change', async () => {
    const tag = `org_${randomUUID().replace(/-/g, '')}`;
    const account = await db.restaurantAccount.create({
      data: { clerkOrganizationId: tag, name: 'Pilote' },
    });
    await db.restaurant.create({
      data: {
        id: tag,
        accountId: account.id,
        isPrimary: true,
        name: 'Pilote',
        phoneNumber: `audit-${tag}`,
        managerPhone: '',
        managerEmail: '',
        openingHours: {},
      },
    });
    await db.restaurantAccountMembership.create({
      data: { accountId: account.id, clerkUserId: `user-${tag}`, role: 'OWNER' },
    });
    const slug = await completeSetup(tag);

    expect(await status(tag)).toMatchObject({
      subscriptionRequired: false,
      accessClosed: false,
      suspended: false,
    });
    expect((await staffBooking(tag)).statusCode).not.toBe(402);
    expect((await hold(slug)).statusCode).toBeLessThan(300);
  });
});
