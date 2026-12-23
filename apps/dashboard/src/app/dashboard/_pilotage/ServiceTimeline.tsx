'use client';

import Link from 'next/link';
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ReportedDelayBadge } from '@/components/reservations/ReportedDelayBadge';
import { cn } from '@/lib/utils';
import {
  arrivalsCount,
  buildTimelineModel,
  coversCount,
  formatTimeInZone,
  serviceRange,
  slotAriaLabel,
  type ServiceContextResponse,
  type TimelineBlock,
  type TimelineMarker,
  type TimelineSlot,
} from './service-context';
import {
  buildServiceSheetModel,
  type ServiceSheetRequest,
  type SheetGroup,
  type SheetReservationsState,
  type SheetSlotDetail,
} from './service-sheet';
import type { TimelineSimulation } from './decisions';

type ServiceTimelineProps = {
  context: ServiceContextResponse;
  /** Demande en cours d'examen : la frise devient le sélecteur d'heure (aucun enregistrement). */
  simulation?: TimelineSimulation | null;
  /** Détail par groupe issu de la lecture existante `/v2/reservations/day` (optionnel). */
  reservations?: SheetReservationsState | null;
  /** Demande éligible ancrée sur son créneau (identifiant de décision existant). */
  request?: ServiceSheetRequest | null;
  /** Nom du client de la demande, seulement si le rôle y est autorisé. */
  requestName?: string | null;
  /** Noms des groupes affichés uniquement si le rôle y est autorisé. */
  allowGuestNames?: boolean;
  onActivateRequest?: (decisionId: string) => void;
  /** Heure explorée ; `null` = heure demandée. */
  onCompare?: (slotIndex: number | null) => void;
  onRetryReservations?: () => void;
  /** Emplacement, juste sous les heures, où s'affichent l'effet et les actions de la demande. */
  sheetRef?: (node: HTMLDivElement | null) => void;
};

/** En dessous, un groupe n'est plus distinguable : la fenêtre redevient un bloc plein. */
const MIN_GROUP_RATIO = 0.035;

/** Réservé = plein, demandé = contour pointillé, essayé = hachures : lisible sans couleur. */
const FILL = {
  reserved: 'bg-brand',
  requested: 'border-2 border-dashed border-foreground/80',
  tried: 'border-2 border-foreground',
} as const;
const HATCH: CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(45deg, hsl(var(--foreground) / 0.55) 0 2px, transparent 2px 6px)',
};

export function ArrivalSwatch({ kind }: { kind: keyof typeof FILL }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block h-3 w-3 shrink-0 rounded-[3px]', FILL[kind])}
      style={kind === 'tried' ? HATCH : undefined}
    />
  );
}

const plotHeight = (ratio: number) => `calc(var(--plot) * ${ratio})`;

/**
 * Frise signature : un bloc par service, une colonne par fenêtre d'arrivée, un segment par groupe
 * dont la hauteur suit la taille. L'échelle, commune à la journée, réserve d'avance la place de la
 * demande : la déplacer ne fait bouger ni les heures, ni les hauteurs, ni les autres groupes.
 */
