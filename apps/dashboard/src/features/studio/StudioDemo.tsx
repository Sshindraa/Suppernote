'use client';

import { DateField } from '@/components/ui/date-field';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  Loader2,
  Megaphone,
  RotateCcw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ChannelPicker } from '@/app/dashboard/marketing/campaigns/new/Message';
import { cn } from '@/lib/utils';
import {
  CREATIVE_PUBLIC_MESSAGES,
  buildCreativePlan,
  checkGenerationGate,
  resolveVisualSelection,
  toPublicCreativeState,
  validateStudioContent,
  visualLabel,
  type PublicCreativeStateName,
  type VisualDirectionId,
} from './creative';
import {
  STUDIO_HOUSES,
  STUDIO_SCENARIOS,
  defaultContentForHouse,
  houseContext,
  scenarioById,
  scenarioServiceDate,
  type StudioHouseKey,
  type StudioScenario,
} from './fixtures';
import {
  changeContextDate,
  clearStudioDemoStorage,
  loadDraft,
  loadPreferences,
  saveDraft,
  savePreferences,
  STUDIO_STORAGE_PREFIX,
  type StudioDemoDraft,
  type StudioHousePreferences,
} from './demo-store';
import { decideStudio } from './intelligence';
import {
  factChanges,
  formerFacts,
  hasStale,
  staleIn,
  staleSentence,
  unrecordedFacts,
  type DraftFacts,
  type DraftProvenance,
  type TextOrigin,
} from './draft-changes';
import {
  composeInvitation,
  formatDay,
  formatPrice,
  formatServiceHours,
  servicePeriod,
  startsWithPrice,
  type SubjectOrder,
} from './invitation';
import { LunchSubjectRule, type RuleNotice } from './LunchSubjectRule';
import { StudioPreview } from './StudioPreview';
import type { StudioContext, StudioDecision, SupportRight, SupportRights } from './types';

const STEPS = ['Objectif', 'Clients', 'Message', 'Vérification'];

function operatingDateOf(context: StudioContext): string {
  return context.service.id.split(':')[1] ?? '2026-12-10';
}

function dateLabelOf(context: StudioContext): string {
  const period = servicePeriod(context.service.startsAt, context.service.timezone);
  const date = new Date(`${operatingDateOf(context)}T12:00:00`);
  if (Number.isNaN(date.getTime())) return `Jeudi 10 décembre, le ${period}`;
  const formatted = date.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  return `${formatted.charAt(0).toUpperCase()}${formatted.slice(1)}, le ${period}`;
}

/** Proposition tant que le gérant n’a rien réécrit : elle suit toujours les faits du jour. */
function proposalFor(
  houseKey: StudioHouseKey,
  context: StudioContext,
  scenario: StudioScenario,
  order: SubjectOrder,
) {
  if (!scenario.week) return defaultContentForHouse(STUDIO_HOUSES[houseKey]);
  return composeInvitation({
    period: servicePeriod(context.service.startsAt, context.service.timezone),
    date: operatingDateOf(context),
    menu: context.offer?.title ?? '',
    priceCents: context.offer?.priceCents,
    order,
  });
}

/** Brouillons antérieurs : une clé par maison. Semaines rejouables : une clé par service daté. */
function occurrenceOf(scenario: StudioScenario): string | undefined {
  return scenario.week ? `${scenario.week.date}:${scenario.week.service}` : undefined;
}

function defaultOrder(scenario: StudioScenario, preferences: StudioHousePreferences): SubjectOrder {
  return scenario.week?.service === 'midi' && preferences.lunchSubjectOrder === 'PRICE_FIRST'
    ? 'PRICE_FIRST'
    : 'DEFAULT';
}

/** Droits de la photo simulés au banc, relus à chaque ouverture comme un fait du serveur. */
const PHOTO_RIGHTS: Record<string, { label: string; supports: SupportRights | null }> = {
  declared: { label: 'Déclarés : e-mail et affiche', supports: null },
  email: { label: 'E-mail seulement', supports: { email: 'allowed', poster: 'denied' } },
  poster: { label: 'Affiche seulement', supports: { email: 'denied', poster: 'allowed' } },
  withdrawn: { label: 'Retirés', supports: { email: 'withdrawn', poster: 'withdrawn' } },
  unknown: { label: 'Non établis', supports: {} },
};
const PHOTO_RIGHTS_KEY = `${STUDIO_STORAGE_PREFIX}:bench:photo-rights`;

function loadPhotoRights(): string {
  try {
    const value = window.localStorage.getItem(PHOTO_RIGHTS_KEY);
    return value && value in PHOTO_RIGHTS ? value : 'declared';
  } catch {
    return 'declared';
  }
}

function restrictionSentence(right: SupportRight, support: 'email' | 'poster'): string {
  if (right === 'withdrawn')
    return 'L’autorisation de la photo a été retirée. Invitation sans photo.';
  if (right === 'unknown')
    return 'Le droit d’utiliser la photo n’est pas établi. Invitation sans photo.';
  return support === 'email'
    ? 'La photo n’est pas autorisée dans l’e-mail. Invitation sans photo.'
    : 'La photo n’est pas autorisée sur l’affiche. Affiche sans photo.';
}

/** Signal discret, placé contre le contenu concerné. */
function DraftNote({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      data-testid="draft-note"
      className="mt-2 scroll-mb-32 scroll-mt-28 border-l-2 border-foreground/40 pl-3 text-xs font-normal text-foreground [overflow-wrap:anywhere]"
    >
      {children}
    </p>
  );
}

function stateTone(state: StudioDecision['state']): string {
  if (state === 'PREPARER') return 'border-border bg-muted/40';
  if (state === 'RETIRER' || state === 'ACCES_REFUSE' || state === 'ERREUR') {
    return 'border-destructive/30 bg-destructive/5';
  }
  return 'border-border bg-muted/30';
}

