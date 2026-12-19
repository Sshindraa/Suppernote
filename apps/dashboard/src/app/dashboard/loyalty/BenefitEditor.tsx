import { useState, type FormEvent } from 'react';
import { Check, ChevronDown, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useSiteSelection } from '@/features/sites/site-context';
import { cn } from '@/lib/utils';
import { useApi } from '@/lib/api';
import { getErrorMessage } from '@/types/api';
import {
  RULE_LABELS,
  benefitRuleSummary,
  type Benefit,
  type BenefitRule,
  type MutationResponse,
} from './loyalty';

type BenefitForm = {
  name: string;
  description: string;
  rule: BenefitRule;
  ruleValue: string;
  costEuros: string;
  validityDays: string;
  maxUsesPerCustomer: string;
};

function emptyBenefitForm(): BenefitForm {
  return {
    name: '',
    description: '',
    rule: 'ANY',
    ruleValue: '',
    costEuros: '',
    validityDays: '30',
    maxUsesPerCustomer: '1',
  };
}

function parseEuroCents(value: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const euros = Number(normalized);
  if (!Number.isFinite(euros) || euros < 0) return null;
  const cents = Math.round(euros * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function slugifyBenefitKey(value: string): string {
  const slug = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return /^[a-z][a-z0-9-]{1,47}$/.test(slug) ? slug : 'attention-' + Date.now().toString(36);
}

const templates = [
  { name: 'Café offert', rule: 'MIN_VISITS', ruleValue: '5', detail: 'Dès la 5ᵉ visite' },
  { name: 'Dessert offert', rule: 'BIRTHDAY_MONTH', ruleValue: '', detail: 'Pour un anniversaire' },
  { name: 'Apéritif offert', rule: 'VIP', ruleValue: '', detail: 'Pour vos clients VIP' },
  { name: '', rule: 'ANY', ruleValue: '', detail: 'À personnaliser' },
] as const;

export function BenefitEditor({
  first,
  onCreated,
  onCancel,
}: {
  first: boolean;
  onCreated: (benefit: Benefit) => void;
  onCancel: () => void;
}) {
  const { post } = useApi();
  const { activeSite } = useSiteSelection();
  const [picked, setPicked] = useState(first ? 0 : 3);
  const [drafts, setDrafts] = useState<Record<number, BenefitForm>>({});
  const template = templates[picked];
  const benefitForm = drafts[picked] ?? { ...emptyBenefitForm(), ...template };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function update(patch: Partial<BenefitForm>) {
    setDrafts((previous) => ({ ...previous, [picked]: { ...benefitForm, ...patch } }));
    setError('');
  }
  const { rule, ruleValue, validityDays, maxUsesPerCustomer } = benefitForm;
  const minVisits = rule === 'MIN_VISITS';
  const minSpend = rule === 'MIN_ESTIMATED_SPEND';
  const threshold = minVisits ? Number(ruleValue) : parseEuroCents(ruleValue);
  const condition =
    (minVisits || minSpend) && !threshold
      ? 'Seuil à préciser'
      : benefitRuleSummary({ rule, ruleValue: threshold });
  async function createBenefit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const name = benefitForm.name.trim();
    if (!name) {
      setError('Donnez un nom à cet avantage.');
      return;
    }

    let ruleValue: number | undefined;
    if (benefitForm.rule === 'MIN_VISITS') {
      const value = Number(benefitForm.ruleValue);
      if (!Number.isInteger(value) || value < 1 || value > 1000) {
        setError('Indiquez un nombre entier de 1 à 1 000 visites.');
        return;
      }
      ruleValue = value;
    }
    if (benefitForm.rule === 'MIN_ESTIMATED_SPEND') {
      const value = parseEuroCents(benefitForm.ruleValue);
      if (value === null || value < 1 || value > 5000000) {
        setError('Indiquez une dépense comprise entre 0,01 € et 50 000 €.');
        return;
      }
      ruleValue = value;
    }

    const costText = benefitForm.costEuros.trim();
    const costCents = costText ? parseEuroCents(costText) : undefined;
    if (costCents === null || (costCents ?? 0) > 1000000) {
      setError('Indiquez un coût entre 0 et 10 000 € avec deux décimales maximum.');
      return;
    }

    const validityDays = Number(benefitForm.validityDays);
    if (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > 365) {
      setError('La durée de validité doit être comprise entre 1 et 365 jours.');
      return;
    }

    const maxUsesPerCustomer = Number(benefitForm.maxUsesPerCustomer);
    if (
      !Number.isInteger(maxUsesPerCustomer) ||
      maxUsesPerCustomer < 1 ||
      maxUsesPerCustomer > 100
    ) {
      setError('Le nombre maximum d’utilisations doit être compris entre 1 et 100.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const response = await post<MutationResponse<Benefit>>('loyalty/benefits', {
        key: slugifyBenefitKey(name),
        name,
        description: benefitForm.description.trim() || null,
        rule: benefitForm.rule,
        ...(ruleValue !== undefined ? { ruleValue } : {}),
        ...(costCents !== undefined ? { costCents } : {}),
        validityDays,
        maxUsesPerCustomer,
      });
      if (!response.data?.id) throw new Error('Impossible de confirmer la création de l’avantage.');
      onCreated(response.data);
    } catch (err) {
      setError(getErrorMessage(err, 'Impossible de créer cet avantage. Réessayez.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={createBenefit}
      className="grid items-start gap-5 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-x-8"
    >
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <legend className="text-lg font-semibold sm:text-xl">
          {first ? 'Quel avantage souhaitez-vous offrir ?' : 'Créer un avantage'}
        </legend>
        <div className="grid grid-cols-2 gap-3">
          {templates.map((item, index) => (
            <button
              type="button"
              key={item.rule}
              aria-pressed={picked === index}
              className={cn(
                'relative flex flex-col gap-1 rounded-xl border p-3 pr-7 text-left transition-all duration-200 sm:p-4 sm:pr-9 md:px-3 md:pr-7 lg:p-4 lg:pr-9',
                picked === index
                  ? 'border-foreground bg-muted/60'
                  : 'border-border bg-card hover:border-foreground/50',
              )}
              onClick={() => {
                setPicked(index);
                setError('');
              }}
            >
              <span className="text-sm font-semibold sm:text-base">
                {item.name || 'Autre avantage'}
              </span>
              <span className="text-xs text-muted-foreground sm:text-sm">{item.detail}</span>
              {picked === index && (
                <span className="absolute right-2 top-3 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground lg:right-4 lg:top-4 lg:size-5">
                  <Check className="size-3" strokeWidth={3} aria-hidden />
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="space-y-2">
          <Label htmlFor="benefit-name">Nom de l’avantage</Label>
          <Input
            id="benefit-name"
            value={benefitForm.name}
            maxLength={120}
            required
            onChange={(event) => update({ name: event.target.value })}
            placeholder="Ex. Deux cafés offerts"
          />
        </div>
        <div className={cn('grid items-end gap-4', (minVisits || minSpend) && 'sm:grid-cols-2')}>
          <div className="space-y-2">
            <Label htmlFor="benefit-rule">Qui peut en profiter ?</Label>
            <select
              id="benefit-rule"
              value={rule}
              onChange={(event) =>
                update({ rule: event.target.value as BenefitRule, ruleValue: '' })
              }
              className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {Object.entries(RULE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {(minVisits || minSpend) && (
            <div className="space-y-2">
              <Label htmlFor="rule-value">
                {minVisits ? 'Nombre de visites requis' : 'Dépense cumulée minimale (€)'}
              </Label>
              <Input
                id="rule-value"
                type={minVisits ? 'number' : 'text'}
                min={minVisits ? 1 : undefined}
                max={minVisits ? 1000 : undefined}
                inputMode={minVisits ? 'numeric' : 'decimal'}
                required
                value={ruleValue}
                onChange={(event) => update({ ruleValue: event.target.value })}
                placeholder={minVisits ? '5' : '100,00'}
              />
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="validity">Validité en jours</Label>
            <Input
              id="validity"
              type="number"
              inputMode="numeric"
              min={1}
              max={365}
              required
              value={validityDays}
              onChange={(event) => update({ validityDays: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="uses">Limite par client</Label>
            <Input
              id="uses"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              required
              value={maxUsesPerCustomer}
              onChange={(event) => update({ maxUsesPerCustomer: event.target.value })}
            />
          </div>
        </div>
        <details className="group border-t border-border text-sm">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-medium transition-all duration-200 hover:text-muted-foreground [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 transition-all duration-200 group-open:rotate-180" />
            Coût et consignes pour l’équipe
            <span className="text-xs font-normal text-muted-foreground">Facultatif</span>
          </summary>
          <div className="space-y-4 pb-2 pt-1">
            <div className="space-y-2">
              <Label htmlFor="cost">Coût unitaire estimé (€)</Label>
              <Input
                id="cost"
                inputMode="decimal"
                placeholder="Ex. 2,50"
                value={benefitForm.costEuros}
                onChange={(event) => update({ costEuros: event.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="description">Consignes pour l’équipe</Label>
              <Input
                id="description"
                placeholder="Ex. À proposer en fin de repas"
                maxLength={1000}
                value={benefitForm.description}
                onChange={(event) => update({ description: event.target.value })}
              />
            </div>
          </div>
        </details>
      </fieldset>
      <aside className="min-w-0 space-y-4 rounded-2xl border border-border bg-muted/30 p-4 lg:p-6 md:col-start-2 md:row-span-2 md:row-start-1">
        <h2 className="font-semibold">Aperçu de l’avantage</h2>
        <div className="overflow-hidden rounded-2xl bg-primary text-primary-foreground shadow-sm [overflow-wrap:anywhere]">
          <div className="space-y-3 px-5 py-6 text-center lg:px-7 lg:py-8">
            <p className="text-sm font-medium">{activeSite?.name || 'Votre restaurant'}</p>
            <p className="font-serif text-3xl font-semibold leading-tight lg:text-4xl">
              {benefitForm.name.trim() || 'Votre avantage'}
            </p>
            <p className="text-sm">{condition}</p>
          </div>
          <div
            className="relative mx-3 border-t border-dashed border-primary-foreground/30"
            aria-hidden
          >
            <span className="absolute -left-6 -top-3 size-6 rounded-full bg-background" />
            <span className="absolute -right-6 -top-3 size-6 rounded-full bg-background" />
          </div>
          <div className="grid grid-cols-2 divide-x divide-primary-foreground/15 py-5 text-center text-sm">
            <div className="px-2">
              <p className="text-xs opacity-70">Après attribution</p>
              <p className="mt-1 font-semibold">
                {validityDays || '—'} {Number(validityDays) > 1 ? 'jours' : 'jour'}
              </p>
            </div>
            <div className="px-2">
              <p className="text-xs opacity-70">Par client</p>
              <p className="mt-1 font-semibold">
                {maxUsesPerCustomer || '—'}{' '}
                {Number(maxUsesPerCustomer) > 1 ? 'utilisations' : 'utilisation'}
              </p>
            </div>
          </div>
        </div>
        <div className="space-y-2 pt-1 text-sm">
          <h3 className="font-semibold">Comment ça marche ?</h3>
          <p className="leading-relaxed text-muted-foreground">
            Choisissez un client après la création et remettez-lui son code. L’équipe le valide en
            salle au moment de servir.
          </p>
        </div>
      </aside>
      <div className="space-y-3 md:col-start-1">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {first ? (
            <p className="text-sm text-muted-foreground">Aucun envoi automatique.</p>
          ) : (
            <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
              Annuler
            </Button>
          )}
          <Button type="submit" size="lg" className="w-full rounded-full sm:w-auto" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}Créer l’avantage
          </Button>
        </div>
      </div>
    </form>
  );
}