export function ServiceTimeline({
  context,
  simulation = null,
  reservations = null,
  request = null,
  requestName = null,
  allowGuestNames = false,
  onActivateRequest,
  onCompare,
  onRetryReservations,
  sheetRef,
}: ServiceTimelineProps) {
  const model = useMemo(() => buildTimelineModel(context), [context]);
  const sheetModel = useMemo(
    () => buildServiceSheetModel(context, reservations, { allowGuestNames }),
    [context, reservations, allowGuestNames],
  );
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const autoScrolledRef = useRef(false);
  const scrollLeftBeforeRef = useRef<number | null>(null);

  const open = simulation !== null;
  const originKey = simulation ? `${simulation.serviceId}:${simulation.originalSlotIndex}` : null;
  const triedKey = simulation ? `${simulation.serviceId}:${simulation.slotIndex}` : null;

  // Colonnes actives : créneaux occupés en lecture, heures proposables pendant une comparaison.
  const interactive = useMemo(
    () =>
      model.blocks.flatMap((block) =>
        block.slots.filter((slot, index) =>
          simulation
            ? block.service.id === simulation.serviceId &&
              (index === simulation.originalSlotIndex ||
                simulation.selectableSlotIndexes.includes(index))
            : slot.window !== null,
        ),
      ),
    [model, simulation],
  );

  const scale = useMemo(() => {
    let reserved = 0;
    let withPending = 0;
    for (const { slots } of model.blocks) {
      for (const { window } of slots) {
        reserved = Math.max(reserved, window?.covers ?? 0);
        withPending = Math.max(withPending, (window?.covers ?? 0) + (window?.pendingCovers ?? 0));
      }
    }
    return Math.max(1, withPending, reserved + (request?.partySize ?? 0));
  }, [model, request]);

  // Mobile : au premier rendu, la frise se cale une seule fois sur le service le plus proche de
  // l'heure courante. Aucun effet si tout est visible.
  useEffect(() => {
    if (autoScrolledRef.current) return;
    const scroller = scrollerRef.current;
    if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 4) return;
    const nowMs = Date.parse(context.generatedAt);
    if (!Number.isFinite(nowMs)) return;
    let target: HTMLButtonElement | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const slot of interactive) {
      const start = Date.parse(slot.start);
      const end = Date.parse(slot.end);
      const distance =
        nowMs >= start && nowMs < end
          ? 0
          : Math.min(Math.abs(nowMs - start), Math.abs(nowMs - end));
      if (distance < bestDistance) {
        bestDistance = distance;
        target = buttonRefs.current.get(slot.key);
      }
    }
    if (!target) return;
    const block = (target.closest('[role="group"]') ?? target).getBoundingClientRect();
    const start = block.left - scroller.getBoundingClientRect().left + scroller.scrollLeft;
    scroller.scrollLeft =
      block.width > scroller.clientWidth
        ? start - 8
        : start - (scroller.clientWidth - block.width) / 2;
    autoScrolledRef.current = true;
  }, [context.generatedAt, interactive]);

  // Comparaison : l'heure essayée reste visible si la frise défile ; la fermeture rend la position.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (!triedKey) {
      if (scrollLeftBeforeRef.current === null) return;
      scroller.scrollLeft = scrollLeftBeforeRef.current;
      scrollLeftBeforeRef.current = null;
      const focused = document.activeElement;
      if (!focused || focused === document.body || scroller.parentElement?.contains(focused)) {
        scroller
          .querySelector<HTMLElement>('[data-request-anchor]')
          ?.focus({ preventScroll: true });
      }
      return;
    }
    const button = buttonRefs.current.get(triedKey);
    // Au retour, « Revenir à 20 h » disparaît : le focus perdu rejoint l'heure demandée.
    const lost = document.activeElement === document.body;
    if (scrollLeftBeforeRef.current === null || lost) {
      scrollLeftBeforeRef.current ??= scroller.scrollLeft;
      button?.focus({ preventScroll: true });
    }
    if (!button) return;
    const view = scroller.getBoundingClientRect();
    const column = button.getBoundingClientRect();
    const margin = column.width * 1.5;
    if (column.left < view.left + margin) scroller.scrollLeft += column.left - view.left - margin;
    else if (column.right > view.right - margin)
      scroller.scrollLeft += column.right - view.right + margin;
  }, [triedKey]);

  if (model.windows.length === 0 && !request) return null;

  const tabbableKey =
    [activeKey, triedKey].find((key) => key && interactive.some((slot) => slot.key === key)) ??
    interactive[0]?.key;
  const selectedIndex = open ? -1 : interactive.findIndex((slot) => slot.key === selectedKey);
  const selectedSlot = interactive[selectedIndex] ?? null;

  function activateSlot(slot: TimelineSlot) {
    setActiveKey(slot.key);
    if (simulation) {
      onCompare?.(slot.key === originKey ? null : Number(slot.key.split(':').pop()));
      return;
    }
    setSelectedKey((current) => (current === slot.key ? null : slot.key));
  }

  function closeSelected() {
    if (!selectedSlot) return;
    setSelectedKey(null);
    buttonRefs.current.get(selectedSlot.key)?.focus();
  }

  function moveSelection(direction: -1 | 1) {
    const next = interactive[selectedIndex + direction];
    if (!next) return;
    setSelectedKey(next.key);
    setActiveKey(next.key);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, slot: TimelineSlot) {
    const index = interactive.findIndex((candidate) => candidate.key === slot.key);
    const target = {
      ArrowRight: interactive[index + 1],
      ArrowLeft: interactive[index - 1],
      Home: interactive[0],
      End: interactive[interactive.length - 1],
    }[event.key];
    if (target) {
      event.preventDefault();
      setActiveKey(target.key);
      buttonRefs.current.get(target.key)?.focus();
    } else if (event.key === 'Escape' && selectedSlot) {
      // Pendant une comparaison, Échap est géré avec la demande (retour au carnet actuel).
      event.preventDefault();
      closeSelected();
    }
  }

  const windowMinutes = model.windowMinutes ?? 30;
  const marker = model.marker;

  return (
    <div
      data-service-sheet
      className="min-w-0 scroll-mb-28 scroll-mt-20 [--axis:3.5rem] [--plot:8.5rem] sm:[--plot:11rem] md:scroll-mb-6"
    >
      <h3 className="text-sm font-medium text-foreground">
        Arrivées{' '}
        <span className="font-normal text-muted-foreground">
          {windowMinutes === 30 ? 'par demi-heure' : `par ${windowMinutes} min`}
        </span>
      </h3>

      <div
        ref={scrollerRef}
        className="-mx-2 mt-1.5 overflow-x-auto overscroll-x-contain pb-1 sm:mx-0"
      >
        <div className="flex w-full min-w-max items-end gap-5 sm:gap-8">
          {marker?.placement === 'before' && <GapMarker label={marker.label} />}
          {model.blocks.map((block) => (
            <Fragment key={block.service.id}>
              <ServiceBlock
                block={block}
                showRange={model.blocks.length > 1}
                scale={scale}
                marker={
                  marker?.placement === 'service' && marker.serviceId === block.service.id
                    ? marker
                    : null
                }
                nowMs={Date.parse(context.generatedAt)}
                simulation={simulation}
                request={request?.serviceId === block.service.id ? request : null}
                requestName={requestName}
                hasRequestRow={request !== null}
                details={sheetModel.detailsByKey}
                interactiveKeys={interactive.map((slot) => slot.key)}
                tabbableKey={tabbableKey}
                pressedKey={open ? triedKey : (selectedSlot?.key ?? null)}
                onActivateRequest={() => request && onActivateRequest?.(request.decisionId)}
                registerButton={(key, node) => {
                  if (node) buttonRefs.current.set(key, node);
                  else buttonRefs.current.delete(key);
                }}
                onActivate={activateSlot}
                onKeyDown={handleKeyDown}
              />
              {marker?.placement === 'between' && marker.afterServiceId === block.service.id && (
                <GapMarker label={marker.label} />
              )}
            </Fragment>
          ))}
        </div>
      </div>

      <div ref={sheetRef} />

      {selectedSlot?.window && (
        <SlotDetail
          slot={selectedSlot}
          context={context}
          detail={sheetModel.detailsByKey.get(selectedSlot.key) ?? null}
          reservations={reservations}
          onRetryReservations={onRetryReservations}
          onPrevious={selectedIndex > 0 ? () => moveSelection(-1) : null}
          onNext={selectedIndex < interactive.length - 1 ? () => moveSelection(1) : null}
          onClose={closeSelected}
        />
      )}
    </div>
  );
}

