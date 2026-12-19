import { formatEUR } from '@/lib/format';
import type { Customer } from '@/types/api';
import type { StatusLevel } from '@/components/StatusBadge';

export type BenefitRule = 'ANY' | 'VIP' | 'MIN_VISITS' | 'BIRTHDAY_MONTH' | 'MIN_ESTIMATED_SPEND';
type BenefitStatus = 'ACTIVE' | 'INACTIVE';
type GrantStatus = 'ISSUED' | 'REDEEMED' | 'VOID' | 'EXPIRED';

export type Benefit = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  rule: BenefitRule;
  ruleValue: number | null;
  costCents: number | null;
  currency: string;
  validityDays: number;
  maxUsesPerCustomer: number;
  status: BenefitStatus;
  grantCount: number;
};

export type Grant = {
  id: string;
  benefitId: string;
  customerId: string;
  reservationId: string | null;
  status: GrantStatus;
  issuedAt: string;
  expiresAt: string;
  redeemedAt: string | null;
  voidedAt: string | null;
  redemptionNote: string | null;
  benefit: { key: string; name: string; costCents: number | null; currency: string };
  customerName: string | null;
  phoneLast4: string;
};

export type ListResponse<T> = T[] | { data?: T[] };
export type MutationResponse<T> = { data?: T };
export type IssueResponse = MutationResponse<Grant & { code: string | null; replayed: boolean }>;

export const RULE_LABELS: Record<BenefitRule, string> = {
  ANY: 'Tous les clients',
  VIP: 'Clients VIP',
  MIN_VISITS: 'Nombre de visites',
  BIRTHDAY_MONTH: 'Mois de l’anniversaire',
  MIN_ESTIMATED_SPEND: 'Dépense sur 12 mois',
};

export function unwrapList<T>(response: ListResponse<T>): T[] {
  if (Array.isArray(response)) return response;
  if (!Array.isArray(response.data)) throw new Error('Données indisponibles. Réessayez.');
  return response.data;
}

export function formatEur(cents: number | null): string {
  if (cents === null || !Number.isFinite(cents)) return 'Non renseigné';
  return formatEUR(cents / 100);
}

export function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('fr-FR', { dateStyle: 'medium' });
}

export function formatCustomerPhone(phone: string | null | undefined): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits ? '•••• ' + digits.slice(-4).padStart(4, '•') : 'Téléphone non renseigné';
}

export function formatCustomerLabel(customer: Customer): string {
  return (customer.name?.trim() || 'Client sans nom') + ' · ' + formatCustomerPhone(customer.phone);
}

export function benefitRuleSummary(benefit: Pick<Benefit, 'rule' | 'ruleValue'>): string {
  if (benefit.rule === 'MIN_VISITS') {
    return (
      (benefit.ruleValue ?? 0) + ' visite' + ((benefit.ruleValue ?? 0) > 1 ? 's' : '') + ' minimum'
    );
  }
  if (benefit.rule === 'MIN_ESTIMATED_SPEND') {
    return 'Au moins ' + formatEur(benefit.ruleValue) + ' dépensés sur 365 jours';
  }
  return RULE_LABELS[benefit.rule];
}

export function grantStatusLabel(status: GrantStatus): string {
  return { ISSUED: 'À utiliser', REDEEMED: 'Utilisé', VOID: 'Annulé', EXPIRED: 'Expiré' }[status];
}

export function grantStatusLevel(status: GrantStatus): StatusLevel {
  if (status === 'REDEEMED') return 'done';
  if (status === 'ISSUED') return 'progress';
  if (status === 'VOID') return 'error';
  return 'neutral';
}
