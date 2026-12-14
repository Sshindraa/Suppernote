/**
 * Service d'effacement RGPD (Article 17 — droit à l'effacement).
 *
 * Stratégie Phase 5 MVP : on NE supprime PAS les résas (sinon on casse
 * les stats et les obligations comptables). On anonymise :
 *   - customerName → "ANON"
 *   - customerPhone → null
 *   - customerId → null
 *   - specialRequests → null
 *
 * Les customer_consents sont conservés (preuve de consentement) mais
 * le subjectHash est conservé tel quel (déjà hashé).
 *
 * Le client est marqué via un flag dans une nouvelle table OU via
 * une convention : tous les enregistrements du sujet sont effacés
 * OU on ajoute un champ erasedAt. MVP : on n'ajoute pas de colonne,
 * on note juste un erasure_request dans un log structuré.
 *
 * Si le client a des appels associés, on anonymise aussi le numéro
 * de téléphone dans Call (s'il existe en clair).
 */

import { redisCache } from '../../shared/redis/client';
import { normalizeCustomerPhone } from '../customers/customer-crm.service';
import { eraseCallRecordings } from '../voice/call-recording.service';
import type { PrismaClient } from '@prisma/client';
import { logger } from '../../shared/logger/pino';
import { LONG_TRANSACTION_OPTIONS } from '../../shared/db/transaction-options';
import { AuditLogService } from '../agentic-reservations/core/audit-log.service';
import { trackRgpdEvent } from '../analytics/events.service';
import { observeReservationMutation } from '../../shared/observability/reservation-contract';
import { resolveRgpdSubject, rgpdReservationWhere, rgpdVerifiedSubjectEmails } from './subject';
import { giftCardCheckoutSubjectFilters, giftCardSubjectFilters } from './gift-card-subject';
import { IdentityVerificationError } from './identity-verification.service';
import {
  isMarketingOptedOut,
  registerMarketingOptOut,
} from '../marketing/marketing-opt-out.service';

// Champs de payload de checkout cadeau qui identifient une personne (les montants et codes restent).
const GIFT_CARD_CHECKOUT_PII_KEYS = [
  'senderName',
  'senderEmail',
  'senderPhone',
  'recipientName',
  'recipientEmail',
  'recipientPhone',
  'creatorName',
  'creatorEmail',
  'contributorName',
  'contributorEmail',
  'message',
];

export class ErasureSubjectNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ErasureSubjectNotFoundError';
  }
}

export type ErasureResult = {
  subjectHash: string;
  reservationsAnonymized: number;
  experienceReservationsDetached: number;
  eventOrdersDetached: number;
  eventWaitlistEntriesDetached: number;
  consentsRetained: number;
  callsAnonymized: number;
  crmProfilesAnonymized: number;
  crmIdentitiesRemoved: number;
  crmPreferencesRemoved: number;
  crmTagsRemoved: number;
  crmGroupLinksRemoved: number;
  marketingPermissionsRemoved: number;
  marketingPermissionEventsRemoved: number;
  marketingSuppressionsRemoved: number;
  campaignAudienceMembersRemoved: number;
  campaignMessagesRemoved: number;
  marketingConversionsRemoved: number;
  marketingFrequencyWindowsRemoved: number;
  marketingAttributionLinksRemoved: number;
  marketingAutomationDispatchesRemoved: number;
  giftCardsAnonymized: number;
  giftCardContributionsAnonymized: number;
  giftCardCheckoutsScrubbed: number;
  giftCardDeliveriesCancelled: number;
  loyaltyGrantNotesRemoved: number;
  reputationFeedbackTextsRemoved: number;
  erasedAt: Date;
};

export class ErasureService {
  private readonly audit: AuditLogService;

  constructor(private readonly prisma: PrismaClient) {
    this.audit = new AuditLogService(prisma);
  }