function ServiceBlock({
  block,
  showRange,
  scale,
  marker,
  nowMs,
  simulation,
  request,
  requestName,
  hasRequestRow,
  details,
  interactiveKeys,
  tabbableKey,
  pressedKey,
  onActivateRequest,
  registerButton,
  onActivate,
  onKeyDown,
}: {
  block: TimelineBlock;
  showRange: boolean;
  scale: number;
  marker: Extract<TimelineMarker, { placement: 'service' }> | null;
  nowMs: number;
  simulation: TimelineSimulation | null;
  request: ServiceSheetRequest | null;
  requestName: string | null;
  hasRequestRow: boolean;
  details: ReadonlyMap<string, SheetSlotDetail>;
  interactiveKeys: string[];
  tabbableKey: string | undefined;
  pressedKey: string | null;
  onActivateRequest: () => void;
  registerButton: (key: string, node: HTMLButtonElement | null) => void;
  onActivate: (slot: TimelineSlot) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, slot: TimelineSlot) => void;
}) {
  const { slots, service } = block;
  const reserved = service.indicators?.covers.confirmedForService;
  const pending = service.indicators?.covers.pending ?? 0;
  const isEmpty = !request && slots.every((slot) => slot.window === null);
  const shownIndex = request ? (simulation?.slotIndex ?? request.originalSlotIndex) : null;

  return (
    <div
      role="group"
      aria-label={`Service ${serviceRange(service)}`}
      className="min-w-0 flex-1 shrink-0 sm:shrink sm:basis-0"
      style={{ flexGrow: slots.length }}
    >
      <p className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-2 text-xs tabular-nums text-muted-foreground sm:px-0">
        {showRange && <span>{serviceRange(service)}</span>}
        {reserved !== undefined && (
          <span className="inline-flex items-center gap-1.5">
            <ArrivalSwatch kind="reserved" />
            <span>
              <span className="font-semibold text-foreground">
                {reserved.toLocaleString('fr-FR')}
              </span>{' '}
              {reserved > 1 ? 'réservés' : 'réservé'}
            </span>
          </span>
        )}
        {pending > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <ArrivalSwatch kind="requested" />
            <span>
              <span className="font-semibold text-foreground">
                {pending.toLocaleString('fr-FR')}
              </span>{' '}
              en attente
            </span>
          </span>
        )}
      </p>
      <div className="relative">
        <div aria-hidden="true" className="h-5" />
        {hasRequestRow && <div aria-hidden="true" className="h-8" />}
        <div className="flex">
          {slots.map((slot, index) => {
            const isOrigin = index === request?.originalSlotIndex;
            const pendingCovers = Math.max(
              0,
              (slot.window?.pendingCovers ?? 0) - (isOrigin ? (request?.partySize ?? 0) : 0),
            );
            return (
              <SlotColumn
                key={slot.key}
                slot={slot}
                hour={axisLabel(slot.label, index)}
                clock={clockLabel(slot.label)}
                past={Date.parse(slot.end) <= nowMs}
                scale={scale}
                detail={details.get(slot.key) ?? null}
                pendingCovers={pendingCovers}
                requestCovers={isOrigin ? (request?.partySize ?? 0) : 0}
                requestMoved={isOrigin && shownIndex !== index}
                triedCovers={!isOrigin && index === shownIndex ? (request?.partySize ?? 0) : 0}
                comparing={simulation !== null}
                interactive={interactiveKeys.includes(slot.key)}
                tabbable={slot.key === tabbableKey}
                pressed={slot.key === pressedKey}
                registerButton={registerButton}
                onActivate={onActivate}
                onKeyDown={onKeyDown}
              />
            );
          })}
        </div>
        {isEmpty && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-[var(--axis)] flex h-[var(--plot)] items-center justify-center text-xs text-muted-foreground"
          >
            Aucune arrivée prévue
          </span>
        )}
        {marker && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-[var(--axis)] top-0 flex w-0 flex-col items-center"
            style={{ left: `${marker.ratio * 100}%` }}
          >
            <span className="whitespace-nowrap text-xs leading-5 text-muted-foreground">
              Il est {marker.label}
            </span>
            <span className="w-px flex-1 bg-muted-foreground/60" />
          </div>
        )}
        {request && shownIndex !== null && (
          <RequestTag
            label={
              // Avant tout geste : l'heure demandée et la taille. Le nom, en fin, se tronque en premier.
              shownIndex === request.originalSlotIndex
                ? [
                    request.originalTimeLabel,
                    `${request.partySize} pers.`,
                    requestName && shortGuestName(requestName),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : `Essai ${slots[shownIndex]?.label} · demandé ${request.originalTimeLabel}`
            }
            actionLabel={`Examiner la demande de ${requestName ? `${requestName}, ` : ''}${request.partySize} ${request.partySize > 1 ? 'personnes' : 'personne'} à ${request.originalTimeLabel}`}
            position={shownIndex}
            count={slots.length}
            below={(slots[shownIndex]?.window?.covers ?? 0) / scale}
            height={request.partySize / scale}
            onActivate={simulation ? null : onActivateRequest}
          />
        )}
      </div>
    </div>
  );
}

