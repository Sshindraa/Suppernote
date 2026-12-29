import { z } from 'zod';

export const CreateCustomerSchema = z.object({
  restaurantId: z.string(),
  phone: z.string().regex(/^\+?[0-9]{7,15}$/),
  email: z.string().email().max(320).optional(),
  birthMonth: z.number().int().min(1).max(12).nullable().optional(),
  birthDay: z.number().int().min(1).max(31).nullable().optional(),
  preferredLocale: z.string().trim().min(2).max(16).nullable().optional(),
  name: z.string().min(1).max(100).optional(),
  notes: z.string().max(500).optional(),
  specialOccasion: z.string().max(200).optional(),
  // No default: an upsert of an existing guest without `isVip` must keep their VIP status.
  isVip: z.boolean().optional(),
});

export const UpdateCustomerSchema = CreateCustomerSchema.partial()
  .omit({ restaurantId: true, phone: true })
  // `null` clears the email (and its identity), as the PATCH route already expects.
  .extend({
    isVip: z.boolean().optional(),
    email: z.string().email().max(320).nullable().optional(),
  });

export const ToggleVipSchema = z.object({
  isVip: z.boolean(),
});

export const CustomerParamsSchema = z.object({
  id: z.string().guid(),
});

export const CustomerQuerySchema = z.object({
  phone: z
    .string()
    .regex(/^\+?[0-9]{7,15}$/)
    .optional(),
  // Recherche libre de l'écran Clients : un nom, ou un numéro saisi comme on le tape (« 06 12 34 56 78 »,
  // « 0612 », « +33 6… »), entier ou en partie. `phone` reste l'égalité exacte en E.164.
  search: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  isVip: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  // Statut et visites honorées (365 j) : calculés sur les réservations, réservés à CRM Pro.
  lifecycle: z.enum(['new', 'active', 'regular', 'books_often', 'at_risk', 'dormant']).optional(),
  minHonored365d: z.coerce.number().int().min(0).max(10_000).optional(),
  // « recent » = dernier contact (défaut) ; les deux autres sont calculés, réservés à CRM Pro.
  sort: z.enum(['recent', 'visits365d', 'lastVisit']).optional(),
});

export type CreateCustomerInput = z.infer<typeof CreateCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof UpdateCustomerSchema>;
export type CustomerQuery = z.infer<typeof CustomerQuerySchema>;
