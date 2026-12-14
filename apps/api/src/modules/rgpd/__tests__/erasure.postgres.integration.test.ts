import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import {
  S3Client,
  GetBucketVersioningCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
vi.unmock('@prisma/client');
import { db } from '../../../shared/db/client';
import { redisCache } from '../../../shared/redis/client';
import { retainVoiceTranscripts } from '../transcript-retention';
import { attachBookingEmail } from '../../customers/booking-email';
import * as recordings from '../../voice/call-recording.service';
import { ErasureService } from '../erasure.service';
import { ConsentService } from '../consent.service';
import { IdentityVerificationService } from '../identity-verification.service';
import { rgpdRoutes } from '../rgpd.routes';
import type { ExportPayload } from '../export.service';

const url = vi.hoisted(() => {
  const url = process.env.RGPD_ERASURE_TEST_DATABASE_URL;
  if (!url) return;
  const target = new URL(url);
  if (
    !['localhost', '127.0.0.1'].includes(target.hostname) ||
    !/^\/sokar_rgpd_erasure_[a-z0-9_]+$/.test(target.pathname)
  ) {
    throw new Error('RGPD erasure tests require a dedicated local database');
  }
  return url;
});

vi.mock('../../../shared/db/client', async () => {
  const { PrismaClient } = await vi.importActual<typeof import('@prisma/client')>('@prisma/client');
  return {
    db: new PrismaClient({
      datasources: { db: { url: url ?? 'postgresql://localhost/sokar_rgpd_erasure_unused' } },
    }),
  };
});

describe.skipIf(!url)('RGPD erasure on PostgreSQL', () => {
  const app = Fastify().register(rgpdRoutes);
  const verification = new IdentityVerificationService(db, redisCache);
  beforeEach(() => {
    vi.stubEnv('VERIFICATION_TOKEN_SECRET', randomBytes(32).toString('hex'));
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', randomBytes(32).toString('hex'));
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    await app.close();
    await db.$disconnect();
  });

  const erase = (subject: string, token: string) =>
    app.inject({
      method: 'POST',
      url: '/api/rgpd/erase',
      headers: { 'x-identity-token': token },
      payload: { subject },
    });

  function verifiedContact(restaurantId: string, phone: string, emailNormalized: string) {
    return db.customer.create({
      data: {
        restaurantId,
        phone,
        emailNormalized,
        identities: {
          create: {
            restaurantId,
            type: 'EMAIL',
            source: 'TEST',
            value: emailNormalized,
            normalizedValue: emailNormalized,
            verifiedAt: new Date(),
          },
        },
      },
    });
  }

  describe('gift-card export through the verified HTTP route', () => {
    const purchasedAt = new Date('2026-10-25T18:00:00Z');
    const expiresAt = new Date('2027-10-25T18:00:00Z');

    const restaurant = () =>
      db.restaurant.create({
        data: {
          name: 'Restaurant de test RGPD',
          managerPhone: '',
          managerEmail: '',
          phoneNumber: randomUUID(),
          openingHours: {},
        },
      });

    async function giftCard(restaurantId: string, senderPhone: string, recipientPhone: string) {
      return db.giftCard.create({
        data: {
          restaurantId,
          amount: 50.5,
          remainingAmount: 37.25,
          suppernoteCommissionAmount: 2,
          purchasedAt,
          expiresAt,
          occasion: 'Anniversaire',
          message: 'Bon dîner !',
          senderName: 'Expéditeur fictif',
          senderEmail: 'sender@example.invalid',
          senderPhone,
          recipientName: 'Destinataire fictif',
          recipientEmail: 'recipient@example.invalid',
          recipientPhone,
          shortCode: randomUUID(),
          stripePaymentIntentId: randomUUID(),
          customImageUrl: 'https://example.invalid/photo',
          packSnapshot: { name: 'Pack de test' },
        },
      });
    }

    async function exportFor(subject: string) {
      const token = await verification.generateVerificationToken(subject, 'export');
      const response = await app.inject({
        method: 'POST',
        url: '/api/rgpd/export',
        headers: { 'x-identity-token': token },
        payload: { subject },
      });
      expect(response.statusCode).toBe(200);
      expect(response.body).not.toMatch(
        /"(?:code|shortCode|stripePaymentIntentId|stripeAccountId|commissionRate|suppernoteCommissionAmount|packSnapshot|customImageUrl|payloadHash|accessTokenHash)"\s*:/,
      );
      return response.json<ExportPayload>();
    }

    it('exports sent cards for a gift-only subject and cards linked to their CRM profile', async () => {
      const venue = await restaurant();
      const subject = '+33639984151';
      const card = await giftCard(venue.id, '0639984151', '+33639984152');
      const result = await exportFor(subject);
      expect(result.reservations).toEqual([]);
      expect(result.crmProfiles).toEqual([]);
      expect(result.giftCardsReceived).toEqual([]);
      expect(result.giftCardsSent).toEqual([
        {
          id: card.id,
          restaurantId: venue.id,
          restaurantName: venue.name,
          amount: 50.5,
          remainingAmount: 37.25,
          currency: 'EUR',
          status: 'ACTIVE',
          purchasedAt: purchasedAt.toISOString(),
          expiresAt: expiresAt.toISOString(),
          occasion: card.occasion,
          message: card.message,
          senderName: card.senderName,
          senderEmail: card.senderEmail,
          senderPhone: card.senderPhone,
        },
      ]);
      const serialized = JSON.stringify(result);
      for (const value of [card.code, card.shortCode, card.recipientEmail, card.recipientPhone]) {
        expect(serialized).not.toContain(value);
      }
      const receivedByOther = await exportFor('+33639984152');
      expect(receivedByOther.giftCardsSent).toEqual([]);
      expect(receivedByOther.giftCardsReceived).toMatchObject([
        { id: card.id, recipientEmail: card.recipientEmail },
      ]);
      expect(JSON.stringify(receivedByOther)).not.toContain(card.senderEmail);

      const profile = await db.customer.create({
        data: { restaurantId: venue.id, phone: subject },
      });
      await db.giftCard.update({
        where: { id: card.id },
        data: { senderPhone: null, customerId: profile.id },
      });
      expect((await exportFor(subject)).giftCardsSent).toMatchObject([
        { id: card.id, senderName: card.senderName, senderPhone: null },
      ]);
    });

    it.each([false, true])(
      'isolates a shared booking email across restaurants (verified locally: %s)',
      async (verified) => {
        const [venue, otherVenue] = await Promise.all([restaurant(), restaurant()]);
        const subject = '+33639984321';
        const otherPhone = '+33639984322';
        const email = `shared-${randomUUID()}@example.invalid`;
        const [customer, otherCustomer] = await Promise.all([
          db.customer.create({ data: { restaurantId: venue.id, phone: subject } }),
          db.customer.create({
            data: { restaurantId: otherVenue.id, phone: otherPhone, emailNormalized: email },
          }),
        ]);
        await db.reservation.create({
          data: {
            restaurantId: venue.id,
            customerId: customer.id,
            reservedAt: purchasedAt,
            channel: 'WEB',
            partySize: 2,
            customerName: 'Convive fictif',
            customerPhone: subject,
            customerEmail: email,
          },
        });
        expect(
          await attachBookingEmail({
            restaurantId: venue.id,
            customerId: customer.id,
            email,
            source: 'RESERVATION',
          }),
        ).toBe('OK');
        expect(
          await db.customerIdentity.findFirst({
            where: { customerId: customer.id, restaurantId: venue.id, type: 'EMAIL' },
          }),
        ).toMatchObject({ normalizedValue: email, source: 'RESERVATION', verifiedAt: null });

        if (verified) {
          await db.customerIdentity.updateMany({
            where: { customerId: customer.id, restaurantId: venue.id, type: 'EMAIL' },
            data: { verifiedAt: new Date() },
          });
        }

        const card = await giftCard(otherVenue.id, otherPhone, '+33639984323');
        await db.giftCard.update({
          where: { id: card.id },
          data: { customerId: otherCustomer.id, senderEmail: email, recipientEmail: email },
        });
        const contribution = await db.giftCardContribution.create({
          data: {
            giftCardId: card.id,
            contributorEmail: email,
            contributorName: 'Contributeur fictif',
            amount: 10,
            message: 'Participation fictive',
          },
        });
        const createCheckout = (
          restaurantId: string,
          giftCardId: string | null,
          recipientEmail: string,
        ) =>
          db.giftCardCheckout.create({
            data: {
              restaurantId,
              giftCardId,
              kind: 'PURCHASE',
              status: 'PENDING',
              stripeAccountId: 'fixture-account',
              amountCents: 5000,
              commissionRate: 0.1,
              payloadHash: randomUUID(),
              accessTokenHash: randomUUID(),
              idempotencyKey: randomUUID(),
              payload: { senderEmail: email, recipientEmail, message: 'En cours' },
            },
          });
        const checkout = await createCheckout(otherVenue.id, card.id, email);
        const openCheckout = await createCheckout(otherVenue.id, null, email);
        const own = await giftCard(otherVenue.id, subject, '+33639984324');

        const localCard = await giftCard(venue.id, '+33639984325', '+33639984326');
        await db.giftCard.update({
          where: { id: localCard.id },
          data: { senderEmail: email.toUpperCase(), senderPhone: null },
        });

        const localOtherPhone = '+33639984327';
        const localOther = await db.customer.create({
          data: { restaurantId: venue.id, phone: localOtherPhone },
        });
        const localOtherCard = await giftCard(venue.id, localOtherPhone, '+33639984328');
        await db.giftCard.update({
          where: { id: localOtherCard.id },
          data: { customerId: localOther.id, senderEmail: email, senderPhone: null },
        });
        const localContribution = await db.giftCardContribution.create({
          data: {
            giftCardId: localCard.id,
            contributorEmail: email,
            amount: 10,
            message: 'Participation locale',
          },
        });
        const recipientEmail = 'recipient@example.invalid';
        const ownCheckout = await createCheckout(venue.id, localCard.id, recipientEmail);
        const localOtherCheckout = await createCheckout(
          venue.id,
          localOtherCard.id,
          recipientEmail,
        );

        const payload = await exportFor(subject);
        expect
          .soft(payload.giftCardsSent.map(({ id }) => id))
          .toEqual(expect.arrayContaining(verified ? [own.id, localCard.id] : [own.id]));
        expect.soft(payload.giftCardsSent).toHaveLength(verified ? 2 : 1);
        expect.soft(payload.giftCardsReceived).toEqual([]);
        expect
          .soft(payload.giftCardContributions.map(({ id }) => id))
          .toEqual(verified ? [localContribution.id] : []);
        expect
          .soft(payload.giftCardCheckouts.map(({ id }) => id))
          .toEqual(verified ? [ownCheckout.id] : []);

        const token = await verification.generateVerificationToken(subject, 'erase');
        expect((await erase(subject, token)).statusCode).toBe(200);
        expect(await db.giftCard.findUnique({ where: { id: own.id } })).toMatchObject({
          senderPhone: null,
          message: null,
        });
        expect.soft(await db.giftCard.findUnique({ where: { id: localCard.id } })).toMatchObject({
          senderEmail: verified ? null : email.toUpperCase(),
        });
        expect
          .soft(await db.giftCard.findUnique({ where: { id: localOtherCard.id } }))
          .toMatchObject({
            customerId: localOther.id,
            senderEmail: email,
            message: localOtherCard.message,
          });
        expect
          .soft(await db.giftCardContribution.findUnique({ where: { id: localContribution.id } }))
          .toMatchObject({
            contributorEmail: verified ? null : email,
          });
        for (const row of [ownCheckout, localOtherCheckout, checkout, openCheckout]) {
          const saved = await db.giftCardCheckout.findUniqueOrThrow({ where: { id: row.id } });
          expect
            .soft(saved.payload)
            .toEqual(verified && row === ownCheckout ? { recipientEmail } : row.payload);
        }
        expect.soft(await db.giftCard.findUnique({ where: { id: card.id } })).toMatchObject({
          customerId: otherCustomer.id,
          senderPhone: otherPhone,
          senderEmail: email,
          recipientPhone: card.recipientPhone,
          recipientEmail: email,
          message: card.message,
          remainingAmount: card.remainingAmount,
        });
        expect
          .soft(await db.giftCardContribution.findUnique({ where: { id: contribution.id } }))
          .toMatchObject({
            contributorEmail: email,
            message: contribution.message,
          });
      },
    );

    it('exports received cards with only the recipient contact and the card details', async () => {
      const venue = await restaurant();
      const card = await giftCard(venue.id, '+33639984153', '0639984154');
      const result = await exportFor('+33639984154');
      expect(result.giftCardsSent).toEqual([]);
      expect(result.giftCardsReceived).toEqual([
        {
          id: card.id,
          restaurantId: venue.id,
          restaurantName: venue.name,
          amount: 50.5,
          remainingAmount: 37.25,
          currency: 'EUR',
          status: 'ACTIVE',
          purchasedAt: purchasedAt.toISOString(),
          expiresAt: expiresAt.toISOString(),
          occasion: card.occasion,
          message: card.message,
          recipientName: card.recipientName,
          recipientEmail: card.recipientEmail,
          recipientPhone: card.recipientPhone,
        },
      ]);
      expect(JSON.stringify(result)).not.toContain(card.senderEmail);
      expect(JSON.stringify(result)).not.toContain(card.senderPhone);

      const email = 'gift_recipient%fixture@example.invalid';
      await verifiedContact(venue.id, '+33639984154', email);
      await db.giftCard.update({
        where: { id: card.id },
        data: { recipientPhone: null, recipientEmail: email.toUpperCase() },
      });
      const emailOnly = await giftCard(venue.id, '+33639984554', '+33639984555');
      await db.giftCard.update({
        where: { id: emailOnly.id },
        data: { recipientPhone: null, recipientEmail: 'giftxrecipientqfixture@example.invalid' },
      });
      expect((await exportFor('+33639984154')).giftCardsReceived.map(({ id }) => id)).toEqual([
        card.id,
      ]);
    });

    it('exports only the subject’s contributions despite differences in email case', async () => {
      const venue = await restaurant();
      const subject = '+33639984155';
      const email = 'contribution_owner@example.invalid';
      await verifiedContact(venue.id, subject, email);
      const card = await giftCard(venue.id, '+33639984156', '+33639984157');
      const details = {
        giftCardId: card.id,
        contributorName: 'Contributeur fictif',
        amount: 15,
        contributedAt: purchasedAt,
        isPublicName: false,
        message: 'Une participation',
      };
      const own = await db.giftCardContribution.create({
        data: {
          ...details,
          contributorEmail: email.toUpperCase(),
          stripePaymentIntentId: randomUUID(),
        },
      });
      await db.giftCardContribution.create({
        data: { ...details, contributorEmail: email.replace('_', 'x') },
      });
      const result = await exportFor(subject);
      expect(result.giftCardsSent).toEqual([]);
      expect(result.giftCardsReceived).toEqual([]);
      expect(result.giftCardContributions).toEqual([
        { ...details, id: own.id, contributedAt: purchasedAt.toISOString() },
      ]);
    });

    it('matches checkouts by payload and exposes only the identity and fields for the matched role', async () => {
      const venue = await restaurant();
      const senderPhone = '+33639984158';
      const recipientPhone = '+33639984159';
      const senderEmail = 'checkout_sender@example.invalid';
      const recipientEmail = 'checkout_recipient@example.invalid';
      await Promise.all([
        verifiedContact(venue.id, senderPhone, senderEmail),
        verifiedContact(venue.id, recipientPhone, recipientEmail),
      ]);
      const card = await giftCard(venue.id, senderPhone, recipientPhone);
      const checkout = (payload: Record<string, string | boolean>, kind = 'PURCHASE') =>
        db.giftCardCheckout.create({
          data: {
            restaurantId: venue.id,
            giftCardId: card.id,
            kind,
            status: 'FULFILLED',
            amountCents: 5000,
            commissionRate: 0.1,
            stripeAccountId: 'fixture-account',
            stripePaymentIntentId: randomUUID(),
            payloadHash: randomUUID(),
            accessTokenHash: randomUUID(),
            idempotencyKey: randomUUID(),
            createdAt: purchasedAt,
            payload: {
              ...payload,
              code: card.code,
              shortCode: card.shortCode,
              customImageUrl: 'https://example.invalid/fixture',
            },
          },
        });
      const purchase = await checkout({
        senderName: 'Acheteur fictif',
        senderEmail: senderEmail.toUpperCase(),
        recipientName: 'Bénéficiaire fictif',
        recipientEmail: recipientEmail.toUpperCase(),
        message: 'Message de l’acheteur',
      });
      const contribution = await checkout(
        {
          contributorName: 'Participant fictif',
          contributorEmail: recipientEmail,
          message: 'Message du contributeur',
          isPublicName: false,
        },
        'CONTRIBUTION',
      );
      const creator = await checkout({ creatorEmail: senderEmail, creatorName: 'Créateur fictif' });
      await checkout({ senderEmail: senderEmail.replace('_', 'x') });

      const [sender, recipient] = await Promise.all([
        exportFor(senderPhone),
        exportFor(recipientPhone),
      ]);
      const expectedCheckout = (
        id: string,
        kind: string,
        payload: Record<string, string | boolean>,
      ) => ({
        id,
        kind,
        status: 'FULFILLED',
        amountCents: 5000,
        currency: 'eur',
        createdAt: purchasedAt.toISOString(),
        payload,
      });
      expect(sender.giftCardCheckouts).toHaveLength(2);
      expect(sender.giftCardCheckouts).toEqual(
        expect.arrayContaining([
          expectedCheckout(purchase.id, 'PURCHASE', {
            senderEmail: senderEmail.toUpperCase(),
            senderName: 'Acheteur fictif',
            message: 'Message de l’acheteur',
          }),
          expectedCheckout(creator.id, 'PURCHASE', {
            creatorEmail: senderEmail,
            creatorName: 'Créateur fictif',
          }),
        ]),
      );
      expect(recipient.giftCardCheckouts).toHaveLength(2);
      expect(recipient.giftCardCheckouts).toEqual(
        expect.arrayContaining([
          expectedCheckout(purchase.id, 'PURCHASE', {
            recipientEmail: recipientEmail.toUpperCase(),
            recipientName: 'Bénéficiaire fictif',
          }),
          expectedCheckout(contribution.id, 'CONTRIBUTION', {
            contributorName: 'Participant fictif',
            contributorEmail: recipientEmail,
            message: 'Message du contributeur',
            isPublicName: false,
          }),
        ]),
      );
      for (const result of [sender, recipient]) {
        const serialized = JSON.stringify(result);
        for (const secret of [
          card.code,
          card.shortCode,
          purchase.stripePaymentIntentId,
          purchase.accessTokenHash,
        ]) {
          expect(serialized).not.toContain(secret);
        }
      }
    });
  });

  it('rolls back reservations when anonymizing a message fails, then detaches experience reservation', async () => {
    const tag = randomUUID();
    const phone = `synthetic-${tag}`;
    const restaurant = await db.restaurant.create({
      data: {
        name: 'RGPD audit',
        managerPhone: '',
        managerEmail: '',
        phoneNumber: `audit-${tag}`,
        openingHours: {},
      },
    });
    const reservation = await db.reservation.create({
      data: {
        restaurantId: restaurant.id,
        reservedAt: new Date(),
        partySize: 2,
        customerName: 'Synthetic',
        customerPhone: phone,
      },
    });
    const experience = await db.experience.create({
      data: {
        restaurantId: restaurant.id,
        key: `rgpd-${tag}`,
        name: 'Audit',
        durationMinutes: 60,
        priceCents: 100,
        capacity: 5,
        createdByHash: 'audit',
      },
    });
    const session = await db.experienceSession.create({
      data: {
        restaurantId: restaurant.id,
        experienceId: experience.id,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 3600000),
      },
    });
    const booking = await db.experienceReservation.create({
      data: {
        restaurantId: restaurant.id,
        experienceId: experience.id,
        sessionId: session.id,
        reservationId: reservation.id,
        customerName: 'Synthetic',
        customerPhone: phone,
        customerEmail: 'synthetic@example.invalid',
        unitPriceCents: 100,
        totalPriceCents: 100,
        createdByHash: 'audit',
      },
    });
    await db.message.create({
      data: {
        restaurantId: restaurant.id,
        customerName: 'Synthetic',
        customerPhone: phone,
        content: 'synthetic',
      },
    });
    await db.$executeRawUnsafe(
      "CREATE OR REPLACE FUNCTION rgpd_audit_fail_message() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'rgpd audit failure'; END $$",
    );
    await db.$executeRawUnsafe(
      'CREATE TRIGGER rgpd_audit_fail BEFORE UPDATE ON messages FOR EACH ROW EXECUTE FUNCTION rgpd_audit_fail_message()',
    );
    const service = new ErasureService(db);
    const verificationJti = randomUUID();
    const request = { subject: phone, reason: 'audit', actor: 'test', verificationJti };
    await expect(service.eraseSubject(request)).rejects.toThrow();
    expect(await db.signedTokenUsage.findUnique({ where: { jti: verificationJti } })).toBeNull();
    expect(
      (await db.reservation.findUniqueOrThrow({ where: { id: reservation.id } })).customerPhone,
    ).toBe(phone);
    expect(
      (await db.experienceReservation.findUniqueOrThrow({ where: { id: booking.id } }))
        .reservationId,
    ).toBe(reservation.id);
    await db.$executeRawUnsafe('DROP TRIGGER rgpd_audit_fail ON messages');
    await service.eraseSubject(request);
    expect(
      await db.signedTokenUsage.findUnique({ where: { jti: verificationJti } }),
    ).not.toBeNull();
    expect(
      await db.experienceReservation.findUniqueOrThrow({ where: { id: booking.id } }),
    ).toMatchObject({
      reservationId: null,
      customerId: null,
    });
  });
  it('consumes a single token once when erasures run concurrently', async () => {
    const tag = randomUUID();
    const subject = `synthetic-${tag}`;
    const restaurant = await db.restaurant.create({
      data: {
        name: 'RGPD audit',
        managerPhone: '',
        managerEmail: '',
        phoneNumber: `audit-${tag}`,
        openingHours: {},
      },
    });
    await db.reservation.create({
      data: {
        restaurantId: restaurant.id,
        reservedAt: new Date(),
        partySize: 2,
        customerName: 'Synthetic',
        customerPhone: subject,
      },
    });
    await db.customerConsent.create({
      data: {
        restaurantId: restaurant.id,
        subjectHash: ConsentService.hashSubject(subject),
        channel: 'WEB',
        context: 'audit',
        reservationProcessing: true,
        transactionalSms: false,
        transactionalEmail: false,
        marketingOptIn: false,
        privacyPolicyVersion: 'audit',
        consentedAt: new Date(),
      },
    });
    const token = await verification.generateVerificationToken(subject, 'erase');
    const responses = await Promise.all([erase(subject, token), erase(subject, token)]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 401]);
    expect(responses.find((response) => response.statusCode === 401)?.json().code).toBe('EXPIRED');
    expect(await db.signedTokenUsage.count({ where: { subject, intent: 'erase' } })).toBe(1);
  });
  it('replies 503 and rolls back erasure and token use when the register write fails', async () => {
    const tag = randomUUID();
    const phone = '+33612345678';
    const restaurant = await db.restaurant.create({
      data: {
        name: 'RGPD opt-out test',
        managerPhone: '',
        managerEmail: '',
        phoneNumber: tag,
        openingHours: {},
      },
    });
    const customer = await db.customer.create({
      data: { restaurantId: restaurant.id, phone, emailNormalized: 'register@example.invalid' },
    });
    await db.marketingPermission.create({
      data: {
        restaurantId: restaurant.id,
        customerId: customer.id,
        channel: 'SMS',
        status: 'OPTED_OUT',
        source: 'TEST',
        withdrawnAt: new Date(),
      },
    });
    await db.marketingSuppression.create({
      data: {
        restaurantId: restaurant.id,
        customerId: customer.id,
        channel: 'EMAIL',
        reason: 'COMPLAINED',
        source: 'TEST',
      },
    });
    const token = await verification.generateVerificationToken(phone, 'erase');
    const { jti } = await verification.verifyVerificationToken(token, 'erase', true);
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', '');
    const missingKey = await erase(phone, token);
    expect(missingKey.statusCode).toBe(503);
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', randomBytes(32).toString('hex'));
    await db.$executeRawUnsafe(
      "CREATE FUNCTION rgpd_fail_register() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic registry write failure'; END $$",
    );
    await db.$executeRawUnsafe(
      "CREATE TRIGGER rgpd_fail_register BEFORE INSERT ON marketing_opt_outs FOR EACH ROW WHEN (NEW.channel = 'SMS') EXECUTE FUNCTION rgpd_fail_register()",
    );
    try {
      const failure = await erase(phone, token);
      expect(failure.statusCode).toBe(503);
      expect(failure.json().code).toBe('MARKETING_OPTOUT_REGISTER_UNAVAILABLE');
      expect(await db.signedTokenUsage.findUnique({ where: { jti } })).toBeNull();
      expect(await db.customer.findUniqueOrThrow({ where: { id: customer.id } })).toMatchObject({
        phone,
        archivedAt: null,
      });
      expect(await db.marketingOptOut.count({ where: { restaurantId: restaurant.id } })).toBe(0);
      expect(await db.marketingPermission.count({ where: { customerId: customer.id } })).toBe(1);
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER rgpd_fail_register ON marketing_opt_outs');
      await db.$executeRawUnsafe('DROP FUNCTION rgpd_fail_register()');
    }
    expect((await erase(phone, token)).statusCode).toBe(200);
    expect(
      await db.marketingOptOut.count({ where: { restaurantId: restaurant.id, channel: 'SMS' } }),
    ).toBe(1);
    expect(
      await db.marketingOptOut.count({ where: { restaurantId: restaurant.id, channel: 'EMAIL' } }),
    ).toBe(1);
    const recreated = await db.customer.create({ data: { restaurantId: restaurant.id, phone } });
    expect(recreated.id).not.toBe(customer.id);
  });

  it('matches exact checkout e-mails regardless of case, across all four payload fields', async () => {
    const tag = randomUUID();
    const phone = `synthetic-${tag}`;
    const email = `fixture_${tag}@example.invalid`;
    const restaurant = await db.restaurant.create({
      data: {
        name: 'RGPD checkout',
        managerPhone: '',
        managerEmail: '',
        phoneNumber: tag,
        openingHours: {},
      },
    });
    await verifiedContact(restaurant.id, phone, email);
    const checkout = (key: string, address: string) => ({
      restaurantId: restaurant.id,
      kind: 'PURCHASE',
      status: 'FULFILLED',
      stripeAccountId: 'synthetic',
      amountCents: 5000,
      commissionRate: 0,
      payloadHash: 'synthetic',
      accessTokenHash: 'synthetic',
      idempotencyKey: randomUUID(),
      payload: { [key]: address, message: 'synthetic', packSnapshot: { name: 'Pack' } },
    });
    await db.giftCardCheckout.createMany({
      data: [
        ...['senderEmail', 'recipientEmail', 'creatorEmail', 'contributorEmail'].map((key) =>
          checkout(key, email.toUpperCase()),
        ),
        checkout('senderEmail', email.replace('_', 'x')),
        checkout('senderEmail', `x${email}`),
      ],
    });
    const token = await verification.generateVerificationToken(phone, 'erase');
    expect((await erase(phone, token)).statusCode).toBe(200);
    const rows = await db.giftCardCheckout.findMany({ where: { restaurantId: restaurant.id } });
    const scrubbed = { packSnapshot: { name: 'Pack' } };
    expect(
      rows.filter((row) => JSON.stringify(row.payload) === JSON.stringify(scrubbed)),
    ).toHaveLength(4);
    expect(
      rows.filter((row) => 'senderEmail' in (row.payload as object)).map((row) => row.payload),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ senderEmail: email.replace('_', 'x') }),
        expect.objectContaining({ senderEmail: `x${email}` }),
      ]),
    );
    expect(rows.every((row) => row.amountCents === 5000 && row.status === 'FULFILLED')).toBe(true);
  });

  it('withdraws consent on both French phone formats and erases both CRM profiles', async () => {
    const phones = ['+33639980002', '0639980002'];
    const customers = [];
    for (const phone of phones) {
      const restaurant = await db.restaurant.create({
        data: {
          name: 'RGPD multi-fiches',
          managerPhone: '',
          managerEmail: '',
          phoneNumber: randomUUID(),
          openingHours: {},
        },
      });
      customers.push(
        await db.customer.create({
          data: {
            restaurantId: restaurant.id,
            phone,
            emailNormalized: `${restaurant.id}@example.invalid`,
          },
        }),
      );
      await db.customerConsent.create({
        data: {
          restaurantId: restaurant.id,
          subjectHash: ConsentService.hashSubject(phone),
          channel: 'WEB',
          context: 'audit',
          reservationProcessing: true,
          transactionalSms: false,
          transactionalEmail: false,
          marketingOptIn: true,
          privacyPolicyVersion: 'audit',
          consentedAt: new Date(),
        },
      });
    }
    const subject = phones[0];
    const response = await app.inject({
      method: 'POST',
      url: '/api/rgpd/withdraw-marketing',
      headers: {
        'x-identity-token': await verification.generateVerificationToken(subject, 'export'),
      },
      payload: { subject },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ updated: 2, customersWithdrawn: 2 });
    for (const { id, restaurantId } of customers) {
      expect(
        await db.customerConsent.count({ where: { restaurantId, marketingOptIn: false } }),
      ).toBe(1);
      expect(
        await db.marketingPermission.count({ where: { customerId: id, status: 'OPTED_OUT' } }),
      ).toBe(3);
      expect(await db.marketingOptOut.count({ where: { restaurantId } })).toBe(3);
    }
    expect(
      (await erase(subject, await verification.generateVerificationToken(subject, 'erase')))
        .statusCode,
    ).toBe(200);
    for (const { id, restaurantId } of customers) {
      expect(await db.customer.findUniqueOrThrow({ where: { id } })).toMatchObject({
        name: 'ANON',
        emailNormalized: null,
        archivedAt: expect.any(Date),
      });
      expect(await db.marketingOptOut.count({ where: { restaurantId } })).toBe(3);
    }
  });
  it('simule puis applique la rétention aux seules copies expirées, par lots et sans doublon', async () => {
    const now = new Date('2025-03-31T12:00:00Z');
    const cutoff = new Date('2025-03-01T12:00:00Z');
    const restaurant = await db.restaurant.create({
      data: {
        name: 'Fictif rétention',
        managerPhone: '',
        managerEmail: '',
        phoneNumber: randomUUID(),
        openingHours: {},
      },
    });
    const restaurantId = restaurant.id;
    await db.call.createMany({
      data: Array.from({ length: 251 }, () => ({
        restaurantId,
        callSid: randomUUID(),
        createdAt: cutoff,
        transcript: 'fictif',
      })),
    });
    const trace = await db.call.create({
      data: {
        restaurantId,
        callSid: randomUUID(),
        createdAt: cutoff,
        callerPhone: '+33600000001',
        voiceTurns: {
          create: {
            turnId: randomUUID(),
            sequence: 1,
            startedAt: cutoff,
            transcriptFingerprint: 'fictif',
          },
        },
        voiceDebugTurns: {
          create: {
            restaurantId,
            turnId: randomUUID(),
            sequence: 1,
            callerText: 'fictif',
            expiresAt: now,
          },
        },
      },
    });
    const recent = await db.call.create({
      data: {
        restaurantId,
        callSid: randomUUID(),
        createdAt: new Date(cutoff.getTime() + 1),
        transcript: 'récent',
      },
    });
    const counts = { transcripts: 251, fingerprints: 1, debugTurns: 1 };
    expect(await retainVoiceTranscripts(db, 'dry-run', 30, now)).toMatchObject(counts);
    expect(await retainVoiceTranscripts(db, 'apply', 30, now)).toMatchObject(counts);
    expect(await retainVoiceTranscripts(db, 'apply', 30, now)).toMatchObject({
      transcripts: 0,
      fingerprints: 0,
      debugTurns: 0,
    });
    expect(await db.call.findUnique({ where: { id: recent.id } })).toMatchObject({
      transcript: 'récent',
    });
    expect(await db.call.findUnique({ where: { id: trace.id } })).toMatchObject({
      callerPhone: '+33600000001',
    });
  });

  it('clôture quatre enregistrements après une panne partielle et refuse le rejeu du jeton', async () => {
    const phone = '+33612345673';
    const { id: restaurantId } = await db.restaurant.create({
      data: {
        name: 'Audio fictif',
        managerPhone: '',
        managerEmail: '',
        phoneNumber: randomUUID(),
        openingHours: {},
      },
    });
    const copies = Array.from({ length: 4 }, () => {
      const id = randomUUID();
      const callSid = randomUUID();
      const recordingProviderId = randomUUID();
      const recordingStorageKey = `call-recordings/${restaurantId}/${id}/${recordingProviderId}.mp3`;
      return { id, callSid, recordingProviderId, recordingStorageKey };
    });
    await db.call.createMany({
      data: copies.map((copy) => ({
        ...copy,
        restaurantId,
        callerPhone: phone,
        transcript: 'Texte fictif',
        recordingStatus: 'AVAILABLE',
      })),
    });
    const external = new Map<string, string>(copies.map((c) => [c.callSid, c.recordingProviderId]));
    const objects = new Set(
      copies.flatMap((c) => {
        const { json, markdown } = recordings.reportStorageKeys(c.recordingStorageKey);
        return [c.recordingStorageKey, json, markdown];
      }),
    );
    const storage = vi
      .spyOn(S3Client.prototype, 'send')
      .mockImplementation(async (command: unknown) => {
        if (command instanceof GetBucketVersioningCommand) return {};
        if (command instanceof DeleteObjectCommand) {
          objects.delete(command.input.Key!);
          return {};
        }
        if (command instanceof ListObjectsV2Command) {
          return {
            KeyCount: [...objects].filter((key) => key.startsWith(command.input.Prefix!)).length,
          };
        }
        throw new Error('Opération de stockage inattendue dans le test');
      });
    let failDeletion = true;
    vi.stubEnv('TELNYX_API_KEY', randomBytes(32).toString('hex'));
    vi.stubEnv('CALL_RECORDINGS_BUCKET', 'fixture-test');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input);
        if (init?.method === 'DELETE') {
          const id = url.pathname.split('/').at(-1);
          if (failDeletion && id === copies[3].recordingProviderId)
            return new Response(null, { status: 503 });
          for (const [leg, providerId] of external) if (providerId === id) external.delete(leg);
          return new Response(null, { status: 204 });
        }
        const leg = url.searchParams.get('filter[call_leg_id]')!;
        const id = external.get(leg);
        return Response.json({
          data: id ? [{ id, call_leg_id: leg }] : [],
          meta: { page_number: 1, total_pages: id ? 1 : 0, total_results: id ? 1 : 0 },
        });
      }),
    );
    try {
      const token = await verification.generateVerificationToken(phone, 'erase');
      expect((await erase(phone, token)).statusCode).toBe(503);
      expect(
        await db.call.count({
          where: { restaurantId, callerPhone: phone, recordingStatus: 'AVAILABLE' },
        }),
      ).toBe(4);
      expect(external.size).toBeLessThan(4);
      expect(external.size).toBeGreaterThan(0);
      failDeletion = false;
      expect((await erase(phone, token)).statusCode).toBe(200);
      expect(external.size).toBe(0);
      expect(objects.size).toBe(0);
      expect(
        await db.call.count({
          where: {
            restaurantId,
            callerPhone: null,
            transcript: null,
            recordingStatus: 'DELETED',
            recordingProviderId: null,
            recordingStorageKey: null,
          },
        }),
      ).toBe(4);
      await expect(verification.verifyVerificationToken(token, 'erase')).rejects.toMatchObject({
        code: 'EXPIRED',
      });
    } finally {
      storage.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('reprend le même jeton après un échec audio et ne perd aucune référence', async () => {
    const phone = '+33612345672';
    const restaurant = await db.restaurant.create({
      data: {
        name: 'Fictif',
        managerPhone: '',
        managerEmail: '',
        phoneNumber: randomUUID(),
        openingHours: {},
      },
    });
    const call = await db.call.create({
      data: {
        restaurantId: restaurant.id,
        callSid: randomUUID(),
        callerPhone: phone,
        transcript: 'fictif',
        recordingStatus: 'AVAILABLE',
        recordingStorageKey: 'synthetic',
        recordingProviderId: 'provider',
      },
    });
    await db.voiceTurnTelemetry.create({
      data: {
        callId: call.id,
        turnId: randomUUID(),
        sequence: 1,
        startedAt: new Date(),
        transcriptFingerprint: 'synthetic',
      },
    });
    const token = await verification.generateVerificationToken(phone, 'erase');
    const review = await erase(phone, token);
    expect(review.statusCode).toBe(409);
    expect(review.json().code).toBe(recordings.RECORDING_REVIEW);
    const remove = vi
      .spyOn(recordings, 'eraseCallRecordings')
      .mockRejectedValueOnce(new Error(recordings.RECORDING_UNAVAILABLE))
      .mockResolvedValueOnce(undefined);
    try {
      expect((await erase(phone, token)).statusCode).toBe(503);
      expect(await db.call.findUnique({ where: { id: call.id } })).toMatchObject({
        transcript: 'fictif',
        recordingStorageKey: 'synthetic',
        recordingProviderId: 'provider',
      });
      expect((await erase(phone, token)).statusCode).toBe(200);
      expect(await db.call.findUnique({ where: { id: call.id } })).toMatchObject({
        transcript: null,
        callerPhone: null,
        recordingStatus: 'DELETED',
        recordingProviderId: null,
        recordingStorageKey: null,
      });
      expect(await db.voiceTurnTelemetry.findFirst({ where: { callId: call.id } })).toMatchObject({
        transcriptFingerprint: null,
      });
    } finally {
      remove.mockRestore();
    }
  });

  it('refuses recorded calls without consuming the token and clears linked call text after manual cleanup', async () => {
    const tag = randomUUID();
    const phone = '+33612345671';
    const restaurant = await db.restaurant.create({
      data: {
        name: 'Call privacy test',
        managerPhone: '',
        managerEmail: '',
        phoneNumber: tag,
        openingHours: {},
      },
    });
    const call = await db.call.create({
      data: {
        restaurantId: restaurant.id,
        callSid: tag,
        transcript: 'synthetic transcript',
        recordingStatus: 'AVAILABLE',
        recordingStorageKey: 'synthetic/audio',
        recordingProviderId: 'synthetic',
      },
    });
    const reservation = await db.reservation.create({
      data: {
        restaurantId: restaurant.id,
        callId: call.id,
        reservedAt: new Date(),
        partySize: 2,
        customerName: 'Synthetic',
        customerPhone: phone,
      },
    });
    const message = await db.message.create({
      data: {
        restaurantId: restaurant.id,
        callId: call.id,
        customerName: 'Synthetic',
        content: 'synthetic private message',
      },
    });
    await db.voiceDebugTurn.create({
      data: {
        restaurantId: restaurant.id,
        callId: call.id,
        turnId: tag,
        sequence: 1,
        callerText: 'synthetic dialogue',
        expiresAt: new Date(Date.now() + 10000),
      },
    });
    const request = {
      subject: phone,
      reason: 'test',
      actor: 'test',
      verificationJti: randomUUID(),
    };
    await expect(new ErasureService(db).eraseSubject(request)).rejects.toThrow(
      'RGPD_RECORDING_ERASURE_REQUIRES_MANUAL_REVIEW',
    );
    expect(
      (await db.reservation.findUniqueOrThrow({ where: { id: reservation.id } })).customerPhone,
    ).toBe(phone);
    expect(
      await db.signedTokenUsage.findUnique({ where: { jti: request.verificationJti } }),
    ).toBeNull();
    await db.call.update({
      where: { id: call.id },
      data: { recordingStatus: 'DELETED', recordingStorageKey: null, recordingProviderId: null },
    });
    await new ErasureService(db).eraseSubject(request);
    expect((await db.call.findUniqueOrThrow({ where: { id: call.id } })).transcript).toBeNull();
    expect((await db.message.findUniqueOrThrow({ where: { id: message.id } })).content).toBe(
      '[effacé]',
    );
    expect(await db.voiceDebugTurn.count({ where: { callId: call.id } })).toBe(0);
  });
});