  /**
   * Anonymise toutes les données d'un sujet identifié par son téléphone.
   * Le sujet doit prouver son identité en fournissant le téléphone
   * exact utilisé lors des résas.
   */
  async eraseSubject(args: {
    subject: string;
    reason: string;
    actor: string;
    verificationJti?: string;
  }): Promise<ErasureResult> {
    const subject = await resolveRgpdSubject(this.prisma, args.subject);
    const { hash: subjectHash, phones, hashes, customerIds: crmCustomerIds } = subject;
    const reservationWhere = rgpdReservationWhere(subject);
    const subjectPhones = { in: phones };
    const subjectHashes = { in: hashes };
    const erasedAt = new Date();

    // 1. Vérifier qu'on a au moins une trace du sujet (sinon 404).
    // tenant-scoping: global — réservations attribuées au sujet vérifié.
    const sampleReservation = await this.prisma.reservation.findFirst({
      where: reservationWhere,
      select: { id: true },
    });
    // tenant-scoping: global — droit du sujet vérifié sur tous ses établissements.
    const sampleCall = await this.prisma.call.findFirst({
      where: { callerPhone: subjectPhones },
      select: { id: true },
    });
    const sampleGiftCard = this.prisma.giftCard
      ? await this.prisma.giftCard.findFirst({
          where: { OR: [{ senderPhone: subjectPhones }, { recipientPhone: subjectPhones }] },
          select: { id: true },
        })
      : null;
    const sampleConsent = await this.prisma.customerConsent.findFirst({
      where: { subjectHash: subjectHashes },
      select: { id: true },
    });

    if (
      !sampleReservation &&
      !sampleCall &&
      !sampleGiftCard &&
      !sampleConsent &&
      crmCustomerIds.length === 0
    ) {
      throw new ErasureSubjectNotFoundError(
        `No data found for subject hash ${subjectHash.slice(0, 8)}…`,
      );
    }

    // 2. Anonymiser les résas (en transaction pour atomicité)
    let crmProfilesAnonymized = 0;
    let crmIdentitiesRemoved = 0;
    let crmPreferencesRemoved = 0;
    let crmTagsRemoved = 0;
    let crmGroupLinksRemoved = 0;
    let marketingPermissionsRemoved = 0;
    let marketingPermissionEventsRemoved = 0;
    let marketingSuppressionsRemoved = 0;
    let campaignAudienceMembersRemoved = 0;
    let campaignMessagesRemoved = 0;
    let marketingConversionsRemoved = 0;
    let marketingFrequencyWindowsRemoved = 0;
    let marketingAttributionLinksRemoved = 0;
    let marketingAutomationDispatchesRemoved = 0;
    let experienceReservationsDetached = 0;
    let eventOrdersDetached = 0;
    let eventWaitlistEntriesDetached = 0;
    let giftCardIds: string[] = [];
    let giftCardsAnonymized = 0;
    let giftCardContributionsAnonymized = 0;
    let giftCardCheckoutsScrubbed = 0;
    let giftCardDeliveriesCancelled = 0;
    let loyaltyGrantNotesRemoved = 0;
    let reputationFeedbackTextsRemoved = 0;
    let subjectEmails: string[] = [];
    let callsAnonymized = 0;
    let consentsRetained = 0;
    const reservationsAnonymized = await this.prisma.$transaction(async (tx) => {
      // Garder cinq secondes pour la clôture de la transaction ou son annulation.
      const recordingDeadline = AbortSignal.timeout(LONG_TRANSACTION_OPTIONS.timeout - 5_000);
      if (args.verificationJti) {
        try {
          await tx.signedTokenUsage.create({
            data: { jti: args.verificationJti, subject: args.subject, intent: 'erase' },
          });
        } catch (error) {
          if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
            throw new IdentityVerificationError('EXPIRED', 'Token already used (replay detected)');
          }
          throw error;
        }
      }
      for (const customerId of [...crmCustomerIds].sort((a, b) => a.localeCompare(b))) {
        await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customerId} FOR UPDATE`;
      }
      if (crmCustomerIds.length > 0) {
        const lockedSubject = await resolveRgpdSubject(tx, args.subject);
        if (
          lockedSubject.customerIds.length !== crmCustomerIds.length ||
          crmCustomerIds.some((id) => !lockedSubject.customerIds.includes(id))
        ) {
          throw new ErasureSubjectNotFoundError('The verified subject changed during erasure');
        }

        const [contacts, complaints, withdrawals] = await Promise.all([
          tx.customer.findMany({
            where: { id: { in: crmCustomerIds } },
            select: {
              id: true,
              restaurantId: true,
              phone: true,
              emailNormalized: true,
              identities: {
                where: { type: 'EMAIL', verifiedAt: { not: null } },
                select: {
                  restaurantId: true,
                  type: true,
                  normalizedValue: true,
                  verifiedAt: true,
                },
              },
            },
          }),
          // tenant-scoping: global — effacement d'un sujet sur tous ses restaurants.
          tx.marketingSuppression.findMany({
            where: { customerId: { in: crmCustomerIds }, reason: 'COMPLAINED' },
            select: { customerId: true, channel: true, createdAt: true },
          }),
          // tenant-scoping: global — effacement d'un sujet sur tous ses restaurants.
          tx.marketingPermission.findMany({
            where: { customerId: { in: crmCustomerIds }, status: 'OPTED_OUT' },
            select: { customerId: true, channel: true, withdrawnAt: true },
          }),
        ]);
        subjectEmails = rgpdVerifiedSubjectEmails(contacts);
        // Le cache de l’accueil vocal contient aussi le nom et les notes de la fiche.
        for (const { restaurantId, phone } of contacts) {
          if (phone)
            await redisCache.del(
              `customer:${restaurantId}:${normalizeCustomerPhone(phone) ?? phone}`,
            );
        }
        for (const contact of contacts) {
          const oppositions = [
            ...complaints
              .filter((item) => item.customerId === contact.id)
              .map((item) => ({
                channel: item.channel,
                reason: 'COMPLAINT' as const,
                occurredAt: item.createdAt,
              })),
            ...withdrawals
              .filter((item) => item.customerId === contact.id)
              .map((item) => ({
                channel: item.channel,
                reason: 'MANUAL' as const,
                occurredAt: item.withdrawnAt ?? erasedAt,
              })),
          ];
          for (const opposition of oppositions) {
            if (!opposition.channel) throw new Error('MARKETING_OPTOUT_REGISTER_UNAVAILABLE');
            const address =
              opposition.channel === 'EMAIL' ? contact.emailNormalized : contact.phone;
            const contactAddress = {
              restaurantId: contact.restaurantId,
              channel: opposition.channel,
              address,
            };
            try {
              if (await isMarketingOptedOut(contactAddress, tx)) continue;
              const outcome = await registerMarketingOptOut(
                {
                  ...contactAddress,
                  reason: opposition.reason,
                  source: 'RGPD_ERASURE',
                  occurredAt: opposition.occurredAt,
                },
                tx,
              );
              if (outcome === 'REGISTERED') continue;
              if (outcome === 'SKIPPED_NO_ADDRESS' && opposition.reason !== 'COMPLAINT') continue;
            } catch {
              // Une erreur SQL interdit aussi de valider l'effacement et son jeton.
              throw new Error('MARKETING_OPTOUT_REGISTER_UNAVAILABLE');
            }
            throw new Error('MARKETING_OPTOUT_REGISTER_UNAVAILABLE');
          }
        }
      }
      // tenant-scoping: global — appels du sujet vérifié et de ses réservations.
      const callWhere = {
        OR: [{ callerPhone: subjectPhones }, { reservation: { is: reservationWhere } }],
      };
      const candidates = await tx.call.findMany({ where: callWhere, select: { id: true } });
      for (const id of candidates.map((call) => call.id).sort()) {
        await tx.$queryRaw`SELECT id FROM calls WHERE id = ${id} FOR UPDATE`;
      }
      // tenant-scoping: global — mêmes appels, relus après verrouillage.
      const calls = await tx.call.findMany({
        where: callWhere,
        select: {
          id: true,
          restaurantId: true,
          callSid: true,
          recordingStatus: true,
          recordingStorageKey: true,
          recordingStartedAt: true,
          recordingExpiresAt: true,
          recordingProviderId: true,
        },
      });
      const lockedCallIds = new Set(candidates.map((call) => call.id));
      if (calls.some((call) => !lockedCallIds.has(call.id)))
        throw new Error('RGPD_CALL_SET_CHANGED');
      const callIds = calls.map((call) => call.id);
      // Keep aggregate timeline/metrics rows for auditability, but remove every
      // direct identity and preference before archiving the customer profile.
      const txWithCrm = tx as typeof tx & {
        customer?: {
          update: (args: unknown) => Promise<unknown>;
        };
        customerIdentity?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        customerPreference?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        customerTagAssignment?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        customerGroupMembership?: {
          findMany: (args: unknown) => Promise<Array<{ groupProfileId: string }>>;
          deleteMany: (args: unknown) => Promise<{ count: number }>;
        };
        customerGroupProfile?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        marketingPermission?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        marketingPermissionEvent?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        marketingSuppression?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        campaignAudienceMember?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        campaignMessage?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        marketingConversion?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        marketingFrequencyWindow?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        marketingAttributionLink?: { deleteMany: (args: unknown) => Promise<{ count: number }> };
        marketingAutomationDispatch?: {
          deleteMany: (args: unknown) => Promise<{ count: number }>;
        };
        experienceReservation?: {
          updateMany: (args: unknown) => Promise<{ count: number }>;
        };
        waitingListEntry?: {
          updateMany: (args: unknown) => Promise<{ count: number }>;
        };
        eventOrder?: { updateMany: (args: unknown) => Promise<{ count: number }> };
        eventWaitlistEntry?: { updateMany: (args: unknown) => Promise<{ count: number }> };
        giftCard?: {
          findMany: (args: unknown) => Promise<{ id: string }[]>;
          updateMany: (args: unknown) => Promise<{ count: number }>;
        };
        giftCardContribution?: { updateMany: (args: unknown) => Promise<{ count: number }> };
        giftCardCheckout?: {
          findMany: (args: unknown) => Promise<{ id: string; payload: unknown }[]>;
          update: (args: unknown) => Promise<unknown>;
        };
        giftCardDelivery?: { updateMany: (args: unknown) => Promise<{ count: number }> };
        loyaltyGrant?: { updateMany: (args: unknown) => Promise<{ count: number }> };
        reputationFeedback?: { updateMany: (args: unknown) => Promise<{ count: number }> };
        reputationRecoveryTask?: { updateMany: (args: unknown) => Promise<{ count: number }> };
      };
      if (txWithCrm.experienceReservation) {
        const experienceReservationWhere = {
          OR: [
            ...(crmCustomerIds.length > 0 ? [{ customerId: { in: crmCustomerIds } }] : []),
            { customer: { phone: subjectPhones } },
            { reservation: { is: reservationWhere } },
            { customerPhone: subjectPhones },
          ],
          AND: [{ OR: [{ reservationId: null }, { reservation: { is: reservationWhere } }] }],
        };
        experienceReservationsDetached = (
          await txWithCrm.experienceReservation.updateMany({
            where: experienceReservationWhere,
            data: {
              customerId: null,
              reservationId: null,
              customerName: 'ANON',
              customerEmail: null,
              customerPhone: null,
            },
          })
        ).count;
      }
      if (txWithCrm.waitingListEntry) {
        await txWithCrm.waitingListEntry.updateMany({
          where: {
            OR: [{ customerPhone: subjectPhones }, { customerPhoneNormalized: subjectPhones }],
          },
          data: {
            customerFirstName: 'ANON',
            customerLastName: null,
            customerPhone: 'erased',
            customerPhoneNormalized: `erased:${subjectHash.slice(0, 12)}`,
            customerEmail: null,
            consents: {},
          },
        });
      }
      const result = await tx.reservation.updateMany({
        where: reservationWhere,
        data: {
          customerName: 'ANON',
          customerPhone: null,
          customerEmail: null,
          customerId: null,
          specialRequests: null,
        },
      });
      if (crmCustomerIds.length > 0 && txWithCrm.customer) {
        for (const customerId of crmCustomerIds) {
          await txWithCrm.customer.update({
            where: { id: customerId },
            data: {
              phone: `erased:${subjectHash.slice(0, 12)}:${customerId.slice(-16)}`,
              emailNormalized: null,
              feedbackEmailOptOutAt: null,
              feedbackEmailRequestedAt: null,
              birthMonth: null,
              birthDay: null,
              preferredLocale: null,
              name: 'ANON',
              notes: null,
              specialOccasion: null,
              archivedAt: erasedAt,
            },
          });
          crmProfilesAnonymized += 1;
        }
      }
      if (crmCustomerIds.length > 0 && txWithCrm.customerIdentity) {
        crmIdentitiesRemoved = (
          await txWithCrm.customerIdentity.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.customerPreference) {
        crmPreferencesRemoved = (
          await txWithCrm.customerPreference.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.customerTagAssignment) {
        crmTagsRemoved = (
          await txWithCrm.customerTagAssignment.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      // CRM de groupe : la fiche effacée quitte son groupe ; un groupe sans membre est supprimé,
      // car son nom désigne la personne effacée.
      if (crmCustomerIds.length > 0 && txWithCrm.customerGroupMembership) {
        const links = await txWithCrm.customerGroupMembership.findMany({
          where: { customerId: { in: crmCustomerIds } },
          select: { groupProfileId: true },
        });
        crmGroupLinksRemoved = (
          await txWithCrm.customerGroupMembership.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
        const groupIds = [...new Set(links.map((link) => link.groupProfileId))];
        if (groupIds.length > 0 && txWithCrm.customerGroupProfile) {
          await txWithCrm.customerGroupProfile.deleteMany({
            where: { id: { in: groupIds }, memberships: { none: {} } },
          });
        }
      }
      if (crmCustomerIds.length > 0 && txWithCrm.campaignMessage) {
        campaignMessagesRemoved = (
          await txWithCrm.campaignMessage.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.campaignAudienceMember) {
        campaignAudienceMembersRemoved = (
          await txWithCrm.campaignAudienceMember.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.marketingConversion) {
        marketingConversionsRemoved = (
          await txWithCrm.marketingConversion.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.marketingPermissionEvent) {
        marketingPermissionEventsRemoved = (
          await txWithCrm.marketingPermissionEvent.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.marketingPermission) {
        marketingPermissionsRemoved = (
          await txWithCrm.marketingPermission.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.marketingSuppression) {
        marketingSuppressionsRemoved = (
          await txWithCrm.marketingSuppression.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.marketingFrequencyWindow) {
        marketingFrequencyWindowsRemoved = (
          await txWithCrm.marketingFrequencyWindow.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.marketingAttributionLink) {
        marketingAttributionLinksRemoved = (
          await txWithCrm.marketingAttributionLink.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.marketingAutomationDispatch) {
        marketingAutomationDispatchesRemoved = (
          await txWithCrm.marketingAutomationDispatch.deleteMany({
            where: { customerId: { in: crmCustomerIds } },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.eventOrder) {
        eventOrdersDetached = (
          await txWithCrm.eventOrder.updateMany({
            where: { customerId: { in: crmCustomerIds } },
            data: { customerId: null },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.eventWaitlistEntry) {
        eventWaitlistEntriesDetached = (
          await txWithCrm.eventWaitlistEntry.updateMany({
            where: { customerId: { in: crmCustomerIds } },
            data: { customerId: null },
          })
        ).count;
      }
      const messageResult = await tx.message.updateMany({
        where: { OR: [{ customerPhone: subjectPhones }, { callId: { in: callIds } }] },
        data: { customerPhone: null, customerName: 'ANON', content: '[effacé]' },
      });
      // tenant-scoping: global — identifiants issus des appels du sujet vérifié.
      await tx.voiceTurnTelemetry.updateMany({
        where: { callId: { in: callIds } },
        data: { transcriptFingerprint: null },
      });
      // tenant-scoping: global — identifiants issus des appels du sujet vérifié.
      await tx.voiceDebugTurn.deleteMany({ where: { callId: { in: callIds } } });
      // tenant-scoping: global — identifiants issus des appels du sujet vérifié.
      const callResult = await tx.call.updateMany({
        where: { id: { in: callIds } },
        data: {
          callerPhone: null,
          transcript: null,
          recordingStatus: 'DELETED',
          recordingStorageKey: null,
          recordingProviderId: null,
          recordingError: null,
          recordingContentType: null,
          recordingSizeBytes: null,
        },
      });
      callsAnonymized = messageResult.count + callResult.count;
      // Cartes cadeaux : noms, contacts et messages du sujet partent ; montant, solde, code,
      // statut et paiements restent pour la comptabilité.
      const {
        sender: senderWhere,
        recipient: recipientWhere,
        contribution,
      } = giftCardSubjectFilters(phones, crmCustomerIds, subjectEmails);
      if (txWithCrm.giftCard) {
        giftCardIds = (
          await txWithCrm.giftCard.findMany({
            where: { OR: [senderWhere, recipientWhere] },
            select: { id: true },
          })
        ).map((card) => card.id);
        if (giftCardIds.length > 0) {
          await txWithCrm.giftCard.updateMany({
            where: { id: { in: giftCardIds }, OR: senderWhere.OR },
            data: {
              senderName: null,
              senderEmail: null,
              senderPhone: null,
              customerId: null,
              message: null,
            },
          });
          await txWithCrm.giftCard.updateMany({
            where: { id: { in: giftCardIds }, OR: recipientWhere.OR },
            data: {
              recipientName: null,
              recipientEmail: null,
              recipientPhone: null,
              message: null,
            },
          });
          giftCardsAnonymized = giftCardIds.length;
          // shortcut: photo personnalisée (customImageUrl) et son fichier stockage restent à supprimer à la main.
          if (txWithCrm.giftCardDelivery) {
            giftCardDeliveriesCancelled = (
              await txWithCrm.giftCardDelivery.updateMany({
                where: { giftCardId: { in: giftCardIds }, status: 'PENDING' },
                data: { status: 'SKIPPED', lastErrorCode: 'RGPD_ERASURE' },
              })
            ).count;
          }
        }
      }
      if (subjectEmails.length > 0 && txWithCrm.giftCardContribution) {
        giftCardContributionsAnonymized = (
          await txWithCrm.giftCardContribution.updateMany({
            where: contribution,
            data: { contributorName: null, contributorEmail: null, message: null },
          })
        ).count;
      }
      if (txWithCrm.giftCardCheckout) {
        // Les checkouts gardent leur montant et leur référence de paiement ; seul le payload perd les contacts.
        const checkoutFilters = await giftCardCheckoutSubjectFilters(tx, phones, subjectEmails);
        const checkouts = await txWithCrm.giftCardCheckout.findMany({
          where: {
            OR: [
              ...(giftCardIds.length > 0 ? [{ giftCardId: { in: giftCardIds } }] : []),
              ...checkoutFilters,
            ],
          },
          select: { id: true, payload: true },
        });
        for (const checkout of checkouts) {
          const payload = checkout.payload as Record<string, unknown> | null;
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) continue;
          if (!Object.keys(payload).some((key) => GIFT_CARD_CHECKOUT_PII_KEYS.includes(key)))
            continue;
          const scrubbed = Object.fromEntries(
            Object.entries(payload).filter(([key]) => !GIFT_CARD_CHECKOUT_PII_KEYS.includes(key)),
          );
          await txWithCrm.giftCardCheckout.update({
            where: { id: checkout.id },
            data: { payload: scrubbed },
          });
          giftCardCheckoutsScrubbed += 1;
        }
      }
      // Fidélité : la ligne reste rattachée à la fiche archivée (sans identité), la note libre part.
      if (crmCustomerIds.length > 0 && txWithCrm.loyaltyGrant) {
        loyaltyGrantNotesRemoved = (
          await txWithCrm.loyaltyGrant.updateMany({
            where: { customerId: { in: crmCustomerIds }, redemptionNote: { not: null } },
            data: { redemptionNote: null },
          })
        ).count;
      }
      // Retours après visite : la note chiffrée reste (statistiques), le texte libre du client et la
      // note de suivi de l'équipe partent.
      if (crmCustomerIds.length > 0 && txWithCrm.reputationFeedback) {
        reputationFeedbackTextsRemoved += (
          await txWithCrm.reputationFeedback.updateMany({
            where: { customerId: { in: crmCustomerIds }, comment: { not: null } },
            data: { comment: null },
          })
        ).count;
      }
      if (crmCustomerIds.length > 0 && txWithCrm.reputationRecoveryTask) {
        reputationFeedbackTextsRemoved += (
          await txWithCrm.reputationRecoveryTask.updateMany({
            where: { customerId: { in: crmCustomerIds }, resolutionNote: { not: null } },
            data: { resolutionNote: null },
          })
        ).count;
      }
      // Les consentements restent comme preuve, mais ne doivent plus autoriser de marketing si une
      // fiche est recréée à la même adresse : il faudra un nouvel accord explicite.
      // tenant-scoping: global — effacement RGPD d'un sujet sur tous les restaurants.
      await tx.customerConsent.updateMany({
        where: {
          OR: [{ subjectHash: subjectHashes }, { customerId: { in: crmCustomerIds } }],
          marketingOptIn: true,
        },
        data: { marketingOptIn: false },
      });
      consentsRetained = await tx.customerConsent.count({
        where: { subjectHash: subjectHashes },
      });
      await this.audit.record(
        {
          event: 'rgpd_erasure',
          actor: args.actor,
          metadata: {
            subjectHashPrefix: subjectHash.slice(0, 8),
            reason: args.reason,
            reservationsAnonymized: result.count,
            callsAnonymized,
            consentsRetained,
            crmProfilesAnonymized,
            crmIdentitiesRemoved,
            crmPreferencesRemoved,
            crmTagsRemoved,
            crmGroupLinksRemoved,
            marketingPermissionsRemoved,
            marketingPermissionEventsRemoved,
            marketingSuppressionsRemoved,
            campaignAudienceMembersRemoved,
            campaignMessagesRemoved,
            marketingConversionsRemoved,
            marketingFrequencyWindowsRemoved,
            marketingAttributionLinksRemoved,
            marketingAutomationDispatchesRemoved,
            experienceReservationsDetached,
            eventOrdersDetached,
            eventWaitlistEntriesDetached,
            giftCardsAnonymized,
            giftCardContributionsAnonymized,
            giftCardCheckoutsScrubbed,
            giftCardDeliveriesCancelled,
            loyaltyGrantNotesRemoved,
            reputationFeedbackTextsRemoved,
          },
        },
        tx,
      );

      // Dernière étape avant le commit. Si une copie subsiste, le rollback garde
      // les références et le jeton pour rejouer les suppressions idempotentes.
      await eraseCallRecordings(calls, recordingDeadline);
      return result.count;
    }, LONG_TRANSACTION_OPTIONS);
    if (reservationsAnonymized > 0) {
      observeReservationMutation({
        source: 'rgpd',
        operation: 'anonymize',
        idempotency: 'not_applicable',
        audit: 'written',
        notification: 'not_sent',
        capacity: 'unchanged',
      });
    }

    // 6. Analytics event (rgpd_erasure obligatoire).
    // L'audit log reste la preuve légale ; l'event sert à l'observabilité
    // (dashboard pilot, alertes, comptage SLA). On ne stocke AUCUN PII.
    // On best-effort : si la queue est down, l'erasure a déjà eu lieu
    // (étapes 1-5), donc on ne fait pas échouer la réponse.
    await trackRgpdEvent({
      event: 'rgpd_erasure',
      intent: 'erase',
      subjectHashPrefix: subjectHash.slice(0, 8),
      actor: args.actor,
      metadata: {
        reason: args.reason,
        reservationsAnonymized,
        callsAnonymized,
        consentsRetained,
        crmProfilesAnonymized,
        crmIdentitiesRemoved,
        crmPreferencesRemoved,
        crmTagsRemoved,
        crmGroupLinksRemoved,
        marketingPermissionsRemoved,
        marketingPermissionEventsRemoved,
        marketingSuppressionsRemoved,
        campaignAudienceMembersRemoved,
        campaignMessagesRemoved,
        marketingConversionsRemoved,
        marketingFrequencyWindowsRemoved,
        marketingAttributionLinksRemoved,
        marketingAutomationDispatchesRemoved,
        experienceReservationsDetached,
        eventOrdersDetached,
        eventWaitlistEntriesDetached,
        giftCardsAnonymized,
        giftCardContributionsAnonymized,
        giftCardCheckoutsScrubbed,
        giftCardDeliveriesCancelled,
        loyaltyGrantNotesRemoved,
        reputationFeedbackTextsRemoved,
      },
    });

    logger.info(
      {
        subjectHash: subjectHash.slice(0, 8),
        reservationsAnonymized,
        callsAnonymized,
        actor: args.actor,
      },
      'RGPD erasure executed',
    );

    return {
      subjectHash,
      reservationsAnonymized,
      consentsRetained,
      callsAnonymized,
      crmProfilesAnonymized,
      crmIdentitiesRemoved,
      crmPreferencesRemoved,
      crmTagsRemoved,
      crmGroupLinksRemoved,
      marketingPermissionsRemoved,
      marketingPermissionEventsRemoved,
      marketingSuppressionsRemoved,
      campaignAudienceMembersRemoved,
      campaignMessagesRemoved,
      marketingConversionsRemoved,
      marketingFrequencyWindowsRemoved,
      marketingAttributionLinksRemoved,
      marketingAutomationDispatchesRemoved,
      experienceReservationsDetached,
      eventOrdersDetached,
      eventWaitlistEntriesDetached,
      giftCardsAnonymized,
      giftCardContributionsAnonymized,
      giftCardCheckoutsScrubbed,
      giftCardDeliveriesCancelled,
      loyaltyGrantNotesRemoved,
      reputationFeedbackTextsRemoved,
      erasedAt,
    };
  }
}
