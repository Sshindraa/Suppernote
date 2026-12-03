import { z } from 'zod';
import { isRealIsoDate } from '@suppernote/shared';

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MINUTES_PER_DAY = 24 * 60;
const BOOKING_STEP_MINUTES = 30;
const LATEST_OVERNIGHT_CLOSE = 6 * 60;

// lastBooking: dernière heure de début de réservation du service, optionnelle pour rester
// compatible avec les horaires déjà enregistrés (absente = dernier créneau avant la fermeture).
const OpeningHourPeriodSchema = z.object({
  open: z.string().regex(TIME_PATTERN),
  close: z.string().regex(TIME_PATTERN),
  lastBooking: z.string().regex(TIME_PATTERN).optional(),
});

export const OpeningHoursDaySchema = z
  .object({
    open: z.string().regex(TIME_PATTERN),
    close: z.string().regex(TIME_PATTERN),
    lastBooking: z.string().regex(TIME_PATTERN).optional(),
    services: z.array(OpeningHourPeriodSchema).length(2).optional(),
    slots: z.array(OpeningHourPeriodSchema).max(2).optional(),
  })
  .superRefine((day, context) => {
    const periods = day.slots?.length
      ? day.slots
      : day.services?.length
        ? day.services
        : [{ open: day.open, close: day.close, lastBooking: day.lastBooking }];
    const first = periods[0];
    const last = periods.at(-1);
    if (!first || !last) return;

    if (day.open !== first.open || day.close !== last.close) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Les heures principales doivent correspondre aux bornes des services.',
      });
    }

    if (
      day.lastBooking !== undefined &&
      (day.slots?.length || day.services?.length) &&
      day.lastBooking !== last.lastBooking
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'La dernière réservation du jour doit correspondre à celle du dernier service.',
      });
    }

    let previousStart: number | null = null;
    let previousEnd: number | null = null;
    for (const period of periods) {
      const open = toMinutes(period.open);
      let close = toMinutes(period.close);
      if (close === open || (close < open && close > LATEST_OVERNIGHT_CLOSE)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'La fermeture doit suivre l’ouverture, au plus tard à 06:00 le lendemain.',
        });
        continue;
      }
      if (close < open) close += MINUTES_PER_DAY;

      if (period.lastBooking !== undefined) {
        let lastBooking = toMinutes(period.lastBooking);
        if (lastBooking < open) lastBooking += MINUTES_PER_DAY;
        if (lastBooking >= close || (lastBooking - open) % BOOKING_STEP_MINUTES !== 0) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message:
              'La dernière réservation doit tomber dans le service, par pas de 30 minutes, avant la fermeture.',
          });
        }
      }

      let start = open;
      if (previousStart != null && start < previousStart) {
        if ((previousEnd ?? 0) <= MINUTES_PER_DAY) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Les services doivent être indiqués dans l’ordre de la journée.',
          });
        }
        start += MINUTES_PER_DAY;
        close += MINUTES_PER_DAY;
      }
      if (previousEnd != null && start < previousEnd) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Les services se chevauchent.',
        });
      }
      previousStart = start;
      previousEnd = close;
    }
  });

export const OpeningHoursSchema = z.partialRecord(
  z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']),
  z.union([OpeningHoursDaySchema, z.null()]),
);

function toMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

const IsoDateSchema = z.string().refine(isRealIsoDate, 'Date invalide');
const MAX_CLOSURE_DAYS = 366;

/** Fermetures exceptionnelles : journées entières, dates locales, fin >= début. Le tableau remplace l'existant. */
export const ClosuresSchema = z
  .array(
    z
      .object({
        startDate: IsoDateSchema,
        endDate: IsoDateSchema,
        label: z.string().trim().max(80).nullish(),
      })
      .refine((c) => c.endDate >= c.startDate, 'La fin doit suivre le début.')
      .refine(
        (c) =>
          (Date.parse(`${c.endDate}T12:00:00Z`) - Date.parse(`${c.startDate}T12:00:00Z`)) /
            86_400_000 <
          MAX_CLOSURE_DAYS,
        'Une fermeture ne peut pas dépasser un an.',
      ),
  )
  .max(100);
