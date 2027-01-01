import { Prisma, type MarketingChannel } from '@prisma/client';
import { isValidE164Phone } from '@suppernote/shared';
import { z } from 'zod';
import { db } from '../../shared/db/client';
import { redisCache } from '../../shared/redis/client';
import {
  customerPhoneLookupValues,
  normalizeCustomerPhone,
  upsertCustomerIdentity,
} from './customer-crm.service';
import { CreateCustomerSchema } from './customer.schema';

const fields = CreateCustomerSchema.pick({ birthMonth: true, birthDay: true, notes: true })
  .extend({
    phone: z
      .string()
      .max(40)
      .transform(normalizeCustomerPhone)
      .pipe(z.string().refine(isValidE164Phone)),
    name: z.string().trim().min(1).max(100).nullable().optional(),
    email: z.string().trim().toLowerCase().email().max(320).nullable().optional(),
  })
  .strict();

function validBirthday({
  birthMonth: month,
  birthDay: day,
}: {
  birthMonth?: number | null;
  birthDay?: number | null;
}) {
  if (month === undefined && day === undefined) return true;
  if (month === null && day === null) return true;
  return Boolean(month && day && day <= new Date(Date.UTC(2000, month, 0)).getUTCDate());
}

export const CreateProfileSchema = fields.refine(validBirthday);
export const EditProfileSchema = fields
  .partial()
  .extend({ updatedAt: z.iso.datetime() })
  .refine(validBirthday);

export class ProfileConflict extends Error {}

/** La saisie manuelle ne doit jamais compléter une autre fiche (contrairement à l'upsert historique). */
export async function saveCustomerProfile(
  restaurantId: string,
  input: z.infer<typeof CreateProfileSchema> | z.infer<typeof EditProfileSchema>,
  id?: string,
) {
  const { phone, email, name, notes, birthDay, birthMonth } = input;
  const result = await db.$transaction(
    async (tx) => {
      const previous = id
        ? await tx.customer.findFirst({
            where: { restaurantId, id, archivedAt: null, mergedIntoId: null, phone: { not: null } },
            select: { phone: true, emailNormalized: true, updatedAt: true },
          })
        : null;
      if (id && !previous) return null;
      if (previous && 'updatedAt' in input && previous.updatedAt.toISOString() !== input.updatedAt)
        throw new ProfileConflict('STALE_PROFILE');

      const changedPhone = phone && phone !== normalizeCustomerPhone(previous?.phone ?? '');
      const changedEmail = email !== undefined && email !== previous?.emailNormalized;
      if (changedPhone) {
        const values = customerPhoneLookupValues(phone);
        const duplicate = await tx.customer.findFirst({
          where: {
            restaurantId,
            ...(id ? { id: { not: id } } : {}),
            OR: [
              { phone: { in: values } },
              {
                identities: {
                  some: { restaurantId, type: 'PHONE', normalizedValue: { in: values } },
                },
              },
            ],
          },
          select: { id: true },
        });
        if (duplicate) throw new ProfileConflict('PHONE_CONFLICT');
      }
      if (
        changedEmail &&
        email &&
        (await tx.customer.findFirst({
          where: {
            restaurantId,
            emailNormalized: email,
            // L'adresse d'un abonné ne bloque pas celle d'un client : aucun lien n'est déduit d'elle.
            phone: { not: null },
            archivedAt: null,
            ...(id ? { id: { not: id } } : {}),
          },
          select: { id: true },
        }))
      )
        throw new ProfileConflict('EMAIL_CONFLICT');
      const fields = { name, notes, birthDay, birthMonth, emailNormalized: email };
      const customer = id
        ? await tx.customer.update({
            where: { restaurantId, id, archivedAt: null, mergedIntoId: null },
            data: { ...fields, phone },
          })
        : await tx.customer.create({
            data: { ...fields, restaurantId, phone: phone!, lastSeenAt: new Date() },
          });
      const channels: MarketingChannel[] = [];
      if (changedPhone && previous) {
        await tx.customerIdentity.deleteMany({
          where: {
            restaurantId,
            customerId: customer.id,
            type: 'PHONE',
            normalizedValue: { in: customerPhoneLookupValues(previous.phone ?? '') },
          },
        });
        channels.push('SMS', 'WHATSAPP');
      }
      if (changedEmail && previous) {
        if (previous.emailNormalized)
          await tx.customerIdentity.deleteMany({
            where: {
              restaurantId,
              customerId: customer.id,
              type: 'EMAIL',
              normalizedValue: previous.emailNormalized,
            },
          });
        channels.push('EMAIL');
      }
      for (const [type, value] of [
        ['PHONE', phone],
        ['EMAIL', email],
      ] as const) {
        if (!value) continue;
        const identity = await upsertCustomerIdentity(
          { restaurantId, customerId: customer.id, type, value, source: 'MANUAL' },
          tx,
        );
        if (identity.status === 'conflict') throw new ProfileConflict(type + '_CONFLICT');
      }
      // Une preuve ne suit pas une nouvelle adresse. Les oppositions restent en vigueur.
      if (channels.length) {
        const reset = await tx.marketingPermission.updateManyAndReturn({
          where: {
            restaurantId,
            customerId: customer.id,
            channel: { in: channels },
            status: 'OPTED_IN',
          },
          data: {
            status: 'UNKNOWN',
            source: 'CONTACT_CHANGED',
            proofVersion: null,
            proofHash: null,
            consentedAt: null,
          },
          select: { id: true, channel: true },
        });
        if (reset.length)
          await tx.marketingPermissionEvent.createMany({
            data: reset.map(({ id, channel }) => ({
              restaurantId,
              customerId: customer.id,
              permissionId: id,
              channel,
              status: 'UNKNOWN',
              source: 'CONTACT_CHANGED',
              occurredAt: new Date(),
            })),
          });
      }
      return { id: customer.id, phone: customer.phone, oldPhone: previous?.phone };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  if (!result) return null;
  const keys = new Set(
    [result.phone, result.oldPhone]
      .filter(Boolean)
      .map((phone) => 'customer:' + restaurantId + ':' + (normalizeCustomerPhone(phone!) ?? phone)),
  );
  await redisCache.del(...keys);
  return { id: result.id };
}