/** « 20 h », puis « 30 » : l'heure pleine porte le repère, la demi-heure reste légère. */
function axisLabel(label: string, index: number): string {
  const [hour, minutes] = label.split(' h');
  return minutes && index > 0 ? minutes.trim() : `${hour} h${minutes}`;
}

/** « 20:30 » : l'heure entière, pour la demande, l'heure essayée et les écrans assez larges. */
function clockLabel(label: string): string {
  const [hour, minutes] = label.split(' h');
  return `${hour}:${minutes?.trim() || '00'}`;
}

/** « Sarah Benali » → « Sarah B. » ; une civilité (« M. Dupont ») garde le nom entier. */
function shortGuestName(name: string): string {
  const [first, ...rest] = name.trim().split(/\s+/);
  const last = rest.at(-1);
  return last && !/^(m|mr|mme|mlle|dr)\.?$/i.test(first) ? `${first} ${last[0]}.` : name.trim();
}

/** Étiquette de la demande : ouvre l'examen sur place, puis suit l'heure essayée. */
function RequestTag({
  label,
  actionLabel,
  position,
  count,
  below,
  height,
  onActivate,
}: {
  label: string;
  actionLabel: string;
  position: number;
  count: number;
  below: number;
  height: number;
  onActivate: (() => void) | null;
}) {
  const center = (position + 0.5) / count;
  const className = cn(
    'absolute top-6 z-10 flex flex-col rounded-lg',
    // Alignée sur un bord de sa colonne : jamais hors cadre, ni à cheval sur le repère du présent.
    center < 0.5 ? 'items-start' : 'items-end',
  );
  const style = {
    left: `${(position / count) * 100}%`,
    width: `${100 / count}%`,
    bottom: `calc(var(--axis) + ${plotHeight(below)})`,
  };
  const content = (
    <>
      <span className="max-w-48 truncate rounded-full border border-foreground bg-card px-2 text-xs font-medium leading-6 text-foreground transition-all duration-200 group-hover:bg-accent">
        {label}
      </span>
      <span className="w-px flex-1 self-center bg-foreground/40" />
      <span className="w-full shrink-0" style={{ height: plotHeight(height) }} />
    </>
  );
  if (!onActivate) {
    return (
      <div aria-hidden="true" className={cn(className, 'pointer-events-none')} style={style}>
        {content}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-request-anchor
      onClick={onActivate}
      aria-label={actionLabel}
      className={cn(
        className,
        'group transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
      )}
      style={style}
    >
      {content}
    </button>
  );
}

function Segment({
  kind,
  covers,
  scale,
}: {
  kind: keyof typeof FILL;
  covers: number;
  scale: number;
}) {
  return (
    <span
      data-segment={kind}
      className="block w-full shrink-0 pt-[2px]"
      style={{ height: plotHeight(covers / scale) }}
    >
      <span
        className={cn('block h-full w-full rounded-[4px]', FILL[kind])}
        style={kind === 'tried' ? HATCH : undefined}
      />
    </span>
  );
}

function SlotColumn({
  slot,
  hour,
  clock,
  past,
  scale,
  detail,
  pendingCovers,
  requestCovers,
  requestMoved,
  triedCovers,
  comparing,
  interactive,
  tabbable,
  pressed,
  registerButton,
  onActivate,
  onKeyDown,
}: {
  slot: TimelineSlot;
  hour: string;
  clock: string;
  past: boolean;
  scale: number;
  detail: SheetSlotDetail | null;
  /** Autres demandes en attente sur ce créneau (hors demande ancrée). */
  pendingCovers: number;
  requestCovers: number;
  requestMoved: boolean;
  triedCovers: number;
  comparing: boolean;
  interactive: boolean;
  tabbable: boolean;
  pressed: boolean;
  registerButton: (key: string, node: HTMLButtonElement | null) => void;
  onActivate: (slot: TimelineSlot) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, slot: TimelineSlot) => void;
}) {
  const covers = slot.window?.covers ?? 0;
  const groups = detail?.groupsStatus === 'complete' ? detail.confirmedGroups : [];
  const distinct =
    groups.length > 0 && groups.every((group) => group.partySize / scale >= MIN_GROUP_RATIO);
  const total =
    covers + triedCovers + (comparing && requestCovers > 0 && !requestMoved ? requestCovers : 0);
  const isOrigin = requestCovers > 0;

  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn('flex h-[var(--plot)] w-3/5 max-w-14 flex-col-reverse', past && 'opacity-50')}
      >
        {distinct
          ? groups.map((group) => (
              <Segment key={group.id} kind="reserved" covers={group.partySize} scale={scale} />
            ))
          : covers > 0 && <Segment kind="reserved" covers={covers} scale={scale} />}
        {pendingCovers > 0 && <Segment kind="requested" covers={pendingCovers} scale={scale} />}
        {isOrigin && (
          <span className={cn('contents', requestMoved && '[&>span]:opacity-60')}>
            <Segment kind="requested" covers={requestCovers} scale={scale} />
          </span>
        )}
        {triedCovers > 0 && <Segment kind="tried" covers={triedCovers} scale={scale} />}
      </span>
      <span className="flex h-[var(--axis)] w-full flex-col items-center border-t border-border pt-1 text-xs tabular-nums">
        <span
          data-hour
          className={cn(
            'flex h-6 items-center whitespace-nowrap rounded-full border px-0.5 text-muted-foreground transition-all duration-200 md:px-1.5',
            !comparing || !interactive
              ? 'border-transparent'
              : pressed
                ? 'border-foreground bg-foreground font-medium text-background'
                : isOrigin
                  ? 'border-dashed border-foreground text-foreground'
                  : 'border-border text-foreground group-hover:border-foreground',
            comparing && !interactive && 'opacity-50',
          )}
        >
          {isOrigin || pressed ? (
            clock
          ) : (
            <>
              <span className="md:hidden">{hour}</span>
              <span className="hidden md:inline">{clock}</span>
            </>
          )}
        </span>
        <span
          className={cn(
            'mt-0.5 text-sm leading-5',
            total > 0 ? 'font-semibold text-foreground' : 'text-muted-foreground',
            past && 'text-muted-foreground',
          )}
        >
          {total.toLocaleString('fr-FR')}
        </span>
      </span>
    </>
  );
  const layout = 'flex min-w-10 flex-1 basis-0 flex-col items-center';

  if (!interactive) {
    return (
      <div aria-hidden="true" className={layout}>
        {content}
      </div>
    );
  }
  return (
    <button
      type="button"
      ref={(node) => registerButton(slot.key, node)}
      tabIndex={tabbable ? 0 : -1}
      aria-label={
        comparing
          ? isOrigin
            ? `Heure demandée, créneau de ${slot.label}`
            : `Comparer à ${slot.label}`
          : slotAriaLabel(slot)
      }
      aria-pressed={pressed}
      onClick={() => onActivate(slot)}
      onKeyDown={(event) => onKeyDown(event, slot)}
      className={cn(
        layout,
        'group rounded-lg transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        pressed ? 'bg-accent/60' : 'hover:bg-accent/40',
      )}
    >
      {content}
    </button>
  );
}

