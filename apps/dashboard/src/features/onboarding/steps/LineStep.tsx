'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Info,
  Loader2,
  Pencil,
  RefreshCw,
  X,
} from 'lucide-react';
import { StatusBadge, type StatusLevel } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  FORWARDING_CANCEL_CODE,
  normalizePhone,
  type ForwardingStatus,
  type RestaurantLineType,
} from '@suppernote/shared';
import { useOnboarding } from '../onboarding-provider';
import {
  detectLineType,
  digitGroups,
  isValidPhoneInput,
  lineGuide,
  toNationalDisplay,
  type LineGuide,
} from '../phone-format';
import { ForwardingVerifyCard, type ForwardingVerificationState } from './ForwardingVerifyCard';

/** Réponse de `GET /restaurant/line` : le statut vient de l'API, jamais des tâches d'onboarding. */
type LinePayload = {
  suppernotePhone: string | null;
  publicPhone: string | null;
  lineType: RestaurantLineType | null;
  forwardingCancelCode: string;
  forwardingStatus: ForwardingStatus;
  forwardingConfiguredAt: string | null;
  forwardingVerifiedAt: string | null;
  verification?: ForwardingVerificationState | null;
};

type GuideMethod = 'ussd' | 'portal' | 'ipbx' | 'hosted' | 'ai';

const LINE_TYPE_OPTIONS = [
  {
    value: 'fixe_box',
    label: 'Une ligne fixe avec une box (Bbox, Orange, SFR, Free)',
    method: 'ussd',
  },
  {
    value: 'fixe_pro_portail',
    label: 'Une ligne fixe pro avec espace client (Bouygues Pro, Orange Pro…)',
    method: 'portal',
  },
  { value: 'mobile', label: 'Un téléphone portable', method: 'ussd' },
  {
    value: 'standard_ipbx',
    label: 'Un standard téléphonique / plusieurs postes',
    method: 'ipbx',
  },
  {
    value: 'standard_pro_heberge',
    label: 'Un standard téléphonique hébergé chez mon opérateur (Mon Standard Pro, centrex…)',
    method: 'hosted',
  },
  {
    value: 'standard_operateur_ia',
    label: 'Un standard avec assistant vocal IA, fourni par mon opérateur',
    method: 'ai',
  },
  {
    value: 'voip_pro',
    label: 'Une ligne pro type Aircall, Ringover, OVH',
    method: 'portal',
  },
  { value: 'inconnu', label: 'Je ne sais pas', method: 'ussd' },
] as const satisfies ReadonlyArray<{
  value: RestaurantLineType;
  label: string;
  method: GuideMethod;
}>;

const STATUS_COPY: Record<ForwardingStatus, { level: StatusLevel; label: string }> = {
  non_demande: { level: 'neutral', label: 'Ligne pas encore configurée' },
  declare: {
    level: 'progress',
    label: 'En attente de vérification — nous devons constater un appel',
  },
  verifie: { level: 'done', label: 'Votre ligne est vérifiée par un appel' },
};

const OPERATORS = ['Orange', 'SFR', 'Bouygues', 'Free'] as const;

const SUPPORT_MAILTO =
  'mailto:hello@suppernote.com?subject=' + encodeURIComponent('Renvoi d’appel : être rappelé');

function methodOf(lineType: RestaurantLineType): GuideMethod {
  return LINE_TYPE_OPTIONS.find((option) => option.value === lineType)?.method ?? 'ussd';
}

/** Pour « Je ne sais pas », le numéro public départage portable et fixe. */
function guidePhoneType(lineType: RestaurantLineType, publicPhone: string | null) {
  if (lineType === 'mobile') return 'mobile' as const;
  if (lineType === 'fixe_box') return 'fixed' as const;
  return detectLineType(publicPhone ?? '') === 'mobile' ? ('mobile' as const) : ('fixed' as const);
}

