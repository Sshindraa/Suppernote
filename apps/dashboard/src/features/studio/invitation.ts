/**
 * Invitation d'un service à partir des seuls faits confirmés (date, heures, menu, prix).
 * La seule consigne retenue est l'ordre du prix dans l'objet : jamais un texte ni un montant.
 */
import { formatEUR } from '@/lib/format';

export type ServicePeriod = 'midi' | 'soir';
export type SubjectOrder = 'DEFAULT' | 'PRICE_FIRST';

function clock(iso: string, timeZone: string): { hour: number; minute: string } {
  const parts = new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '00';
  return { hour: Number(part('hour')), minute: part('minute') };
}

export function servicePeriod(startsAt: string, timeZone: string): ServicePeriod {
  return clock(startsAt, timeZone).hour < 16 ? 'midi' : 'soir';
}

/** « de 12 h à 14 h », à l'heure du restaurant. */
export function formatServiceHours(service: {
  startsAt: string;
  endsAt: string;
  timezone: string;
}): string {
  const label = (iso: string) => {
    const { hour, minute } = clock(iso, service.timezone);
    return minute === '00' ? `${hour} h` : `${hour} h ${minute}`;
  };
  return `de ${label(service.startsAt)} à ${label(service.endsAt)}`;
}

export function formatDay(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString('fr-FR', options);
}

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** Prix tel que le lit le client : « 16 € », « 14,50 € ». Le dashboard garde son format. */
export function formatPrice(priceCents: number | null | undefined): string | null {
  if (typeof priceCents !== 'number') return null;
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: priceCents % 100 === 0 ? 0 : 2,
  }).format(priceCents / 100);
}

/** Reconnaît aussi « 16,00 € », écrit par les brouillons antérieurs. */
export function startsWithPrice(subject: string, priceCents: number | null | undefined): boolean {
  if (typeof priceCents !== 'number') return false;
  return [formatPrice(priceCents)!, formatEUR(priceCents / 100)].some((price) =>
    subject.startsWith(price),
  );
}

/** Le message reste vide : les faits sont déjà écrits dans l'invitation. */
export function composeInvitation(args: {
  period: ServicePeriod;
  date: string;
  menu: string;
  priceCents: number | null | undefined;
  order: SubjectOrder;
}): { subject: string; body: string } {
  const moment = `${formatDay(args.date, { weekday: 'long' })} ${args.period}`;
  const dish = args.menu.charAt(0).toLowerCase() + args.menu.slice(1);
  const price = formatPrice(args.priceCents);
  const subject = !price
    ? `${capitalize(moment)} : ${dish}`
    : args.order === 'PRICE_FIRST'
      ? `${price} la formule · ${args.menu} ${moment}`
      : `${capitalize(moment)} : ${dish}, formule à ${price}`;
  return { subject, body: '' };
}