function GapMarker({ label }: { label: string }) {
  return (
    <div
      aria-hidden="true"
      className="flex w-10 shrink-0 flex-col items-center pb-[var(--axis)] text-xs text-muted-foreground"
    >
      <span className="whitespace-nowrap leading-4">Il est</span>
      <span className="whitespace-nowrap leading-4">{label}</span>
      <span className="h-[var(--plot)] w-px bg-muted-foreground/60" />
    </div>
  );
}

/** Groupes d'un créneau : heure exacte, taille, nom autorisé, état, sur des colonnes alignées. */
export function ArrivalGroups({
  label,
  groups,
  timeZone,
}: {
  label: string;
  groups: readonly SheetGroup[];
  timeZone: string;
}) {
  return (
    <ul aria-label={label} className="space-y-1.5 text-sm tabular-nums">
      {groups.map((group) => (
        <li key={group.id} className="grid grid-cols-[4.25rem_6rem_1fr] items-baseline gap-x-2">
          <span className="font-medium text-foreground">{group.timeLabel}</span>
          <span className="text-muted-foreground">
            {group.partySize} {group.partySize > 1 ? 'personnes' : 'personne'}
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-foreground">
            {group.name && <span className="truncate">{group.name}</span>}
            {group.isPending && (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <ArrivalSwatch kind="requested" /> en attente
              </span>
            )}
            {group.reportedDelay && (
              <ReportedDelayBadge delay={group.reportedDelay} timeZone={timeZone} />
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Repli honnête : seuls les totaux par créneau sont fiables quand le détail manque. */
export function GroupsStatusNote({
  detail,
  reservations,
  onRetry,
}: {
  detail: SheetSlotDetail | null;
  reservations: SheetReservationsState | null;
  onRetry?: () => void;
}) {
  if (reservations?.status === 'loading') {
    return <p className="text-xs text-muted-foreground">Chargement des groupes…</p>;
  }
  if (detail?.groupsStatus === 'partial' && detail.missingConfirmedCovers > 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Détail incomplet : {coversCount(detail.missingConfirmedCovers)} sans heure exacte.
      </p>
    );
  }
  if (detail?.groupsStatus !== 'unavailable' || !detail.window?.covers) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span>Groupes et heures exactes indisponibles. Les totaux restent justes.</span>
      {reservations?.error && onRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 lg:min-h-9"
          onClick={onRetry}
        >
          Réessayer
        </Button>
      )}
    </div>
  );
}

function SlotDetail({
  slot,
  context,
  detail,
  reservations,
  onRetryReservations,
  onPrevious,
  onNext,
  onClose,
}: {
  slot: TimelineSlot;
  context: ServiceContextResponse;
  detail: SheetSlotDetail | null;
  reservations: SheetReservationsState | null;
  onRetryReservations?: () => void;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
}) {
  const window = slot.window;
  if (!window) return null;
  const groups = [...(detail?.confirmedGroups ?? []), ...(detail?.pendingGroups ?? [])];
  const icon = 'min-h-11 min-w-11 px-2 lg:min-h-9 lg:min-w-9';

  return (
    <div
      role="region"
      aria-label={`Détail du créneau de ${slot.label}`}
      className="mt-2 border-t border-border pt-2 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 text-sm tabular-nums text-muted-foreground">
          <span className="font-medium text-foreground">
            {slot.label} – {formatTimeInZone(Date.parse(slot.end), context.timeZone)}
          </span>
          <span className="block sm:ml-3 sm:inline">
            {coversCount(window.covers)}, {arrivalsCount(window.arrivals)}
          </span>
        </p>
        <div className="flex shrink-0 items-center">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Créneau précédent"
            disabled={!onPrevious}
            onClick={onPrevious ?? undefined}
            className={icon}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Créneau suivant"
            disabled={!onNext}
            onClick={onNext ?? undefined}
            className={icon}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Fermer le détail du créneau"
            onClick={onClose}
            className={icon}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="mt-1 space-y-2">
        {groups.length > 0 && (
          <ArrivalGroups label="Groupes du créneau" groups={groups} timeZone={context.timeZone} />
        )}
        <GroupsStatusNote
          detail={detail}
          reservations={reservations}
          onRetry={onRetryReservations}
        />
        <Link
          href={`/dashboard/reservations?date=${encodeURIComponent(context.consultedDate)}`}
          className="inline-flex min-h-11 items-center rounded-lg text-xs font-medium text-muted-foreground underline underline-offset-4 transition-all duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-9"
        >
          Voir les réservations
        </Link>
      </div>
    </div>
  );
}