function CopyCodeButton({
  value,
  label,
  onCopied,
}: {
  value: string;
  label: string;
  onCopied: (ok: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      onCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      onCopied(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      aria-label={copied ? 'Copié' : label}
      onClick={() => void copy()}
      className="h-9 shrink-0 rounded-full bg-card px-3 text-xs transition-all duration-200"
    >
      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      {copied ? 'Copié' : 'Copier'}
    </Button>
  );
}

function GuideCode({
  guide,
  stop,
  onCopied,
}: {
  guide: LineGuide;
  stop: string;
  onCopied: (ok: boolean) => void;
}) {
  return (
    <div className="rounded-2xl border border-border bg-muted/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <code className="font-mono text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          <span className="sr-only">{guide.code}</span>
          <span aria-hidden className="flex flex-wrap items-baseline gap-x-2">
            {guide.parts[0] && <span>{guide.parts[0]}</span>}
            <span className="flex flex-wrap gap-x-1.5">
              {digitGroups(guide.parts[1]).map((group, index) => (
                <span key={index}>{group}</span>
              ))}
            </span>
            {guide.parts[2] && <span>{guide.parts[2]}</span>}
          </span>
        </code>
        <CopyCodeButton value={guide.code} label="Copier le code" onCopied={onCopied} />
      </div>
      <p className="mt-3 flex items-start gap-2 text-xs leading-5 text-muted-foreground">
        <Info size={14} className="mt-0.5 shrink-0" aria-hidden />
        {guide.help}
      </p>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">
        Désactivation à tout moment : <code className="font-mono text-foreground">{stop}</code>
      </p>
    </div>
  );
}

function DestinationNumber({
  phone,
  onCopied,
}: {
  phone: string;
  onCopied: (ok: boolean) => void;
}) {
  return (
    <div className="rounded-2xl border border-border bg-muted/40 p-4">
      <p className="text-xs text-muted-foreground">Numéro de destination</p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <code className="font-mono text-xl font-semibold tabular-nums text-foreground">
          {toNationalDisplay(phone)}
        </code>
        <CopyCodeButton value={phone} label="Copier le numéro" onCopied={onCopied} />
      </div>
    </div>
  );
}

export function LineStep({ onContinue }: { onContinue: () => void }) {
  const { get, patch, post, orgId } = useApi();
  const { setRestaurantDraft, state } = useOnboarding();
  const numberAfterPayment = Boolean(state?.restaurant.numberAfterPayment);

  const [line, setLine] = useState<LinePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chosenLineType, setChosenLineType] = useState<RestaurantLineType | null>(null);
  const [savingLineType, setSavingLineType] = useState(false);
  const [lineTypeError, setLineTypeError] = useState<string | null>(null);
  const [phoneInput, setPhoneInput] = useState('');
  const [editingPhone, setEditingPhone] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [savingPhone, setSavingPhone] = useState(false);
  const [declaring, setDeclaring] = useState(false);
  const [declareError, setDeclareError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setLine(await get<LinePayload>('restaurant/line'));
    } catch (reason: unknown) {
      setLoadError(
        reason instanceof Error && reason.message
          ? reason.message
          : 'Impossible de charger votre ligne pour le moment.',
      );
    } finally {
      setLoading(false);
    }
  }, [get]);

  useEffect(() => {
    void load();
  }, [load]);

  const publicPhone = line?.publicPhone ?? null;
  const suppernotePhone = line?.suppernotePhone ?? null;
  const lineType = chosenLineType ?? line?.lineType ?? null;
  const method = lineType ? methodOf(lineType) : null;
  const guide =
    lineType && suppernotePhone && method === 'ussd'
      ? lineGuide(guidePhoneType(lineType, publicPhone), suppernotePhone)
      : null;
  const status = line?.forwardingStatus ?? 'non_demande';
  const statusCopy = STATUS_COPY[status];
  const cancelCode = line?.forwardingCancelCode ?? FORWARDING_CANCEL_CODE;
  const showPhoneForm = !publicPhone || editingPhone;

  function onCopied(ok: boolean) {
    setCopyError(!ok);
  }

  async function chooseLineType(value: RestaurantLineType) {
    setChosenLineType(value);
    setLineTypeError(null);
    setSavingLineType(true);
    try {
      await patch(`restaurants/${orgId}`, { lineType: value });
      setLine((current) => (current ? { ...current, lineType: value } : current));
    } catch {
      setLineTypeError(
        'Le type de ligne n’a pas été enregistré. Vous pouvez continuer quand même.',
      );
    } finally {
      setSavingLineType(false);
    }
  }

  async function savePhone(event: FormEvent) {
    event.preventDefault();
    if (!isValidPhoneInput(phoneInput)) {
      setPhoneError('Saisissez un numéro valide, par exemple 01 23 45 67 89.');
      return;
    }
    const phoneE164 = normalizePhone(phoneInput);
    if (phoneE164 === publicPhone) {
      setEditingPhone(false);
      return;
    }
    setSavingPhone(true);
    setPhoneError(null);
    try {
      await patch(`restaurants/${orgId}`, { phoneE164 });
      setLine((current) => (current ? { ...current, publicPhone: phoneE164 } : current));
      setRestaurantDraft({ phoneE164 });
      setEditingPhone(false);
    } catch {
      setPhoneError('Impossible d’enregistrer le numéro. Réessayez.');
    } finally {
      setSavingPhone(false);
    }
  }

  async function declareForwarding() {
    setDeclaring(true);
    setDeclareError(null);
    try {
      setLine(await post<LinePayload>('restaurant/line/forwarding'));
    } catch (reason: unknown) {
      const code = (reason as { code?: string }).code;
      setDeclareError(
        code === 'NO_PHONE_ASSIGNED'
          ? 'Votre numéro Suppernote n’est pas encore attribué.'
          : code === 'PUBLIC_PHONE_REQUIRED'
            ? 'Renseignez d’abord le numéro de votre restaurant.'
            : 'La déclaration n’a pas été enregistrée. Réessayez.',
      );
    } finally {
      setDeclaring(false);
    }
  }

  function startEditingPhone() {
    setPhoneInput(toNationalDisplay(publicPhone ?? ''));
    setPhoneError(null);
    setEditingPhone(true);
  }

  const focusPublicPhone = useCallback(() => {
    setEditingPhone(true);
  }, []);

  // Après « Renseignez d’abord le numéro », le curseur doit être dans le champ, pas sur le bouton.
  useEffect(() => {
    if (!editingPhone) return;
    document.getElementById('line-public-phone')?.focus();
  }, [editingPhone]);

  return (
    <div className="flex w-full min-w-0 flex-col gap-6">
      {loading && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 size={15} className="animate-spin" aria-hidden /> Chargement de votre ligne…
        </p>
      )}

      {!loading && loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-2xl border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive"
        >
          <span className="min-w-0 flex-1">{loadError}</span>
          <Button
            type="button"
            variant="outline"
            onClick={() => void load()}
            className="h-9 rounded-full bg-card px-3 text-xs transition-all duration-200"
          >
            <RefreshCw size={14} aria-hidden /> Réessayer
          </Button>
        </div>
      )}

      {!loading && !loadError && line && (
        <>
          <section
            aria-label="État de votre ligne"
            className="rounded-[1.75rem] border border-border bg-card p-5"
          >
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge level={statusCopy.level}>{statusCopy.label}</StatusBadge>
              {status === 'verifie' && line.forwardingVerifiedAt && (
                <span className="text-xs text-muted-foreground">
                  Constatée le {new Date(line.forwardingVerifiedAt).toLocaleDateString('fr-FR')}.
                </span>
              )}
              {status === 'declare' && (
                <span className="text-xs text-muted-foreground">
                  Aucune coche verte tant que l’appel n’a pas été constaté.
                </span>
              )}
            </div>

            <div className="mt-5">
              <p className="text-sm font-medium">Le numéro que vos clients composent</p>
              {!showPhoneForm ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="text-lg font-medium tabular-nums">
                    {toNationalDisplay(publicPhone ?? '')}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={startEditingPhone}
                    aria-label="Modifier le numéro du restaurant"
                    className="h-8 rounded-full px-2.5 text-xs text-muted-foreground transition-all duration-200"
                  >
                    <Pencil size={13} aria-hidden /> Modifier
                  </Button>
                </div>
              ) : (
                <form onSubmit={savePhone} noValidate className="mt-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id="line-public-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      aria-label="Numéro du restaurant"
                      placeholder="01 23 45 67 89"
                      value={phoneInput}
                      onChange={(event) => {
                        setPhoneInput(event.target.value);
                        setPhoneError(null);
                      }}
                      aria-invalid={Boolean(phoneError)}
                      aria-describedby={phoneError ? 'line-public-phone-error' : undefined}
                      className="h-10 w-48 rounded-full tabular-nums"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={savingPhone}
                      className="h-10 rounded-full px-4 text-xs transition-all duration-200"
                    >
                      {savingPhone && <Loader2 className="animate-spin" size={14} aria-hidden />}
                      Valider
                    </Button>
                    {editingPhone && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setEditingPhone(false);
                          setPhoneError(null);
                        }}
                        aria-label="Annuler la modification"
                        className="size-10 rounded-full p-0 text-muted-foreground transition-all duration-200"
                      >
                        <X size={15} aria-hidden />
                      </Button>
                    )}
                  </div>
                  {phoneError && (
                    <p
                      id="line-public-phone-error"
                      role="alert"
                      className="mt-2 text-xs leading-5 text-destructive"
                    >
                      {phoneError}
                    </p>
                  )}
                </form>
              )}
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                Vos clients continuent d’appeler ce numéro. Suppernote répond à leur place.
              </p>
            </div>
          </section>

          {!suppernotePhone ? (
            <section
              role="status"
              aria-label="Numéro Suppernote en préparation"
              className="rounded-[1.75rem] border border-border bg-card p-5"
            >
              <h3 className="text-lg font-semibold">
                {numberAfterPayment
                  ? 'Votre numéro vient avec votre abonnement'
                  : 'Votre numéro Suppernote est en préparation'}
              </h3>
              <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
                {numberAfterPayment
                  ? 'Il vous est attribué après votre premier paiement. Vous pouvez continuer et revenir régler le renvoi à ce moment-là.'
                  : 'L’équipe Suppernote doit vous attribuer un numéro pour activer le renvoi. Vous pouvez continuer et revenir sur cet écran plus tard.'}
              </p>
            </section>
          ) : (
            <>
              <ForwardingVerifyCard
                line={line}
                onLineUpdate={(next) =>
                  setLine((current) => (current ? { ...current, ...next } : current))
                }
                onFocusPublicPhone={focusPublicPhone}
              />

              <section
                aria-label="Type de ligne"
                className="rounded-[1.75rem] border border-border bg-card p-5"
              >
                <h3 className="text-sm font-medium">
                  Sur quel type de ligne vos clients vous appellent-ils aujourd’hui ?
                </h3>
                <div
                  role="radiogroup"
                  aria-label="Type de ligne"
                  className="mt-3 grid gap-2 md:grid-cols-2"
                >
                  {LINE_TYPE_OPTIONS.map((option) => {
                    const active = lineType === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => void chooseLineType(option.value)}
                        className={cn(
                          'flex min-h-12 items-center rounded-2xl border px-4 py-3 text-left text-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                          active
                            ? 'border-foreground bg-foreground text-background'
                            : 'border-border text-muted-foreground hover:border-foreground/30 hover:bg-muted/50 hover:text-foreground',
                        )}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                {savingLineType && (
                  <p role="status" className="mt-2 text-xs text-muted-foreground">
                    Enregistrement du type de ligne…
                  </p>
                )}
                {lineTypeError && (
                  <p role="alert" className="mt-2 text-xs text-destructive">
                    {lineTypeError}
                  </p>
                )}
              </section>

              {!lineType && (
                <p className="rounded-2xl border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
                  Choisissez votre type de ligne pour afficher les instructions de renvoi.
                </p>
              )}

              {lineType && guide && (
                <section
                  id="line-forwarding-guide"
                  aria-label="Code à composer"
                  className="rounded-[1.75rem] border border-border bg-card p-5"
                >
                  <h3 className="text-sm font-medium">Code à composer</h3>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{guide.title}</p>
                  <div className="mt-3">
                    <GuideCode guide={guide} stop={cancelCode} onCopied={onCopied} />
                  </div>
                </section>
              )}

              {lineType && method === 'portal' && (
                <section
                  id="line-forwarding-guide"
                  aria-label="Activer le renvoi dans l’espace client"
                  className="rounded-[1.75rem] border border-border bg-card p-5"
                >
                  <h3 className="text-sm font-medium">Dans l’espace client de votre opérateur</h3>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    Téléphonie → Renvoi d’appel → Renvoi inconditionnel vers{' '}
                    <span className="font-medium text-foreground">
                      {toNationalDisplay(suppernotePhone)}
                    </span>
                    .
                  </p>
                  {lineType === 'fixe_pro_portail' && (
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      Si votre pack inclut un standard ou un serveur vocal, posez le renvoi sur la
                      branche « réservations », pas sur la ligne entière.
                    </p>
                  )}
                  <div className="mt-3">
                    <DestinationNumber phone={suppernotePhone} onCopied={onCopied} />
                  </div>
                </section>
              )}

              {lineType && method === 'hosted' && (
                <section
                  id="line-forwarding-guide"
                  aria-label="Router les appels depuis votre standard"
                  className="rounded-[1.75rem] border border-border bg-card p-5"
                >
                  <h3 className="text-sm font-medium">Dans l’espace client de votre opérateur</h3>
                  <ol className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
                    <li>1. Ouvrez la rubrique Téléphonie / Standard de votre espace client.</li>
                    <li>
                      2. Ajoutez le numéro{' '}
                      <span className="font-medium text-foreground">
                        {toNationalDisplay(suppernotePhone)}
                      </span>{' '}
                      comme destination — idéalement uniquement pour les réservations, pour que
                      votre équipe garde le reste des appels.
                    </li>
                    <li>
                      3. Si vous ne trouvez pas, demandez à être rappelé : nous le faisons avec
                      vous.
                    </li>
                  </ol>
                  <div className="mt-3">
                    <DestinationNumber phone={suppernotePhone} onCopied={onCopied} />
                  </div>
                </section>
              )}

              {lineType && method === 'ipbx' && (
                <section
                  id="line-forwarding-guide"
                  aria-label="Renvoi depuis votre standard"
                  className="rounded-[1.75rem] border border-border bg-card p-5"
                >
                  <h3 className="text-sm font-medium">
                    Demandez à la personne qui gère votre standard
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    Le renvoi se configure sur le standard, pas sur un téléphone. Demandez-lui de
                    router les appels vers{' '}
                    <span className="font-medium text-foreground">
                      {toNationalDisplay(suppernotePhone)}
                    </span>
                    .
                  </p>
                  <div className="mt-3">
                    <DestinationNumber phone={suppernotePhone} onCopied={onCopied} />
                  </div>
                </section>
              )}

              {lineType && method === 'ai' && (
                <section
                  id="line-forwarding-guide"
                  aria-label="Accueil téléphonique automatisé"
                  className="rounded-[1.75rem] border border-border bg-card p-5"
                >
                  <h3 className="text-sm font-medium">
                    Votre opérateur fournit déjà un accueil automatisé
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    Suppernote peut le remplacer — dans ce cas, il faudra désactiver cette option
                    chez votre opérateur — ou s’y brancher. Nous en parlons avec vous avant toute
                    configuration.
                  </p>
                  <Button
                    asChild
                    variant="outline"
                    className="mt-3 h-10 rounded-full transition-all duration-200"
                  >
                    <a href={SUPPORT_MAILTO}>Être rappelé</a>
                  </Button>
                </section>
              )}

              {lineType && (
                <section
                  aria-label="Points de vigilance"
                  className="rounded-[1.75rem] border border-border bg-muted/40 p-5"
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle
                      size={17}
                      className="mt-0.5 shrink-0 text-foreground/70"
                      aria-hidden
                    />
                    <div className="space-y-2 text-sm leading-6 text-muted-foreground">
                      <p>
                        <span className="font-medium text-foreground">Renvoi inconditionnel.</span>{' '}
                        Un renvoi conditionnel (occupé ou sans réponse) ne suffit pas : votre ligne
                        sonnerait d’abord et l’assistant ne décrocherait jamais.
                      </p>
                      <p>
                        <span className="font-medium text-foreground">
                          Une déclaration n’est pas une preuve.
                        </span>{' '}
                        Le statut « vérifiée » n’apparaît qu’après un appel constaté par Suppernote.
                      </p>
                    </div>
                  </div>
                </section>
              )}

              {lineType && method === 'ussd' && (
                <section
                  aria-label="Instructions par opérateur"
                  className="rounded-[1.75rem] border border-border bg-card p-5"
                >
                  <h3 className="text-sm font-medium">Selon votre opérateur</h3>
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    {OPERATORS.map((operator) => (
                      <section
                        key={operator}
                        aria-label={`Instructions ${operator}`}
                        className="rounded-2xl border border-border p-4"
                      >
                        <h4 className="text-sm font-medium">{operator}</h4>
                        <code className="mt-2 block select-all break-all font-mono text-sm text-foreground">
                          {guide?.code}
                        </code>
                        <p className="mt-2 text-xs leading-5 text-muted-foreground">
                          Si le code n’est pas reconnu, activez le renvoi depuis votre espace client{' '}
                          {operator}, rubrique Renvoi d’appel.
                        </p>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">
                          Les offres pro passent souvent uniquement par le portail web de
                          l’opérateur.
                        </p>
                      </section>
                    ))}
                  </div>
                </section>
              )}

              {copyError && (
                <p role="alert" className="text-sm text-destructive">
                  La copie n’a pas fonctionné. Sélectionnez le code pour le copier ou composez-le
                  directement.
                </p>
              )}

              {status === 'non_demande' ? (
                <div className="flex flex-col gap-3 rounded-[1.75rem] border border-border bg-card p-5">
                  <p className="text-sm leading-6 text-muted-foreground">
                    Une fois le renvoi activé chez votre opérateur, déclarez-le ici. Nous
                    vérifierons ensuite par un appel.
                  </p>
                  <div>
                    <Button
                      type="button"
                      onClick={() => void declareForwarding()}
                      disabled={declaring || !publicPhone}
                      className="h-11 rounded-full px-5 transition-all duration-200"
                    >
                      {declaring && <Loader2 className="animate-spin" size={15} aria-hidden />}
                      J’ai activé le renvoi
                    </Button>
                  </div>
                  {!publicPhone && (
                    <p className="text-xs leading-5 text-muted-foreground">
                      Renseignez d’abord le numéro de votre restaurant.
                    </p>
                  )}
                  {declareError && (
                    <p role="alert" className="text-sm text-destructive">
                      {declareError}
                    </p>
                  )}
                </div>
              ) : (
                <p className="rounded-[1.75rem] border border-border bg-card p-5 text-sm leading-6 text-muted-foreground">
                  {status === 'verifie'
                    ? 'Votre ligne est vérifiée : les appels de vos clients arrivent bien chez Suppernote.'
                    : 'Déclaration enregistrée. Nous devons encore constater un appel avant de vérifier votre ligne.'}
                </p>
              )}
            </>
          )}
        </>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          type="button"
          variant="ghost"
          onClick={onContinue}
          className="h-11 rounded-full text-muted-foreground transition-all duration-200"
        >
          Plus tard
        </Button>
        <Button
          type="button"
          onClick={onContinue}
          className="h-11 rounded-full px-6 transition-all duration-200"
        >
          Continuer <ArrowRight size={15} aria-hidden />
        </Button>
      </div>
    </div>
  );
}