function CreativeTaskBanner({
  benchState,
  supportRef,
  onKeepCurrent,
  onContinueWithoutImage,
  onDismiss,
}: {
  benchState: 'idle' | 'preparing' | 'failed' | 'uncertain' | 'late_old';
  supportRef: string;
  onKeepCurrent: () => void;
  onContinueWithoutImage: () => void;
  onDismiss: () => void;
}) {
  if (benchState === 'idle') return null;
  const publicMap: Record<Exclude<typeof benchState, 'idle'>, PublicCreativeStateName> = {
    preparing: 'PREPARING',
    failed: 'FAILED',
    uncertain: 'UNCERTAIN',
    late_old: 'READY',
  };
  const publicState = toPublicCreativeState({
    intentId: 'demo-visual-intent',
    publicState: publicMap[benchState],
    currentAssetId: 'demo-affiche-01',
    canRequestAnother: benchState !== 'preparing' && benchState !== 'uncertain',
  });
  if (benchState === 'late_old') {
    return (
      <div role="status" className="rounded-xl border border-border bg-muted/40 p-3 text-sm">
        <p>
          Un résultat tardif d’une ancienne version est arrivé : il a été ignoré. Votre travail
          actuel est intact.
        </p>
        <div className="mt-2">
          <Button type="button" size="sm" variant="outline" onClick={onDismiss}>
            Fermer
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div role="status" className="rounded-xl border border-border bg-muted/40 p-3 text-sm">
      <p>
        {CREATIVE_PUBLIC_MESSAGES[publicState.messageKey] ??
          'Votre visuel est en cours de préparation.'}
      </p>
      {benchState === 'failed' && (
        <p className="mt-1 text-xs text-muted-foreground">Référence d’assistance : {supportRef}</p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {benchState !== 'uncertain' && (
          <Button type="button" size="sm" variant="outline" onClick={onKeepCurrent}>
            Garder le visuel actuel
          </Button>
        )}
        {benchState === 'failed' && (
          <Button type="button" size="sm" variant="ghost" onClick={onContinueWithoutImage}>
            Continuer sans image
          </Button>
        )}
      </div>
    </div>
  );
}

function DecisionPanel({
  decision,
  context,
  onManualCreation,
  onResumeDraft,
  onAnswerConfirm,
  onAnswerOther,
  onAnswerSkip,
  onReviewDate,
  otherDishOpen,
  otherDish,
  onOtherDishChange,
  onOtherDishConfirm,
}: {
  decision: StudioDecision;
  context: StudioContext;
  onManualCreation: () => void;
  onResumeDraft: () => void;
  onAnswerConfirm: () => void;
  onAnswerOther: () => void;
  onAnswerSkip: () => void;
  onReviewDate: () => void;
  otherDishOpen: boolean;
  otherDish: string;
  onOtherDishChange: (value: string) => void;
  onOtherDishConfirm: () => void;
}) {
  const manualAvailable =
    (decision.state === 'SILENCE' &&
      (decision.reasonCode === 'MEMOIRE_ABSENTE' ||
        decision.reasonCode === 'HISTORIQUE_INSUFFISANT')) ||
    (decision.state === 'EXAMINER' && decision.reasonCode === 'CONSTAT_DESCRIPTIF');
  return (
    <div
      role={decision.state === 'ACCES_REFUSE' || decision.state === 'ERREUR' ? 'alert' : 'status'}
      className={cn('rounded-2xl border p-4 sm:p-5', stateTone(decision.state))}
    >
      <p className="text-sm font-semibold">{decision.reasonLabel}</p>
      <p className="mt-1 text-sm text-muted-foreground">{decision.summary}</p>
      {decision.state === 'QUESTION' && decision.question && (
        <div className="mt-3 space-y-2">
          <p className="text-sm font-medium">{decision.question.text}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={onAnswerConfirm}>
              {decision.question.choices[0]?.label}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onAnswerOther}>
              {decision.question.choices[1]?.label}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onAnswerSkip}>
              {decision.question.choices[2]?.label}
            </Button>
          </div>
          {otherDishOpen && (
            <div className="mt-2 space-y-2 rounded-xl border border-border p-3">
              <label className="block text-sm font-medium">
                {context.offer?.priceCents !== undefined
                  ? 'Menu confirmé pour ce service'
                  : 'Nom du plat confirmé pour ce service'}
                <Input
                  className="mt-2"
                  value={otherDish}
                  onChange={(event) => onOtherDishChange(event.target.value)}
                  placeholder="Saisissez le nom exact du plat"
                  maxLength={80}
                />
              </label>
              <Button
                type="button"
                size="sm"
                onClick={onOtherDishConfirm}
                disabled={otherDish.trim().length === 0}
              >
                {context.offer?.priceCents !== undefined
                  ? 'Confirmer ce menu'
                  : 'Confirmer ce plat'}
              </Button>
            </div>
          )}
        </div>
      )}
      {decision.state === 'RETIRER' && (
        <div className="mt-3">
          <Button type="button" variant="outline" onClick={onReviewDate}>
            Revoir la date
          </Button>
        </div>
      )}
      {decision.state === 'REPRENDRE' && (
        <div className="mt-3">
          <Button type="button" variant="outline" onClick={onResumeDraft}>
            Reprendre le brouillon
          </Button>
        </div>
      )}
      {manualAvailable && context.audience.eligibleCount > 0 && (
        <div className="mt-3">
          <Button type="button" variant="outline" onClick={onManualCreation}>
            Créer une invitation manuelle
          </Button>
        </div>
      )}
      {decision.state === 'PREPARER' && decision.facts.length > 0 && (
        <p className="mt-1 text-xs text-muted-foreground">
          {decision.facts.length} faits vérifiables · aucun appel externe
        </p>
      )}
    </div>
  );
}

const noSubscription = () => () => {};

/**
 * Brouillons et droits se lisent dans le navigateur : le rendu serveur ne monte aucune image
 * avant de les connaître.
 */
export default function StudioDemo() {
  const mounted = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  return mounted ? <StudioWorkspace /> : null;
}

function StudioWorkspace() {
  const [houseKey, setHouseKey] = useState<StudioHouseKey>('carmelo');
  const [scenarioId, setScenarioId] = useState('reference');
  const [context, setContext] = useState<StudioContext>(() =>
    houseContext('carmelo', scenarioById('reference')),
  );
  const [step, setStep] = useState(2);
  const house = STUDIO_HOUSES[houseKey];

  const initialDraft = useMemo(() => loadDraft('demo-carmelo'), []);
  const [subjectOverride, setSubjectOverride] = useState<string | null>(
    initialDraft && initialDraft.provenance?.subject !== 'composed' ? initialDraft.subject : null,
  );
  const [bodyOverride, setBodyOverride] = useState<string | null>(
    initialDraft && initialDraft.provenance?.body !== 'composed' ? initialDraft.body : null,
  );
  // Textes repris sans provenance fiable, tant que le gérant n'y a pas touché.
  const [unknownText, setUnknownText] = useState(() => ({
    subject:
      Boolean(initialDraft) && (initialDraft!.provenance?.subject ?? 'unknown') === 'unknown',
    body: Boolean(initialDraft) && (initialDraft!.provenance?.body ?? 'unknown') === 'unknown',
  }));
  /** Textes remplacés par la version actuelle, pour « Annuler ». */
  const [beforeCurrent, setBeforeCurrent] = useState<{
    subject: string | null;
    body: string | null;
    unknown: { subject: boolean; body: boolean };
  } | null>(null);
  const [photoRights, setPhotoRights] = useState(loadPhotoRights);
  const pendingNote = useRef(false);
  const [orderChoice, setOrderChoice] = useState<SubjectOrder | null>(null);
  const [replacedSubject, setReplacedSubject] = useState<string | null>(null);
  const [ruleNotice, setRuleNotice] = useState<RuleNotice>(null);
  const [visualOverride, setVisualOverride] = useState<VisualDirectionId | null>(
    initialDraft?.visualId ?? null,
  );
  const [preferences, setPreferences] = useState<StudioHousePreferences>(() =>
    loadPreferences('demo-carmelo'),
  );
  const [savedDraft, setSavedDraft] = useState<StudioDemoDraft | null>(initialDraft);
  const [restoredNotice, setRestoredNotice] = useState(Boolean(initialDraft));
  const [dateChangedNotice, setDateChangedNotice] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [showSaved, setShowSaved] = useState(false);
  const [benchSaveFailure, setBenchSaveFailure] = useState(false);
  const [benchCreative, setBenchCreative] = useState<
    'idle' | 'preparing' | 'failed' | 'uncertain' | 'late_old'
  >('idle');
  const [imagesBlocked, setImagesBlocked] = useState(false);
  const [posterMode, setPosterMode] = useState<'email' | 'poster'>('email');
  const [otherDishOpen, setOtherDishOpen] = useState(false);
  const [otherDish, setOtherDish] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const ruleRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const [returnToReview, setReturnToReview] = useState(false);

  const decision = useMemo(() => decideStudio(context), [context]);
  const plans = useMemo(() => {
    const { supports } = PHOTO_RIGHTS[photoRights]!;
    const ruled = supports
      ? {
          ...context,
          creative: {
            ...context.creative,
            visualRights: {
              ...context.creative?.visualRights,
              assiette: { allowed: true, rightsValid: true, supports },
            },
          },
        }
      : context;
    const build = (support: 'email' | 'poster') =>
      buildCreativePlan({
        house,
        context: ruled,
        housePreference: preferences.preferredVisualId ?? null,
        support,
      });
    return { email: build('email'), poster: build('poster') };
  }, [house, context, preferences.preferredVisualId, photoRights]);
  // Le choix est unique ; chaque support le revérifie avant tout rendu.
  const visualOn = (support: 'email' | 'poster') =>
    resolveVisualSelection({ plan: plans[support], requestedId: visualOverride }).selectedId;
  const activeSupport = context.channel === 'EMAIL' ? posterMode : 'email';
  const plan = plans[activeSupport];
  const visualId = visualOn(activeSupport);
  const emailVisualId = visualOn('email');
  const chosenVisual = visualOverride ?? preferences.preferredVisualId ?? null;
  const restrictionOn = (support: 'email' | 'poster') => {
    const right =
      context.channel === 'EMAIL' && chosenVisual ? plans[support].restricted[chosenVisual] : null;
    return right ? restrictionSentence(right, support) : null;
  };
  const dateLabel = dateLabelOf(context);
  const scenario = scenarioById(scenarioId);
  const week = scenario.week;
  const period = servicePeriod(context.service.startsAt, context.service.timezone);
  const price = week ? formatPrice(context.offer?.priceCents) : null;
  const ruleRetained =
    Boolean(week) && period === 'midi' && preferences.lunchSubjectOrder === 'PRICE_FIRST';
  const order = orderChoice ?? (ruleRetained ? 'PRICE_FIRST' : 'DEFAULT');
  const proposal = proposalFor(houseKey, context, scenario, order);
  const subject = subjectOverride ?? proposal.subject;
  const body = bodyOverride ?? proposal.body;
  const priceFirst = Boolean(week) && startsWithPrice(subject, context.offer?.priceCents);

  // Faits du jour comparés à ceux du brouillon enregistré.
  const facts: DraftFacts = {
    date: operatingDateOf(context),
    dish: context.offer?.title ?? '',
    priceCents: context.offer?.priceCents ?? null,
  };
  const provenance = savedDraft?.provenance;
  // Sans provenance, la contradiction vient du texte enregistré, pas de sa version en cours.
  const former =
    week && savedDraft && !provenance
      ? unrecordedFacts(`${savedDraft.subject}\n${savedDraft.body}`, facts)
      : formerFacts(provenance, facts);
  const subjectStale = staleIn(subject, former, facts);
  const bodyStale = staleIn(body, former, facts);
  const subjectWarning = staleSentence('Votre objet', subject, subjectStale, facts);
  const bodyWarning = staleSentence('Votre mot', body, bodyStale, facts);
  const changes = factChanges(provenance, facts);
  const subjectUpdated =
    changes.length > 0 && subjectOverride === null && subject !== savedDraft?.subject;
  const takeSubject = unknownText.subject && hasStale(subjectStale);
  const takeBody = unknownText.body && hasStale(bodyStale);
  const unconfirmedPrice =
    Boolean(week) &&
    price === null &&
    !subjectWarning &&
    !bodyWarning &&
    /\d\s?€/.test(`${subject} ${body}`);
  const validation = validateStudioContent({
    subject,
    body,
    channel: context.channel,
    bodyOptional: Boolean(week),
  });
  const day = formatDay(operatingDateOf(context), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  // Une invitation de menu écrit ses faits elle-même : jour, heures locales, prix confirmé.
  const menu = week
    ? {
        when: `${day.charAt(0).toUpperCase()}${day.slice(1)} · ${formatServiceHours(context.service)}`,
        price,
      }
    : null;
  // Le bouton annonce la destination vérifiée ; la démo ne connaît aucune page de menu.
  const bookable =
    context.service.bookingLinkVerified &&
    context.service.bookableForTwo &&
    !context.service.isFull &&
    !context.service.closed &&
    decision.state !== 'RETIRER';
  const cta = bookable ? 'Voir les disponibilités' : null;
  const dishTitle = context.offer?.title ?? house.defaultContent.dishTitle;
  const generationGate = checkGenerationGate({
    context,
    supplementAcknowledged: false,
  });
  const readOnly = decision.state === 'PREPARER' && !decision.permissions.canWrite;
  const showComposer = decision.state === 'PREPARER' || decision.state === 'REPRENDRE';
  const prepared = decision.state === 'PREPARER';
  const saving = saveStatus === 'saving';
  const canVerify = prepared && decision.permissions.canWrite && validation.valid && !saving;
  useEffect(() => {
    const id = pendingFocus.current;
    pendingFocus.current = null;
    const box = id ? document.getElementById(id) : null;
    const field = box?.matches('input, textarea')
      ? box
      : (box?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        box?.querySelector<HTMLElement>('button, input'));
    const target = field ?? headingRef.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: field ? 'center' : 'start' });
  }, [step]);

  function go(index: number) {
    if (saveStatus === 'saving') return;
    const next = Math.max(0, Math.min(3, index));
    if (next === 3) {
      setReturnToReview(false);
      setPosterMode('email');
    }
    setStep(next);
  }

  function edit(targetStep: number, fieldId: string) {
    pendingFocus.current = fieldId;
    setReturnToReview(true);
    go(targetStep);
  }

  /** Seul un texte composé par Studio suit les faits ; tout autre est conservé tel quel. */
  function restoreDraft(draft: StudioDemoDraft | null) {
    const origin = (field: 'subject' | 'body'): TextOrigin | null =>
      draft ? (draft.provenance?.[field] ?? 'unknown') : null;
    setOrderChoice(draft?.subjectOrder ?? null);
    setSubjectOverride(draft && origin('subject') !== 'composed' ? draft.subject : null);
    setBodyOverride(draft && origin('body') !== 'composed' ? draft.body : null);
    setUnknownText({
      subject: origin('subject') === 'unknown',
      body: origin('body') === 'unknown',
    });
    setVisualOverride(draft?.visualId ?? null);
    setBeforeCurrent(null);
    setReplacedSubject(null);
    setRuleNotice(null);
    pendingNote.current = Boolean(draft);
  }

  function openContent(key: StudioHouseKey, nextScenario: StudioScenario) {
    const nextHouse = STUDIO_HOUSES[key];
    const draft = loadDraft(nextHouse.id, undefined, occurrenceOf(nextScenario));
    const nextPreferences = loadPreferences(nextHouse.id);
    setHouseKey(key);
    setPreferences(nextPreferences);
    restoreDraft(draft);
    setSavedDraft(draft);
    setRestoredNotice(Boolean(draft));
    setDateChangedNotice(false);
    setOtherDish('');
    setReturnToReview(false);
  }

  function selectScenario(id: string) {
    const next = scenarioById(id);
    // Les semaines rejouables racontent La Cantine ; la maison peut ensuite être changée.
    const nextKey = next.week && !week ? 'cantine' : houseKey;
    setScenarioId(id);
    setContext(houseContext(nextKey, next));
    if (next.week || week) openContent(nextKey, next);
    setShowSaved(false);
    setSaveStatus('idle');
    setOtherDishOpen(false);
  }

  function selectHouse(nextKey: StudioHouseKey) {
    if (nextKey === houseKey) return;
    setContext(houseContext(nextKey, scenario));
    openContent(nextKey, scenario);
    setShowSaved(false);
    setSaveStatus('idle');
    setOtherDishOpen(false);
  }

  function updateChannel(channel: StudioContext['channel']) {
    setContext((current) => ({
      ...current,
      channel,
      audience: { ...current.audience, channel },
    }));
  }

  function updateDate(nextDate: string) {
    if (!nextDate) return;
    setContext((current) => changeContextDate(current, nextDate));
    setDateChangedNotice(true);
    setOtherDishOpen(false);
  }

  function answerOffer(choice: 'CONFIRM' | 'SKIP') {
    if (choice === 'SKIP') {
      setContext((current) => ({
        ...current,
        policy: {
          ...current.policy,
          dismissedOccurrences: Array.from(
            new Set([...(current.policy.dismissedOccurrences ?? []), current.service.id]),
          ),
        },
      }));
      return;
    }
    setContext((current) => ({
      ...current,
      offer: current.offer
        ? { ...current.offer, confirmed: true, confirmedFor: current.service.id }
        : current.offer,
    }));
  }

  function confirmOtherDish() {
    const title = otherDish.trim();
    if (!title) return;
    setContext((current) => ({
      ...current,
      offer: {
        ref: current.offer?.ref ?? 'demo-manual-offer',
        title,
        confirmedFor: current.service.id,
        validUntil: current.service.endsAt,
        confirmed: true,
        ...(current.offer?.priceCents !== undefined ? { priceCents: null } : {}),
      },
    }));
    setOtherDishOpen(false);
    setOtherDish('');
  }

  function manualCreation() {
    setContext((current) => ({
      ...current,
      origin: 'REQUESTED',
      policy: { ...current.policy, dismissed: false, dismissedOccurrences: [] },
    }));
  }

  function resumeExistingDraft() {
    setContext((current) => ({
      ...current,
      policy: { ...current.policy, equivalentCampaign: null, hasEquivalent: false },
    }));
  }

  /** Remplace seulement les champs contredits d'un brouillon sans provenance. */
  function takeCurrentVersion() {
    setBeforeCurrent({ subject: subjectOverride, body: bodyOverride, unknown: unknownText });
    if (takeSubject) setSubjectOverride(null);
    if (takeBody) setBodyOverride(null);
    setUnknownText({
      subject: unknownText.subject && !takeSubject,
      body: unknownText.body && !takeBody,
    });
  }

  function undoCurrentVersion() {
    if (!beforeCurrent) return;
    setSubjectOverride(beforeCurrent.subject);
    setBodyOverride(beforeCurrent.body);
    setUnknownText(beforeCurrent.unknown);
    setBeforeCurrent(null);
  }

  function updatePhotoRights(value: string) {
    setPhotoRights(value);
    try {
      window.localStorage.setItem(PHOTO_RIGHTS_KEY, value);
    } catch {
      // Sans stockage, le réglage vaut jusqu'au rechargement.
    }
  }

  function applyOrder(next: SubjectOrder) {
    if (subjectOverride !== null) setReplacedSubject(subjectOverride);
    setSubjectOverride(null);
    setUnknownText((current) => ({ ...current, subject: false }));
    setOrderChoice(next);
    setRuleNotice(null);
    ruleRef.current?.focus();
  }

  function restoreSubject() {
    setSubjectOverride(replacedSubject);
    setReplacedSubject(null);
    setOrderChoice(null);
    ruleRef.current?.focus();
  }

  function retainLunchRule() {
    const next: StudioHousePreferences = {
      ...preferences,
      lunchSubjectOrder: 'PRICE_FIRST',
      lunchSubjectSince: context.asOf.slice(0, 10),
    };
    if (benchSaveFailure || !savePreferences(house.id, next)) {
      setRuleNotice('not-saved');
    } else {
      setPreferences(next);
      setOrderChoice(null);
      setRuleNotice(null);
    }
    ruleRef.current?.focus();
  }

  function forgetLunchRule() {
    const next = { ...preferences, lunchSubjectOrder: null, lunchSubjectSince: null };
    if (benchSaveFailure || !savePreferences(house.id, next)) {
      setRuleNotice('not-removed');
    } else {
      // L'invitation ouverte ne change pas quand la règle disparaît.
      setOrderChoice(order);
      setPreferences(next);
      setRuleNotice('removed');
    }
    ruleRef.current?.focus();
  }

  function retainHousePreference() {
    const next = { ...preferences, preferredVisualId: visualId };
    if (savePreferences(house.id, next)) setPreferences(next);
  }

  function removeHousePreference() {
    const next = { ...preferences, preferredVisualId: null };
    if (savePreferences(house.id, next)) setPreferences(next);
  }

  async function handleSave() {
    if (saveStatus === 'saving' || !canVerify) return;
    setSaveStatus('saving');
    await new Promise((resolve) => window.setTimeout(resolve, 180));
    if (benchSaveFailure) {
      setSaveStatus('error');
      return;
    }
    const originOf = (override: string | null, unknown: boolean): TextOrigin =>
      override === null ? 'composed' : unknown ? 'unknown' : 'manual';
    const saved: DraftProvenance = {
      subject: originOf(subjectOverride, unknownText.subject),
      body: originOf(bodyOverride, unknownText.body),
      facts,
      former: {
        prices: [...new Set([...subjectStale.prices, ...bodyStale.prices])],
        dishes: [...new Set([...subjectStale.dishes, ...bodyStale.dishes])],
      },
    };
    const draft: StudioDemoDraft = {
      houseId: house.id,
      houseKey,
      subject,
      body,
      // Le choix du gérant ; chaque support le revérifie à l'affichage.
      visualId: visualOverride ?? emailVisualId,
      provenance: saved,
      operatingDate: operatingDateOf(context),
      ...(week
        ? {
            occurrence: `${operatingDateOf(context)}:${period}`,
            // L'objet enregistré garde son ordre, même si la maison oublie sa règle ensuite.
            subjectOrder: orderChoice ?? (order === 'PRICE_FIRST' ? order : null),
          }
        : {}),
      savedAt: new Date().toISOString(),
      revision: (savedDraft?.revision ?? 0) + 1,
    };
    if (!saveDraft(draft)) {
      setSaveStatus('error');
      return;
    }
    setSavedDraft(draft);
    setBeforeCurrent(null);
    setSaveStatus('saved');
    setShowSaved(true);
  }

  function resumeSavedDraft() {
    if (!savedDraft) return;
    restoreDraft(savedDraft);
    setPosterMode('email');
    setShowSaved(false);
    setSaveStatus('idle');
    setStep(2);
    setRestoredNotice(true);
  }

  function resetDemo() {
    clearStudioDemoStorage();
    setHouseKey('carmelo');
    setScenarioId('reference');
    setContext(houseContext('carmelo', scenarioById('reference')));
    setPreferences({});
    setSubjectOverride(null);
    setBodyOverride(null);
    setOrderChoice(null);
    setReplacedSubject(null);
    setRuleNotice(null);
    setVisualOverride(null);
    setUnknownText({ subject: false, body: false });
    setBeforeCurrent(null);
    setPhotoRights('declared');
    setSavedDraft(null);
    setRestoredNotice(false);
    setShowSaved(false);
    setSaveStatus('idle');
    setStep(2);
    setBenchSaveFailure(false);
    setBenchCreative('idle');
    setImagesBlocked(false);
    setPosterMode('email');
    setDateChangedNotice(false);
    setOtherDishOpen(false);
  }

  // À la reprise, amène le premier point à relire sous les yeux.
  useEffect(() => {
    if (!pendingNote.current || showSaved) return;
    pendingNote.current = false;
    document.querySelector('[data-testid="draft-note"]')?.scrollIntoView?.({ block: 'center' });
  });

  const previewVisible = decision.state !== 'ACCES_REFUSE' && decision.state !== 'ERREUR';
  const showEditorFields = showComposer && previewVisible;
  const showSavedView = showSaved && savedDraft;
  const publicCreativeState = toPublicCreativeState({
    intentId: 'demo-visual-intent',
    publicState:
      benchCreative === 'preparing'
        ? 'PREPARING'
        : benchCreative === 'failed'
          ? 'FAILED'
          : benchCreative === 'uncertain'
            ? 'UNCERTAIN'
            : 'IDLE',
    currentAssetId: visualId === 'texte' ? null : `demo-${visualId}-01`,
  });

  const invitationOn = (support: 'email' | 'poster') => (
    <StudioPreview
      house={house}
      subject={subject}
      body={body}
      dishTitle={dishTitle}
      dateLabel={dateLabel}
      menu={menu}
      cta={cta}
      visualId={visualOn(support)}
      plan={plans[support]}
      mode={support}
      channel={context.channel}
      imagesBlocked={imagesBlocked}
    />
  );

  const previewPane = (
    <div
      ref={previewRef}
      className="order-2 mx-auto min-w-0 w-full max-w-2xl scroll-mt-24 space-y-3 lg:mx-0 lg:max-w-none"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold sm:text-xl">Aperçu</h2>
        {context.channel === 'EMAIL' ? (
          <div className="flex items-center gap-1 rounded-full border border-border bg-muted/60 p-1">
            {(['email', 'poster'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={posterMode === mode}
                onClick={() => setPosterMode(mode)}
                className={cn(
                  'min-h-11 rounded-full px-3 text-xs font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-9',
                  posterMode === mode
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {mode === 'email' ? 'E-mail' : 'Affiche'}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">
            {context.channel === 'SMS' ? 'SMS' : 'WhatsApp'}
          </span>
        )}
      </div>
      {changes.map((change) => (
        <DraftNote key={change}>{change}</DraftNote>
      ))}
      {restrictionOn(activeSupport) && <DraftNote>{restrictionOn(activeSupport)}</DraftNote>}
      {invitationOn(activeSupport)}
      <div className="flex flex-wrap items-center gap-2">
        {(visualId !== 'texte' || imagesBlocked) && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setImagesBlocked((value) => !value)}
          >
            {imagesBlocked ? 'Afficher les images' : 'Voir sans image'}
          </Button>
        )}
        {step === 2 && showEditorFields && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="lg:hidden"
            onClick={() => bodyRef.current?.focus()}
          >
            Revenir au message
          </Button>
        )}
      </div>
      {context.channel === 'EMAIL' && posterMode === 'poster' && (
        <p className="text-xs text-muted-foreground">
          Aperçu d’affiche indicatif. Aucun export n’est disponible dans ce lot.
        </p>
      )}
    </div>
  );

  const channelLabel =
    context.channel === 'EMAIL' ? 'E-mail' : context.channel === 'SMS' ? 'SMS' : 'WhatsApp';
  const reviewRows: Array<{
    label: string;
    value: string;
    note?: string | null;
    step?: number;
    field?: string;
  }> = [
    {
      label: 'Objectif',
      value: context.intent === 'ANNOUNCE_NEWS' ? 'Annoncer une actualité' : 'Remplir un service',
      step: 0,
      field: 'studio-objectif',
    },
    { label: 'Date', value: dateLabel, step: 0, field: 'studio-date' },
    {
      label: 'Clients',
      value: week
        ? `Non choisis (${context.audience.eligibleCount} contacts fictifs autorisés)`
        : `${context.audience.eligibleCount} contacts fictifs éligibles`,
      step: 1,
      field: 'studio-canal',
    },
    { label: 'Canal', value: channelLabel, step: 1, field: 'studio-canal' },
    // Sans choix possible, la ligne reste informative.
    {
      label: 'Visuel',
      value: emailVisualId === 'texte' ? 'Sans image' : visualLabel(emailVisualId),
      note: restrictionOn('email'),
      ...(context.channel === 'EMAIL' && plans.email.options.length > 1
        ? { step: 2, field: 'studio-visuel' }
        : {}),
    },
    ...(context.channel === 'EMAIL'
      ? [
          {
            label: 'Objet',
            value: subject,
            note: subjectWarning ?? (subjectUpdated ? 'Actualisé, à enregistrer.' : null),
            step: 2,
            field: 'studio-subject',
          },
        ]
      : []),
    {
      label: 'Message',
      value: body.trim() || 'Aucun mot ajouté',
      note: bodyWarning,
      step: 2,
      field: 'studio-message',
    },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-3 pb-28 lg:pb-8">
      <header className="flex items-center gap-3">
        <Button asChild variant="outline" size="icon" className="rounded-full">
          <Link href="/dashboard/marketing" aria-label="Retour aux campagnes">
            <ArrowLeft />
          </Link>
        </Button>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="min-w-0 flex-1 scroll-mt-28 text-xl font-semibold tracking-tight outline-none sm:text-2xl"
        >
          Nouvelle campagne
        </h1>
        <span className="shrink-0 text-xs text-muted-foreground">{house.name} · Simulation</span>
      </header>

      {showSavedView ? (
        <section className="mx-auto max-w-2xl space-y-5 rounded-2xl border border-border bg-card p-6">
          <h2 className="flex items-center gap-2 text-xl font-semibold" role="status">
            <Check className="size-5" />
            Brouillon enregistré
          </h2>
          <p>Aucun message n’a été envoyé.</p>
          <div className="space-y-1 text-sm text-muted-foreground">
            <p>{dateLabel}</p>
            <p>
              {channelLabel} ·{' '}
              {week
                ? 'destinataires non choisis'
                : `${context.audience.eligibleCount} contacts fictifs éligibles`}{' '}
              · {emailVisualId === 'texte' ? 'sans image' : `visuel ${visualLabel(emailVisualId)}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" onClick={resumeSavedDraft}>
              Reprendre le brouillon
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => setShowSaved(false)}
            >
              Retour à la vérification
            </Button>
          </div>
          {restrictionOn('email') && <DraftNote>{restrictionOn('email')}</DraftNote>}
          {invitationOn('email')}
        </section>
      ) : (
        <>
          <nav aria-label="Étapes de création" className="grid grid-cols-4 border-b border-border">
            {STEPS.map((label, index) => (
              <button
                key={label}
                type="button"
                disabled={saveStatus === 'saving'}
                onClick={() => go(index)}
                aria-current={step === index ? 'step' : undefined}
                className={cn(
                  'flex min-w-0 flex-col items-center justify-center gap-1 border-b-2 pb-3 text-xs font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:gap-2 sm:text-sm',
                  step === index
                    ? 'border-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'grid size-6 place-items-center rounded-full text-xs',
                    step === index ? 'bg-primary text-primary-foreground' : 'bg-muted',
                  )}
                >
                  {step > index ? <Check className="size-3.5" /> : index + 1}
                </span>
                {label}
              </button>
            ))}
          </nav>

          {restoredNotice && (
            <p role="status" className="rounded-xl border border-border bg-muted/40 p-3 text-sm">
              Brouillon local repris. Aucun message n’a été envoyé.
            </p>
          )}

          {step === 0 && (
            <section className="space-y-4">
              <h2 className="text-lg font-semibold sm:text-xl">Que souhaitez-vous faire ?</h2>
              <div id="studio-objectif" className="grid gap-2 sm:grid-cols-2 sm:gap-3">
                {(
                  [
                    {
                      id: 'FILL_SERVICE',
                      title: 'Remplir un service',
                      info: 'Proposer une invitation pour un service précis.',
                      icon: CalendarDays,
                    },
                    {
                      id: 'ANNOUNCE_NEWS',
                      title: 'Annoncer une actualité',
                      info: 'Partager une nouveauté confirmée par la maison.',
                      icon: Megaphone,
                    },
                  ] as const
                ).map(({ id, title, info, icon: Icon }) => {
                  const active =
                    id === 'ANNOUNCE_NEWS'
                      ? context.intent === 'ANNOUNCE_NEWS'
                      : context.intent === 'FILL_SERVICE';
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setContext((current) => ({
                          ...current,
                          intent: id,
                          origin: id === 'ANNOUNCE_NEWS' ? 'REQUESTED' : 'PROACTIVE',
                        }));
                        setOtherDishOpen(false);
                      }}
                      className={cn(
                        'relative flex items-center gap-3 rounded-xl border p-3 pr-9 text-left transition-all duration-200 sm:flex-col sm:items-start sm:justify-start sm:gap-2 sm:p-4',
                        active
                          ? 'border-foreground bg-muted/60'
                          : 'border-border bg-card hover:border-foreground/50',
                      )}
                    >
                      <Icon className="size-5 shrink-0" />
                      {active && (
                        <span className="absolute right-3 top-3 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                          <Check className="size-3.5" />
                        </span>
                      )}
                      <span className="block">
                        <span className="block text-sm font-semibold sm:text-base">{title}</span>
                        <span className="mt-1 hidden text-sm text-muted-foreground sm:block">
                          {info}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <label className="block max-w-xs text-sm font-medium">
                Date du service
                <DateField
                  id="studio-date"
                  value={operatingDateOf(context)}
                  className="mt-2 h-11 dark:[color-scheme:dark]"
                  onChange={(next) => updateDate(next)}
                />
              </label>
              {dateChangedNotice && (
                <p role="status" className="text-sm text-muted-foreground">
                  La date a changé : la confirmation du plat et les disponibilités doivent être
                  vérifiées à nouveau.
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                <span className="text-xs text-muted-foreground">
                  Service du {period} · heure locale du restaurant
                </span>
                <Button
                  type="button"
                  size="lg"
                  className="ml-auto rounded-full px-5"
                  onClick={() => go(returnToReview ? 3 : 1)}
                >
                  {returnToReview ? 'Vérifier la campagne' : 'Voir les destinataires'}
                  <ArrowRight />
                </Button>
              </div>
            </section>
          )}

          {step === 1 && (
            <section className="space-y-4">
              <h2 className="text-lg font-semibold sm:text-xl">À qui écrire ?</h2>
              <div id="studio-canal" className="space-y-2">
                <p className="text-sm font-medium">Mode de contact</p>
                <ChannelPicker channel={context.channel} onChange={updateChannel} />
              </div>
              <div className="rounded-xl bg-muted/50 p-4" aria-live="polite">
                <p className="text-sm">
                  <span className="mr-1 text-2xl font-semibold tabular-nums">
                    {context.audience.eligibleCount}
                  </span>
                  {week ? 'contacts fictifs autorisés' : 'contacts fictifs éligibles'}
                </p>
                {week && (
                  <p className="mt-1 text-sm">Aucun destinataire n’est choisi pour ce brouillon.</p>
                )}
                <p className="mt-1 text-sm text-muted-foreground">
                  Version d’audience {context.audience.version}. Données de démonstration isolées :
                  aucun envoi réel.
                </p>
                {context.channel !== 'EMAIL' && (
                  <p className="mt-2 text-sm text-muted-foreground">
                    Ce canal garde le texte seul. Aucun visuel n’est annoncé pour ce message.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                <Button type="button" variant="ghost" className="px-2" onClick={() => go(0)}>
                  <ArrowLeft />
                  Retour
                </Button>
                <Button
                  type="button"
                  size="lg"
                  className="ml-auto rounded-full px-5"
                  onClick={() => go(returnToReview ? 3 : 2)}
                >
                  {returnToReview ? 'Vérifier la campagne' : 'Rédiger le message'}
                  <ArrowRight />
                </Button>
              </div>
            </section>
          )}

          {(step === 2 || step === 3) && (
            <div className="space-y-4">
              {!prepared && (
                <DecisionPanel
                  decision={decision}
                  context={context}
                  onManualCreation={manualCreation}
                  onResumeDraft={resumeExistingDraft}
                  onAnswerConfirm={() => answerOffer('CONFIRM')}
                  onAnswerOther={() => setOtherDishOpen(true)}
                  onAnswerSkip={() => answerOffer('SKIP')}
                  onReviewDate={() => go(0)}
                  otherDishOpen={otherDishOpen}
                  otherDish={otherDish}
                  onOtherDishChange={setOtherDish}
                  onOtherDishConfirm={confirmOtherDish}
                />
              )}

              {step === 3 && (
                <div
                  className={cn(
                    'grid gap-4',
                    prepared && 'lg:grid-cols-2 lg:items-start lg:gap-x-8',
                  )}
                >
                  {prepared && (
                    <section className="order-2 min-w-0 space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-6 lg:order-1">
                      <h2 className="text-lg font-semibold sm:text-xl">Vérifiez votre campagne</h2>
                      <div className="divide-y divide-border rounded-xl border border-border px-4">
                        {reviewRows.map((row) => (
                          <div
                            key={row.label}
                            className="flex items-center justify-between gap-2 py-1.5 text-sm"
                          >
                            <div className="min-w-0 py-1.5 [overflow-wrap:anywhere]">
                              <span className="text-muted-foreground">{row.label} · </span>
                              <span className="line-clamp-2 inline">{row.value}</span>
                              {row.note && <DraftNote>{row.note}</DraftNote>}
                            </div>
                            {row.step !== undefined && row.field && (
                              <Button
                                type="button"
                                variant="link"
                                size="sm"
                                className="min-h-11 lg:min-h-9"
                                aria-label={`Modifier · ${row.label}`}
                                onClick={() => edit(row.step!, row.field!)}
                              >
                                Modifier
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                      {decision.state === 'PREPARER' && decision.summary && (
                        <details className="text-sm">
                          <summary className="cursor-pointer font-medium">
                            Pourquoi cette invitation ?
                          </summary>
                          <p className="mt-2 text-muted-foreground">{decision.summary}</p>
                        </details>
                      )}
                    </section>
                  )}
                  {previewVisible && (
                    <div className="order-1 min-w-0 lg:order-2">{previewPane}</div>
                  )}
                  {prepared && (
                    <div className="order-3 space-y-3 lg:col-span-2">
                      <p className="text-sm text-muted-foreground">
                        Vous enregistrez un brouillon de démonstration. Aucun envoi ne sera
                        programmé.
                      </p>
                      {saveStatus === 'error' && (
                        <div
                          role="alert"
                          className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm"
                        >
                          <p>L’enregistrement n’a pas abouti. Votre travail est conservé.</p>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="mt-2"
                            onClick={() => void handleSave()}
                          >
                            Réessayer l’enregistrement
                          </Button>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                        <Button
                          type="button"
                          variant="ghost"
                          className="px-2"
                          disabled={saving}
                          onClick={() => go(2)}
                        >
                          <ArrowLeft />
                          Retour au message
                        </Button>
                        <Button
                          type="button"
                          size="lg"
                          className="ml-auto rounded-full px-5"
                          disabled={!canVerify || saving}
                          onClick={() => void handleSave()}
                        >
                          {saving && <Loader2 className="animate-spin" />}
                          Enregistrer le brouillon
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {step === 2 && previewVisible && (
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-8">
                  <div className="contents lg:block lg:min-w-0 lg:flex-[0_0_46%] lg:space-y-4">
                    <div className="order-1 min-w-0 space-y-3">
                      <div>
                        <h2 className="text-lg font-semibold sm:text-xl">{dateLabel}</h2>
                        {prepared && (
                          <details className="mt-1 text-sm">
                            <summary className="inline-flex cursor-pointer items-center gap-1 rounded text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                              <ChevronDown className="size-3.5" aria-hidden />
                              {week ? 'Pourquoi cette invitation ?' : 'Pourquoi ce jeudi ?'}
                            </summary>
                            <div className="mt-2 space-y-2 rounded-xl border border-border bg-muted/30 p-3">
                              {decision.facts.map((fact) => (
                                <div key={fact.id} className="text-sm">
                                  <p className="font-medium">
                                    {fact.label} · {fact.value}
                                  </p>
                                  {fact.detail && (
                                    <p className="text-xs text-muted-foreground">{fact.detail}</p>
                                  )}
                                </div>
                              ))}
                              <p className="text-xs text-muted-foreground">{decision.summary}</p>
                            </div>
                          </details>
                        )}
                      </div>
                    </div>

                    {showEditorFields && (
                      <div className="order-3 min-w-0 space-y-4">
                        {readOnly && (
                          <p
                            role="status"
                            className="rounded-xl border border-border bg-muted/40 p-3 text-sm text-muted-foreground"
                          >
                            Consultation uniquement : votre rôle permet de consulter l’aperçu, pas
                            de modifier cette campagne.
                          </p>
                        )}
                        {dateChangedNotice && (
                          <p
                            role="status"
                            className="rounded-xl border border-border bg-muted/40 p-3 text-sm"
                          >
                            La date a changé : revalidez le plat et les disponibilités avant de
                            vérifier.
                          </p>
                        )}
                        <CreativeTaskBanner
                          benchState={benchCreative}
                          supportRef={publicCreativeState.supportRef}
                          onKeepCurrent={() => setBenchCreative('idle')}
                          onContinueWithoutImage={() => {
                            setVisualOverride('texte');
                            setBenchCreative('idle');
                          }}
                          onDismiss={() => setBenchCreative('idle')}
                        />
                        <fieldset disabled={readOnly} className="min-w-0 space-y-4">
                          {context.channel === 'EMAIL' && plan.options.length === 1 ? (
                            plan.invalidationMessage && (
                              <p role="status" className="text-xs text-muted-foreground">
                                {plan.invalidationMessage}
                              </p>
                            )
                          ) : context.channel === 'EMAIL' ? (
                            <div id="studio-visuel" className="space-y-2">
                              <p className="text-sm font-medium">Visuel de l’invitation</p>
                              {plan.invalidationMessage && (
                                <p role="status" className="text-xs text-muted-foreground">
                                  {plan.invalidationMessage}
                                </p>
                              )}
                              <>
                                <div className="grid grid-cols-4 gap-2">
                                  {plan.options.map((option) => {
                                    const selected = option.id === visualId;
                                    return (
                                      <button
                                        key={option.id}
                                        type="button"
                                        disabled={!option.allowed || readOnly}
                                        aria-pressed={selected}
                                        onClick={() => setVisualOverride(option.id)}
                                        className={cn(
                                          'group min-w-0 rounded-xl border p-1.5 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                          selected
                                            ? 'border-foreground bg-muted/60'
                                            : 'border-border bg-card hover:border-foreground/40',
                                          !option.allowed && 'cursor-not-allowed opacity-50',
                                        )}
                                      >
                                        <span className="relative block aspect-square overflow-hidden rounded-lg bg-muted">
                                          {option.id === 'affiche' && (
                                            <span
                                              className="block h-full w-full bg-[var(--house-accent)]"
                                              aria-hidden
                                            >
                                              <svg
                                                viewBox="0 0 100 100"
                                                className="h-full w-full"
                                                aria-hidden
                                              >
                                                <rect
                                                  width="100"
                                                  height="100"
                                                  fill={house.colors.accent}
                                                />
                                                <path
                                                  d="M82 8 L56 44"
                                                  stroke={house.colors.accentContrast}
                                                  strokeWidth="8"
                                                  strokeLinecap="round"
                                                />
                                                <path
                                                  d="M52 46 C34 58 50 72 34 86"
                                                  stroke={house.colors.accentContrast}
                                                  strokeWidth="4"
                                                  fill="none"
                                                  strokeLinecap="round"
                                                />
                                                <path
                                                  d="M62 48 C45 62 62 76 46 90"
                                                  stroke={house.colors.accentContrast}
                                                  strokeWidth="3"
                                                  fill="none"
                                                  strokeLinecap="round"
                                                />
                                              </svg>
                                            </span>
                                          )}
                                          {option.id === 'gravure' && (
                                            <span
                                              className="block h-full w-full"
                                              style={{ backgroundColor: house.colors.paper }}
                                              aria-hidden
                                            >
                                              <svg
                                                viewBox="0 0 100 100"
                                                className="h-full w-full"
                                                aria-hidden
                                              >
                                                <ellipse
                                                  cx="42"
                                                  cy="50"
                                                  rx="20"
                                                  ry="14"
                                                  fill="none"
                                                  stroke={house.colors.forest}
                                                  strokeWidth="2"
                                                />
                                                <ellipse
                                                  cx="64"
                                                  cy="58"
                                                  rx="17"
                                                  ry="12"
                                                  fill="none"
                                                  stroke={house.colors.forest}
                                                  strokeWidth="2"
                                                />
                                                <path
                                                  d="M28 42 C42 32 58 36 60 48"
                                                  fill="none"
                                                  stroke={house.colors.forest}
                                                  strokeWidth="1"
                                                />
                                              </svg>
                                            </span>
                                          )}
                                          {option.id === 'assiette' && (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img
                                              src="/studio-asset/01-studio.jpg"
                                              alt=""
                                              className="h-full w-full object-cover"
                                            />
                                          )}
                                          {option.id === 'texte' && (
                                            <span
                                              className="grid h-full w-full place-items-center bg-muted font-serif text-2xl text-foreground"
                                              aria-hidden
                                            >
                                              Aa
                                            </span>
                                          )}
                                          {selected && (
                                            <span className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                                              <Check className="size-3" />
                                            </span>
                                          )}
                                        </span>
                                        <span className="mt-1 block truncate text-xs font-medium">
                                          {option.label}
                                        </span>
                                        {option.recommended && (
                                          <span className="block text-xs text-muted-foreground">
                                            Recommandé
                                          </span>
                                        )}
                                        {!option.allowed && (
                                          <span className="block text-xs text-muted-foreground">
                                            Indisponible
                                          </span>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                                <p className="text-xs text-muted-foreground">
                                  {
                                    plan.options.find((option) => option.id === visualId)
                                      ?.provenance
                                  }
                                </p>
                                {restrictionOn(activeSupport) && chosenVisual ? (
                                  <p className="text-xs text-muted-foreground">
                                    Votre choix « {visualLabel(chosenVisual)} » est gardé. Il n’est
                                    pas utilisable sur ce support.
                                  </p>
                                ) : (
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="text-muted-foreground">
                                      {preferences.preferredVisualId === visualId
                                        ? `Préférence de la maison appliquée : ${visualLabel(visualId)}`
                                        : preferences.preferredVisualId
                                          ? `Choix pour cette campagne uniquement (la maison préfère ${visualLabel(preferences.preferredVisualId)}).`
                                          : 'Choix appliqué à cette campagne uniquement.'}
                                    </span>
                                    {preferences.preferredVisualId === visualId ? (
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={removeHousePreference}
                                      >
                                        Retirer la préférence
                                      </Button>
                                    ) : (
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={retainHousePreference}
                                      >
                                        Retenir pour les prochaines campagnes
                                      </Button>
                                    )}
                                  </div>
                                )}
                              </>
                            </div>
                          ) : (
                            <p className="text-sm text-muted-foreground">
                              Ce canal garde le texte seul. Aucun visuel n’est proposé pour ce
                              message.
                            </p>
                          )}

                          {context.channel === 'EMAIL' && (
                            <label className="block text-sm font-medium">
                              Objet de l’e-mail
                              <Input
                                id="studio-subject"
                                className="mt-2"
                                value={subject}
                                maxLength={180}
                                onChange={(event) => {
                                  setSubjectOverride(event.target.value);
                                  setUnknownText((current) => ({ ...current, subject: false }));
                                  setRuleNotice(null);
                                }}
                                placeholder="Une invitation à découvrir notre carte"
                              />
                            </label>
                          )}
                          {context.channel === 'EMAIL' && subjectUpdated && (
                            <DraftNote>
                              Objet actualisé. Le brouillon enregistré ne change qu’à
                              l’enregistrement.
                            </DraftNote>
                          )}
                          {context.channel === 'EMAIL' && subjectWarning && (
                            <DraftNote>{subjectWarning}</DraftNote>
                          )}
                          {(takeSubject || takeBody) && (
                            <div className="space-y-2 rounded-xl border border-border p-3 text-sm">
                              <DraftNote>
                                Version actuelle :{' '}
                                {[
                                  takeSubject && `objet « ${proposal.subject} »`,
                                  takeBody &&
                                    (proposal.body
                                      ? `message « ${proposal.body} »`
                                      : 'sans paragraphe automatique'),
                                ]
                                  .filter(Boolean)
                                  .join(', ')}
                                .
                              </DraftNote>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="min-h-11 lg:min-h-9"
                                onClick={takeCurrentVersion}
                              >
                                Reprendre la version actuelle
                              </Button>
                            </div>
                          )}
                          {beforeCurrent && (
                            <p role="status" className="flex flex-wrap items-center gap-2 text-xs">
                              Version actuelle reprise, à enregistrer.
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="min-h-11 lg:min-h-9"
                                onClick={undoCurrentVersion}
                              >
                                Annuler
                              </Button>
                            </p>
                          )}
                          {context.channel === 'EMAIL' && week && period === 'midi' && (
                            <LunchSubjectRule
                              ref={ruleRef}
                              houseName={house.name}
                              price={price}
                              priceFirst={priceFirst}
                              retained={ruleRetained}
                              orderChoice={orderChoice}
                              askedOn={
                                preferences.lunchSubjectSince
                                  ? formatDay(preferences.lunchSubjectSince, {
                                      day: 'numeric',
                                      month: 'long',
                                    })
                                  : null
                              }
                              serviceDay={formatDay(operatingDateOf(context), {
                                weekday: 'long',
                                day: 'numeric',
                                month: 'long',
                              })}
                              notice={ruleNotice}
                              onPriceFirst={() => applyOrder('PRICE_FIRST')}
                              onException={() => applyOrder('DEFAULT')}
                              onRetain={retainLunchRule}
                              onForget={forgetLunchRule}
                              onRestoreSubject={replacedSubject !== null ? restoreSubject : null}
                            />
                          )}
                          <div>
                            <div className="mb-2">
                              <label htmlFor="studio-message" className="text-sm font-medium">
                                Votre message
                              </label>
                            </div>
                            <textarea
                              id="studio-message"
                              ref={bodyRef}
                              value={body}
                              onChange={(event) => {
                                setBodyOverride(event.target.value);
                                setUnknownText((current) => ({ ...current, body: false }));
                              }}
                              placeholder={
                                week
                                  ? 'Facultatif : un mot de votre part'
                                  : 'Écrivez votre invitation…'
                              }
                              className="min-h-24 w-full rounded-xl border border-input bg-background p-4 text-base leading-relaxed transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-28 sm:text-sm"
                            />
                            {bodyWarning && <DraftNote>{bodyWarning}</DraftNote>}
                            {validation.message && (
                              <p role="status" className="mt-2 text-xs text-muted-foreground">
                                {validation.message}
                              </p>
                            )}
                            {unconfirmedPrice && (
                              <p role="status" className="mt-2 text-xs text-muted-foreground">
                                Votre texte mentionne un prix qui n’est pas confirmé pour ce
                                service. Vérifiez-le.
                              </p>
                            )}
                            {!validation.valid && (
                              <p role="alert" className="mt-2 text-xs text-destructive">
                                {week
                                  ? 'Renseignez un objet pour continuer.'
                                  : 'Renseignez un objet et un message pour continuer.'}
                              </p>
                            )}
                          </div>
                          <p className="text-sm text-muted-foreground">
                            Le lien de désinscription est ajouté automatiquement.
                          </p>
                        </fieldset>

                        {benchCreative === 'idle' &&
                          context.creative?.generationRequested &&
                          !generationGate.allowed && (
                            <p role="status" className="text-xs text-muted-foreground">
                              {generationGate.reason ??
                                'Votre accord est nécessaire avant toute création supplémentaire.'}
                            </p>
                          )}

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                          <Button
                            type="button"
                            variant="ghost"
                            className="px-2"
                            onClick={() => go(1)}
                          >
                            <ArrowLeft />
                            Retour
                          </Button>
                          {prepared && decision.permissions.canWrite ? (
                            <Button
                              type="button"
                              size="lg"
                              className="ml-auto rounded-full px-5"
                              disabled={!canVerify}
                              onClick={() => go(3)}
                            >
                              Vérifier la campagne
                              <ArrowRight />
                            </Button>
                          ) : (
                            <span className="ml-auto text-sm text-muted-foreground">
                              {readOnly
                                ? 'Consultation uniquement'
                                : 'Vérification indisponible pour ce scénario'}
                            </span>
                          )}
                        </div>
                        {!prepared && showComposer && decision.state === 'REPRENDRE' && (
                          <p className="text-xs text-muted-foreground">
                            Brouillon existant : utilisez « Reprendre le brouillon » pour continuer
                            sans créer de second envoi.
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {previewPane}
                </div>
              )}
            </div>
          )}
        </>
      )}

      <details className="rounded-xl border border-dashed border-border bg-card/60 p-3 text-sm">
        <summary className="cursor-pointer font-medium text-muted-foreground">
          Banc de démonstration — faits simulés, hors parcours restaurateur
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block text-xs text-muted-foreground">
            Scénario (modifie seulement les faits)
            <select
              aria-label="Scénario de démonstration"
              className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground transition-all duration-200"
              value={scenarioId}
              onChange={(event) => selectScenario(event.target.value)}
            >
              {STUDIO_SCENARIOS.map((scenario) => (
                <option key={scenario.id} value={scenario.id}>
                  {scenario.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-muted-foreground">
            Maison fictive
            <select
              aria-label="Maison fictive"
              className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground transition-all duration-200"
              value={houseKey}
              onChange={(event) => selectHouse(event.target.value as StudioHouseKey)}
            >
              <option value="carmelo">Carmelo</option>
              <option value="cantine">La Cantine du Coin</option>
            </select>
          </label>
          <label className="block text-xs text-muted-foreground">
            Création simulée
            <select
              aria-label="Simulation de création"
              className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground transition-all duration-200"
              value={benchCreative}
              onChange={(event) =>
                setBenchCreative(
                  event.target.value as 'idle' | 'preparing' | 'failed' | 'uncertain' | 'late_old',
                )
              }
            >
              <option value="idle">Aucune</option>
              <option value="preparing">En préparation</option>
              <option value="failed">Échec</option>
              <option value="uncertain">Résultat incertain</option>
              <option value="late_old">Résultat tardif d’une ancienne version</option>
            </select>
          </label>
          <label className="block text-xs text-muted-foreground">
            Droits de la photo (simulés)
            <select
              aria-label="Droits de la photo (simulés)"
              className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground transition-all duration-200"
              value={photoRights}
              onChange={(event) => updatePhotoRights(event.target.value)}
            >
              {Object.entries(PHOTO_RIGHTS).map(([value, { label }]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={benchSaveFailure}
              onChange={(event) => setBenchSaveFailure(event.target.checked)}
            />
            Échec de l’enregistrement
          </label>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={imagesBlocked}
              onChange={(event) => setImagesBlocked(event.target.checked)}
            />
            Images bloquées dans l’aperçu
          </label>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={resetDemo}>
              <RotateCcw />
              Réinitialiser la démonstration
            </Button>
          </div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground" data-testid="computed-decision">
          Décision calculée : {decision.state} — {decision.reasonLabel}. Aucun appel externe.
        </p>
      </details>
    </div>
  );
}
