'use client';

import Link from 'next/link';
import { useSiteSelection } from '@/features/sites/site-context';
import { StatusBadge as StatusPill } from '@/components/StatusBadge';
import { ReportedDelayBadge } from '@/components/reservations/ReportedDelayBadge';
import { VipBadge } from '@/components/reservations/VipBadge';
import { Fragment, useEffect, useState, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { isValidE164Phone, normalizePhone } from '@suppernote/shared';
import { addDays, format, parseISO } from 'date-fns';
import { fr } from 'date-fns/locale';
import { useApi } from '../../../lib/api';
import { RestaurantTimeNotice } from '@/components/RestaurantTimeNotice';
import { useNowAtSlots, useRestaurantTimeZone } from '@/lib/use-restaurant-time';
import { zonedClock, zonedDayKey, slotInstant } from '@/lib/zoned-time';
import { compareBySlot, getDayReservations, slotMs } from '@/lib/day-reservations';
import {
  getErrorMessage,
  type ServiceCardBadge,
  type Reservation,
  type ReservationState,
  type WaitingListEntry,
  type WaitingListStatus,
} from '@/types/api';
import { ApiError } from '@/lib/api-error';
import { offerPresenceCorrection } from '@/features/service-close/presence-conflict';
import { useIsMobile } from '@/lib/useMediaQuery';
import { cn, formatPhone } from '@/lib/utils';
import { serviceOf } from '@/lib/service-period';
import MobileDataCard from '@/components/MobileDataCard';
import { ReservationAdditionLine, useReservationAddition } from '@/components/pos/real-spend';
import { useCapabilities } from '@/lib/use-capabilities';
import { ReservationCardGuarantee } from '@/features/card-guarantee/reservation-card-guarantee';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ChevronLeft, ChevronRight, MoreHorizontal, StickyNote } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ReservationDatePicker } from '@/components/reservation/reservation-date-picker';
import { dashboardDateTheme } from '@/components/ui/use-calendar';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import {
  CustomerChangeBadge,
  CustomerChangesBanner,
  latestChangeByReservation,
  useCustomerChanges,
} from '@/components/reservation/customer-changes';
import {
  confirmationFacts,
  confirmReservation,
  factsNotice,
  rereadMessage,
  reservationTime,
  staleConfirmationMessage,
  type ConfirmationFacts,
} from '@/lib/reservation-confirmation';
import {
  ServiceBadgeList,
  ServiceCardBadges,
  useServiceCards,
} from '@/components/reservation/service-card-badges';

const eur = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
});

const reservationState = (reservation: Reservation): ReservationState =>
  reservation.state ?? reservation.status;

const isActiveForTable = (state: ReservationState | string) =>
  state === 'PENDING' || state === 'CONFIRMED' || state === 'SEATED';

type ReservationAction = 'confirm' | 'allocate' | 'seat' | 'honor' | 'cancel' | 'no-show';

function actionsForReservation(
  reservation: Reservation,
  now: number,
): {
  primary: ReservationAction | null;
  secondary: ReservationAction[];
} {
  const state = reservationState(reservation);
  // Règle du serveur : terminée ou absente seulement à partir du créneau (`startsAt ?? reservedAt`).
  const started = slotMs(reservation) <= now;
  const noShow: ReservationAction[] = started ? ['no-show'] : [];
  if (state === 'PENDING') return { primary: 'confirm', secondary: ['cancel'] };
  if (state === 'CONFIRMED') {
    return {
      primary: reservation.tableId ? 'seat' : 'allocate',
      secondary: ['cancel', ...noShow],
    };
  }
  // Correction « installé puis absent » : exceptionnelle, confirmée dans un dialogue.
  if (state === 'SEATED' && started) return { primary: 'honor', secondary: noShow };
  return { primary: null, secondary: [] };
}

const actionLabels: Record<ReservationAction, string> = {
  confirm: 'Confirmer',
  allocate: 'Attribuer une table',
  seat: 'Installer',
  honor: 'Terminer',
  cancel: 'Annuler',
  'no-show': 'Marquer absent',
};

/**
 * Explication d'une confirmation indisponible ou à valider. Le serveur reste l'autorité :
 * ceci n'est qu'un reflet des conditions exposées (empreinte / validation humaine).
 */
function pendingConfirmation(
  reservation: Reservation,
): { label: string; disabled: boolean; detail: string } | null {
  if (reservationState(reservation) !== 'PENDING') return null;
  const req = reservation.confirmationRequirements;
  if (!req) return null;
  if (req.requiresCardGuarantee && req.guaranteeState !== 'SATISFIED') {
    return {
      label: 'Empreinte attendue',
      disabled: true,
      detail: 'Confirmation possible une fois l’empreinte enregistrée.',
    };
  }
  if (req.requiresCardGuarantee) {
    return {
      label: 'À valider',
      disabled: false,
      detail: 'Empreinte enregistrée, validation humaine attendue.',
    };
  }
  if (req.requiresManualValidation) {
    return { label: 'À valider', disabled: false, detail: 'Validation humaine attendue.' };
  }
  return null;
}

const channelLabel = (channel?: string | null) =>
  ({
    PHONE: 'Téléphone',
    WEB: 'En ligne',
    MCP: 'Assistant IA',
    OPENAI_RESERVE: 'ChatGPT',
    ADMIN: 'Équipe',
    API: 'API',
  })[channel ?? ''] ?? 'Non renseigné';

/** Arrivée dans 15 minutes ou déjà passée : « Installer » reprend l'aplat d'action principale. */
const SEAT_SOON_MS = 15 * 60_000;
const REREAD_LABEL = 'Actualiser la demande';

function ReservationNote({ note }: { note: string }) {
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            onKeyDown={(event) => event.stopPropagation()}
            className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
          >
            <StickyNote size={13} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{note}</span>
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-sm whitespace-pre-wrap break-words">{note}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

type Tab = 'reservations' | 'waiting-list';

type CustomerSuggestion = {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  visitCount: number | null;
  pastBookings?: number | null;
  lastVisitAt: string | null;
  badges: ServiceCardBadge[];
};

type WaitingListApiEntry = WaitingListEntry & {
  preferredSection?: { name: string } | null;
};

function mapWaitingListEntries(data: unknown[]): WaitingListEntry[] {
  return data.map((item) => {
    const entry = item as WaitingListApiEntry;
    return {
      ...entry,
      preferredSectionName: entry.preferredSectionName ?? entry.preferredSection?.name ?? null,
    };
  });
}

/** Jour demandé par l'URL, AAAA-MM-JJ ; null si absent ou inexistant. */
function requestedDay(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return Number.isNaN(parseISO(value).getTime()) ? null : value;
}

/** « 20 h 30 » depuis « 20:30 ». */
const spokenClock = (clock: string) => clock.replace(':', ' h ');

/** Plafond des groupes saisis par l'équipe, miroir de MAX_PARTY_SIZE_HARD_LIMIT côté API. */
const TEAM_MAX_PARTY_SIZE = 50;

/**
 * Recherche du carnet : nom sans espaces, accents ni casse ; téléphone en chiffres, aussi sous
 * forme nationale (« 06… » pour +33…).
 */
function matchesDaySearch(term: string, name: string, phone: string | null | undefined): boolean {
  const fold = (value: string) =>
    value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, '');
  if (fold(name).includes(fold(term))) return true;
  const digits = term.replace(/\D/g, '');
  if (!digits || !phone) return false;
  const phoneDigits = phone.replace(/\D/g, '');
  const national = phoneDigits.startsWith('33') ? `0${phoneDigits.slice(2)}` : phoneDigits;
  return phoneDigits.includes(digits) || national.includes(digits);
}

export default function ReservationsPage() {
  const { get, post, patch, del, orgId } = useApi();
  const isMobile = useIsMobile();
  // Aucune commande d'écriture tant que le rôle n'est pas connu, ni en lecture seule. Le serveur
  // reste l'autorité ; l'équipe de service garde ses gestes.
  const { activeSite, status: rightsStatus } = useSiteSelection();
  const readOnly = activeSite?.role === 'READ_ONLY';
  const canWrite = rightsStatus === 'ready' && !readOnly;

  const [creating, setCreating] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [selectedReservation, setSelectedReservation] = useState<Reservation | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('reservations');

  const [reservations, setReservations] = useState<Reservation[]>([]);
  // Écran de chargement complet seulement au premier affichage ; un changement de date garde la barre
  // de dates à l'écran et remplace seulement la liste.
  const [initialLoading, setInitialLoading] = useState(true);
  const [reservationsLoading, setReservationsLoading] = useState(false);
  // Recherche étendue à tout l'historique : liste chargée à la demande, jamais rafraîchie en continu.
  const [searchAllDates, setSearchAllDates] = useState(false);
  const [allDateReservations, setAllDateReservations] = useState<Reservation[]>([]);
  const [allDateLoading, setAllDateLoading] = useState(false);
  const [allDateError, setAllDateError] = useState('');

  const [waitingList, setWaitingList] = useState<WaitingListEntry[]>([]);
  const [waitingListLoading, setWaitingListLoading] = useState(false);
  const [daySearch, setDaySearch] = useState('');
  // Jour affiché, partagé par les réservations et la file d'attente : le service du jour d'abord.
  // Un lien avec `?date=` (carte « Ce soir ») le remplace, même quand la page est déjà ouverte.
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlDate = searchParams.get('date');
  const [appliedUrlDate, setAppliedUrlDate] = useState(urlDate);
  // Sans choix explicite, c'est aujourd'hui au restaurant : jamais le jour de l'appareil.
  const timeZone = useRestaurantTimeZone();
  const todayKey = timeZone ? zonedDayKey(new Date(), timeZone) : '';
  const [chosenDay, setChosenDay] = useState<string | null>(() => requestedDay(urlDate));
  if (urlDate !== appliedUrlDate) {
    setAppliedUrlDate(urlDate);
    const day = requestedDay(urlDate);
    if (day) setChosenDay(day);
  }
  /** Vide tant que ni l'URL ni le fuseau du restaurant ne donnent un jour. */
  const dateParam = chosenDay ?? todayKey;
  const selectedDate = dateParam ? parseISO(dateParam) : null;

  /** Un jour choisi à l'écran est gardé dans l'URL. */
  function selectDay(day: string) {
    setChosenDay(day);
    const params = new URLSearchParams(searchParams.toString());
    params.set('date', day);
    params.delete('reservation');
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }
  const shiftDay = (days: number) =>
    selectedDate && selectDay(format(addDays(selectedDate, days), 'yyyy-MM-dd'));

  // Établissement et jour affichés : une réponse partie d'ailleurs ne touche pas à l'écran courant.
  const scope = `${orgId}|${dateParam}`;
  const scopeRef = useRef(scope);
  useEffect(() => {
    scopeRef.current = scope;
  }, [scope]);

  // Réservation demandée par l'URL (`?reservation=`) : elle s'ouvre dès que la liste du jour est chargée.
  const requestedReservationId = searchParams.get('reservation');
  const requestedReservation = reservations.find(
    (reservation) => reservation.id === requestedReservationId,
  );
  const drawerReservation = selectedReservation ?? requestedReservation ?? null;

  function closeReservation() {
    setSelectedReservation(null);
    if (!requestedReservationId) return;
    // Sans ce paramètre, un nouveau clic sur la même carte ne rouvrirait rien. Le jour reste.
    const params = new URLSearchParams(searchParams.toString());
    params.delete('reservation');
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  const [error, setError] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingCancelId, setPendingCancelId] = useState<string | null>(null);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (
        event.key.toLowerCase() !== 'n' ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        readOnly ||
        event.repeat ||
        creating ||
        selectedReservation ||
        document.querySelector('[role="dialog"]') ||
        target?.isContentEditable ||
        target?.closest('input, textarea, select, [role="dialog"]')
      )
        return;
      event.preventDefault();
      setCreating(true);
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [creating, selectedReservation, readOnly]);
  useEffect(() => {
    if (!highlightedId) return;
    const timer = setTimeout(() => setHighlightedId(null), 5000);
    return () => clearTimeout(timer);
  }, [highlightedId]);

  const [serviceCardRevision, setServiceCardRevision] = useState(0);
  const serviceCards = useServiceCards(
    reservations.map(({ id }) => id),
    serviceCardRevision,
  );
  const customerChanges = useCustomerChanges();
  const customerChangeById = latestChangeByReservation(customerChanges);
  const countedReservations = reservations.filter(
    (reservation) => !['CANCELLED', 'NO_SHOW'].includes(reservationState(reservation)),
  );
  const hasEstimatedRevenue = reservations.some(
    (reservation) => reservation.estimatedRevenue != null,
  );
  const searchTerm = daySearch.trim();
  const daySorted = [...reservations].sort(compareBySlot);
  const allDatesActive = searchAllDates && searchTerm.length > 0;
  const visibleReservations = searchTerm
    ? (allDatesActive
        ? [...allDateReservations].sort((a, b) => slotMs(b) - slotMs(a) || a.id.localeCompare(b.id))
        : daySorted
      ).filter((reservation) =>
        matchesDaySearch(searchTerm, reservation.customerName, reservation.customerPhone),
      )
    : daySorted;
  const now = useNowAtSlots(visibleReservations.map(slotMs));
  const actionsFor = (reservation: Reservation) =>
    canWrite ? actionsForReservation(reservation, now) : { primary: null, secondary: [] };
  const listLoading = allDatesActive ? allDateLoading : reservationsLoading;
  // Repères midi / soir seulement sur une journée qui a les deux services.
  const showServiceHeaders =
    !allDatesActive &&
    new Set(
      visibleReservations.map((reservation) => serviceOf(reservationTime(reservation), timeZone)),
    ).size > 1;
  const startsService = (index: number) =>
    showServiceHeaders &&
    (index === 0 ||
      serviceOf(reservationTime(visibleReservations[index - 1]), timeZone) !==
        serviceOf(reservationTime(visibleReservations[index]), timeZone));
  const serviceReservations = (reservation: Reservation) =>
    visibleReservations.filter(
      (other) =>
        serviceOf(reservationTime(other), timeZone) ===
        serviceOf(reservationTime(reservation), timeZone),
    );
  /** Heure au restaurant, précédée de la date pour la recherche sur toutes les dates. */
  function slotLabel(value: string): string {
    if (!timeZone) return '—';
    const instant = new Date(value);
    const clock = zonedClock(instant, timeZone);
    if (!allDatesActive) return clock;
    return `${format(parseISO(zonedDayKey(instant, timeZone)), 'dd/MM/yyyy')} · ${clock}`;
  }
  /** Table installée avant l'heure : dit pourquoi « Terminer » n'est pas encore proposé. */
  function endHint(reservation: Reservation): string | null {
    if (!canWrite || !timeZone || reservationState(reservation) !== 'SEATED') return null;
    if (slotMs(reservation) <= now) return null;
    return `Fin possible à ${spokenClock(zonedClock(new Date(slotMs(reservation)), timeZone))}`;
  }

  async function loadAllDateReservations() {
    const startedScope = scopeRef.current;
    setAllDateLoading(true);
    setAllDateError('');
    try {
      const rows = await get<Reservation[]>('reservations');
      if (!Array.isArray(rows)) throw new Error('Réponse de réservations invalide.');
      if (scopeRef.current !== startedScope) return;
      setAllDateReservations(rows);
    } catch (err: unknown) {
      setAllDateError(getErrorMessage(err, 'Impossible de chercher les réservations.'));
    } finally {
      setAllDateLoading(false);
    }
  }
  const visibleWaitingList = searchTerm
    ? waitingList.filter((entry) =>
        matchesDaySearch(
          searchTerm,
          `${entry.customerFirstName} ${entry.customerLastName ?? ''}`,
          entry.customerPhone,
        ),
      )
    : waitingList;

  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [entryToRemove, setEntryToRemove] = useState<WaitingListEntry | null>(null);

  // Carnet ouvert : relecture du jour toutes les 30 s, sans squelette ni message d'erreur (la liste
  // reste affichée). Un onglet caché ne relit pas et se recharge au retour. Une action qui démarre
  // relance l'effet : une réponse partie avant est alors ignorée, elle ne remet pas un ancien statut.
  useEffect(() => {
    if (!orgId || !dateParam) return;
    let current = true;
    const refresh = () => {
      getDayReservations(get, dateParam)
        .then((data) => {
          if (current) setReservations(data);
        })
        .catch(() => {
          /* silencieux : la liste affichée reste à l'écran */
        })
        .finally(() => {
          if (current) setServiceCardRevision((revision) => revision + 1);
        });
      get<unknown[]>(`restaurants/${orgId}/waiting-list?date=${dateParam}`)
        .then((data) => {
          if (current) setWaitingList(mapWaitingListEntries(Array.isArray(data) ? data : []));
        })
        .catch(() => {
          /* silencieux : la file affichée reste à l'écran */
        });
    };
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (!timer) timer = setInterval(refresh, 30_000);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        refresh();
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      current = false;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [get, orgId, dateParam, pendingActionId, promotingId, removingId]);

  const fetchReservations = useCallback(async () => {
    if (!orgId) return;
    if (!dateParam) return setInitialLoading(false);
    const startedScope = `${orgId}|${dateParam}`;
    setReservationsLoading(true);
    setError('');
    try {
      // Sans `date`, l'API renvoie tout l'historique du compte, du plus ancien au plus récent : le service
      // de ce soir finissait sous des centaines de lignes passées.
      const data = await getDayReservations(get, dateParam);
      if (scopeRef.current !== startedScope) return;
      setReservations(Array.isArray(data) ? data : []);
    } catch (err: unknown) {
      if (scopeRef.current !== startedScope) return;
      setError(getErrorMessage(err, 'Impossible de charger les réservations'));
    } finally {
      setServiceCardRevision((revision) => revision + 1);
      setReservationsLoading(false);
      setInitialLoading(false);
    }
  }, [get, orgId, dateParam]);

  useEffect(() => {
    void fetchReservations();
  }, [fetchReservations]);

  const loadWaitingList = useCallback(async () => {
    if (!orgId || !dateParam) return;
    const startedScope = `${orgId}|${dateParam}`;
    setWaitingListLoading(true);
    setError('');
    try {
      const data = await get<unknown[]>(`restaurants/${orgId}/waiting-list?date=${dateParam}`);
      if (scopeRef.current !== startedScope) return;
      setWaitingList(mapWaitingListEntries(Array.isArray(data) ? data : []));
    } catch (err: unknown) {
      if (scopeRef.current !== startedScope) return;
      setError(getErrorMessage(err, "Impossible de charger la file d'attente"));
    } finally {
      setWaitingListLoading(false);
    }
  }, [orgId, get, dateParam]);

  useEffect(() => {
    loadWaitingList();
  }, [loadWaitingList]);

  // Faits lus par la personne pour chaque demande en attente, et messages qui imposent une relecture.
  const [readFacts, setReadFacts] = useState<Record<string, ConfirmationFacts>>({});
  const [rereadNotices, setRereadNotices] = useState<Record<string, string>>({});
  const confirmingRef = useRef(false);
  const noShowRef = useRef(false);
  const [noShowAsked, setNoShowAsked] = useState<Reservation | null>(null);
  // Changement d'établissement : rien de la maison précédente ne reste à l'écran.
  const [siteShown, setSiteShown] = useState(orgId);
  if (siteShown !== orgId) {
    setSiteShown(orgId);
    setReservations([]);
    setAllDateReservations([]);
    setWaitingList([]);
    setSearchAllDates(false);
    setSelectedReservation(null);
    setCreating(false);
    setInitialLoading(true);
    setReadFacts({});
    setRereadNotices({});
    setNoShowAsked(null);
  }
  // Ajusté pendant le rendu : la première valeur affichée est aussi la première retenue.
  const unread = [...reservations, ...allDateReservations].flatMap((reservation) => {
    if (reservationState(reservation) !== 'PENDING' || reservation.id in readFacts) return [];
    const facts = confirmationFacts(reservation);
    return facts ? [[reservation.id, facts] as const] : [];
  });
  if (unread.length > 0) {
    setReadFacts((previous) => ({ ...Object.fromEntries(unread), ...previous }));
  }

  function rereadNotice(reservation: Reservation): string | null {
    // Sans droit d'écriture il n'y a rien à confirmer, donc rien à relire avant d'agir.
    if (!canWrite) return null;
    if (reservationState(reservation) !== 'PENDING') {
      // Après une réponse incertaine, la demande peut être confirmée : on le signale jusqu'à relecture.
      return rereadNotices[reservation.id] ?? null;
    }
    return (
      rereadNotices[reservation.id] ??
      factsNotice(readFacts[reservation.id], confirmationFacts(reservation))
    );
  }

  async function rereadReservation(id: string) {
    if (confirmingRef.current || pendingActionId) return;
    confirmingRef.current = true;
    setPendingActionId(id);
    const startedScope = scopeRef.current;
    try {
      const day = await getDayReservations(get, dateParam);
      const all = allDatesActive ? await get<Reservation[]>('reservations') : null;
      if (scopeRef.current !== startedScope) return;
      setReservations(day);
      if (all) setAllDateReservations(all);
      const fresh = (all ?? day).find((reservation) => reservation.id === id);
      const facts = fresh ? confirmationFacts(fresh) : null;
      setReadFacts((previous) => {
        const next = { ...previous };
        if (facts) next[id] = facts;
        else delete next[id];
        return next;
      });
      setRereadNotices(({ [id]: _read, ...others }) => others);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Impossible d’actualiser la demande.'));
    } finally {
      confirmingRef.current = false;
      setPendingActionId(null);
    }
  }

  async function confirmPending(reservation: Reservation) {
    const facts = confirmationFacts(reservation);
    if (!facts || rereadNotice(reservation) || confirmingRef.current || pendingActionId) return;
    const { id, customerName } = reservation;
    confirmingRef.current = true;
    setPendingActionId(id);
    const startedScope = scopeRef.current;
    try {
      setError('');
      const updated = await confirmReservation<Reservation>(post, id, facts);
      const apply = (rows: Reservation[]) =>
        rows.map((r) => (r.id === id ? { ...r, ...updated } : r));
      setReservations(apply);
      setAllDateReservations(apply);
    } catch (err: unknown) {
      if (scopeRef.current !== startedScope) return;
      // La liste relue montre « Empreinte attendue », bouton bloqué : rien d'autre à acquitter.
      const guarantee = err instanceof ApiError && err.code === 'GUARANTEE_PENDING';
      const notice = guarantee ? null : rereadMessage(err);
      if (guarantee) toast.error(err.message);
      else {
        const message = notice ?? getErrorMessage(err, 'La réservation n’a pas pu être confirmée.');
        toast.error(`${customerName} : ${message}`);
      }
      if (notice) setRereadNotices((previous) => ({ ...previous, [id]: notice }));
      // La demande a bougé : on la relit pour montrer ses nouvelles valeurs. Rien n'est renvoyé.
      if (guarantee || staleConfirmationMessage(err)) await reloadShown(startedScope);
    } finally {
      confirmingRef.current = false;
      setPendingActionId(null);
    }
  }

  /** Relit ce qui est affiché après un refus. Ne renvoie jamais l'écriture. */
  async function reloadShown(startedScope: string): Promise<Reservation[] | null> {
    try {
      const day = await getDayReservations(get, dateParam);
      const all = allDatesActive ? await get<Reservation[]>('reservations') : null;
      if (scopeRef.current !== startedScope) return null;
      setReservations(day);
      if (all) setAllDateReservations(all);
      return all ?? day;
    } catch {
      /* le message du refus suffit ; « Actualiser » reste disponible */
      return null;
    }
  }

  /** L'état et le créneau lus partent avec la demande : le serveur refuse s'ils ont changé. */
  async function markNoShow(reservation: Reservation, contradictsPresence?: true) {
    if (noShowRef.current || pendingActionId) return;
    noShowRef.current = true;
    const { id, customerName } = reservation;
    const expected = {
      state: reservationState(reservation),
      startsAt: reservationTime(reservation),
    };
    setPendingActionId(id);
    const startedScope = scopeRef.current;
    try {
      setError('');
      const updated = await post<Reservation>(`reservations/${id}/no-show`, {
        expected,
        ...(contradictsPresence && { contradictsPresence }),
      });
      const apply = (rows: Reservation[]) =>
        rows.map((r) => (r.id === id ? { ...r, ...updated } : r));
      setReservations(apply);
      setAllDateReservations(apply);
    } catch (err: unknown) {
      if (scopeRef.current !== startedScope) return;
      if (
        offerPresenceCorrection(err, customerName, activeSite?.role, () =>
          markNoShow(reservation, true),
        )
      ) {
        await reloadShown(startedScope);
        return;
      }
      const conflict = err instanceof ApiError && err.kind === 'conflict';
      // Route absente (serveur restauré) ou réservation introuvable : aucun repli vers le PATCH.
      const missing = err instanceof ApiError && (err.status === 404 || err.status === 405);
      const unsure = err instanceof TypeError || (err instanceof ApiError && err.status >= 500);
      const fresh =
        conflict || missing || unsure
          ? (await reloadShown(startedScope))?.find((row) => row.id === id)
          : undefined;
      let message = getErrorMessage(err, 'Impossible de mettre à jour le statut');
      if (conflict) {
        const moved = fresh && Date.parse(reservationTime(fresh)) !== Date.parse(expected.startsAt);
        const change = !fresh
          ? 'Elle n’est plus dans ce carnet.'
          : moved && timeZone
            ? `Son créneau est maintenant ${spokenClock(zonedClock(new Date(reservationTime(fresh)), timeZone))}.`
            : reservationState(fresh) !== expected.state
              ? 'Son statut a changé.'
              : 'Vérifiez la ligne avant de recommencer.';
        message = `La réservation a changé, elle n’a pas été marquée absente. ${change}`;
      } else if (missing) {
        message = '« Marquer absent » est indisponible. Rien n’a été modifié.';
      } else if (unsure) {
        message = 'Nous ne savons pas si l’absence a été enregistrée. Vérifiez le carnet.';
      }
      toast.error(`${customerName} : ${message}`);
    } finally {
      noShowRef.current = false;
      setPendingActionId(null);
    }
  }

  async function transitionState(id: string, state: 'SEATED' | 'HONORED') {
    if (pendingActionId || !orgId) return;
    setPendingActionId(id);
    setError('');
    const startedScope = scopeRef.current;
    try {
      await patch<void>(`restaurants/${orgId}/floor-plan/reservations/${id}/state`, { state });
      setReservations((prev) =>
        prev.map((reservation) =>
          reservation.id === id
            ? { ...reservation, state, status: state === 'SEATED' ? 'SEATED' : reservation.status }
            : reservation,
        ),
      );
      try {
        const data = await getDayReservations(get, dateParam);
        if (scopeRef.current !== startedScope) return;
        setReservations(Array.isArray(data) ? data : []);
      } catch {
        toast.error('Statut mis à jour, mais la liste n’a pas pu être actualisée.');
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && err.kind === 'conflict') {
        // La liste affichée est périmée (autre appareil) ou le créneau est terminé : on la rafraîchit.
        if (err.code === 'TABLE_OCCUPIED') {
          toast.error('Cette table est encore occupée. Libérez-la d’abord dans la Salle.', {
            action: {
              label: 'Ouvrir la Salle',
              onClick: () => router.push('/dashboard/floor-plan'),
            },
          });
        } else {
          toast.error(
            'Cette réservation a changé entre-temps ou son créneau est terminé. Liste actualisée.',
          );
        }
        try {
          const data = await getDayReservations(get, dateParam);
          if (scopeRef.current !== startedScope) return;
          setReservations(Array.isArray(data) ? data : []);
        } catch {
          /* le message ci-dessus suffit ; « Actualiser » reste disponible */
        }
      } else {
        toast.error(getErrorMessage(err, 'Impossible de mettre à jour la réservation.'));
      }
    } finally {
      setPendingActionId(null);
    }
  }

  function runReservationAction(reservation: Reservation, action: ReservationAction) {
    if (pendingActionId || !canWrite) return;
    if (action === 'confirm') {
      if (pendingConfirmation(reservation)?.disabled) return;
      return void confirmPending(reservation);
    }
    if (action === 'allocate') return void allocateTable(reservation.id);
    if (action === 'seat') return void transitionState(reservation.id, 'SEATED');
    if (action === 'honor') return void transitionState(reservation.id, 'HONORED');
    if (action === 'cancel') {
      setPendingCancelId(reservation.id);
      setConfirmOpen(true);
      return;
    }
    if (action === 'no-show') {
      // Table installée : geste exceptionnel et définitif, confirmé à part.
      if (reservationState(reservation) === 'SEATED') return setNoShowAsked(reservation);
      return void markNoShow(reservation);
    }
  }

  async function confirmCancelReservation() {
    if (!pendingCancelId || pendingActionId) return;
    const id = pendingCancelId;
    setPendingActionId(id);
    try {
      setError('');
      const updated = await patch<Reservation>(`reservations/${id}`, { status: 'CANCELLED' });
      setReservations((prev) => prev.map((r) => (r.id === id ? { ...r, ...updated } : r)));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Impossible d’annuler la réservation'));
    } finally {
      setConfirmOpen(false);
      setPendingCancelId(null);
      setPendingActionId(null);
    }
  }

  async function allocateTable(id: string) {
    if (pendingActionId) return;
    setPendingActionId(id);
    setError('');
    try {
      const updated = await post<Reservation>(`reservations/${id}/allocate-table`);
      setReservations((prev) => prev.map((r) => (r.id === id ? { ...r, ...updated } : r)));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Impossible d’attribuer une table'));
    } finally {
      setPendingActionId(null);
    }
  }

  async function promoteEntry(entry: WaitingListEntry) {
    setPromotingId(entry.id);
    try {
      await post(`restaurants/${orgId}/waiting-list/${entry.id}/promote`);
      toast.success('Réservation confirmée');
      await Promise.all([loadWaitingList(), fetchReservations()]);
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Impossible de confirmer la réservation');
      if (msg === 'no_compatible_table' || msg.includes('no_compatible_table')) {
        toast.error('Aucune table compatible');
      } else if (msg.includes('already_promoted')) {
        toast.error('Cette demande a déjà reçu une table');
        await loadWaitingList();
      } else {
        toast.error(msg);
      }
    } finally {
      setPromotingId(null);
    }
  }

  async function removeEntry(entry: WaitingListEntry) {
    setRemovingId(entry.id);
    setError('');
    try {
      await del(`restaurants/${orgId}/waiting-list/${entry.id}`);
      setWaitingList((prev) => prev.filter((e) => e.id !== entry.id));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Impossible de retirer l'entrée"));
    } finally {
      setRemovingId(null);
      setEntryToRemove(null);
    }
  }

  if (initialLoading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <Skeleton className="h-8 w-36 rounded-full" />
          <Skeleton className="h-4 w-24" />
        </div>
        <div className="space-y-2">
          {[1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 md:space-y-6" style={dashboardDateTheme}>
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-xl md:text-2xl font-semibold tracking-tight">Réservations</h1>
          {canWrite && timeZone && <Button onClick={() => setCreating(true)}>+ Réservation</Button>}
        </div>
        {activeTab === 'reservations' && (
          <span className="text-sm text-muted-foreground">
            {countedReservations.length} réservation{countedReservations.length === 1 ? '' : 's'} ·{' '}
            {countedReservations.reduce((sum, reservation) => sum + reservation.partySize, 0)}{' '}
            couverts
          </span>
        )}
        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            setActiveTab(value as Tab);
            setError('');
          }}
        >
          <TabsList>
            <TabsTrigger value="reservations" className="transition-all duration-200">
              Réservations{' '}
              <span className="ml-1.5 tabular-nums text-muted-foreground">
                {countedReservations.length}
              </span>
            </TabsTrigger>
            <TabsTrigger value="waiting-list" className="transition-all duration-200">
              File d&apos;attente{' '}
              <span className="ml-1.5 tabular-nums text-muted-foreground">
                {waitingList.length}
              </span>
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {!timeZone && <RestaurantTimeNotice />}

      {readOnly && (
        <p className="text-sm text-muted-foreground">
          Lecture seule : vous pouvez consulter les réservations, sans les modifier.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Jour précédent"
          disabled={!selectedDate}
          onClick={() => shiftDay(-1)}
          className="transition-all duration-200"
        >
          <ChevronLeft size={16} />
        </Button>
        {dateParam && (
          <ReservationDatePicker
            value={dateParam}
            min="1900-01-01"
            max="2100-12-31"
            theme={dashboardDateTheme}
            onChange={selectDay}
          />
        )}
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Jour suivant"
          disabled={!selectedDate}
          onClick={() => shiftDay(1)}
          className="transition-all duration-200"
        >
          <ChevronRight size={16} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!todayKey || dateParam === todayKey}
          onClick={() => selectDay(todayKey)}
          className="transition-all duration-200"
        >
          Aujourd’hui
        </Button>
        <Input
          type="search"
          aria-label="Rechercher par nom ou téléphone"
          placeholder="Nom ou téléphone"
          value={daySearch}
          onChange={(event) => {
            setDaySearch(event.target.value);
            if (!event.target.value.trim()) setSearchAllDates(false);
          }}
          className="w-full sm:w-64 md:ml-auto"
        />
        {activeTab === 'reservations' && searchTerm && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={allDatesActive}
            disabled={allDateLoading}
            onClick={() => {
              if (allDatesActive) {
                setSearchAllDates(false);
              } else {
                setSearchAllDates(true);
                void loadAllDateReservations();
              }
            }}
            className="transition-all duration-200"
          >
            {allDatesActive ? 'Revenir au jour affiché' : 'Chercher sur toutes les dates'}
          </Button>
        )}
      </div>

      {error && (
        <DataFetchError
          message={error}
          onRetry={activeTab === 'waiting-list' ? loadWaitingList : fetchReservations}
          retrying={activeTab === 'waiting-list' ? waitingListLoading : reservationsLoading}
        />
      )}

      {activeTab === 'reservations' && allDatesActive && allDateError && (
        <DataFetchError
          message={allDateError}
          onRetry={loadAllDateReservations}
          retrying={allDateLoading}
        />
      )}

      {activeTab === 'reservations' && selectedDate && (
        <>
          <CustomerChangesBanner changes={customerChanges} />
          {listLoading ? (
            <div className="space-y-2" aria-busy="true">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-12 w-full rounded-xl" />
              ))}
            </div>
          ) : allDatesActive && allDateError ? null : !allDatesActive &&
            reservations.length === 0 ? (
            error ? null : (
              <p className="text-sm text-muted-foreground">
                Aucune réservation le {format(selectedDate, 'EEEE d MMMM', { locale: fr })}{' '}
                <Link
                  href="/dashboard/widget"
                  className="font-medium text-foreground underline underline-offset-4 transition-all duration-200 hover:text-primary"
                >
                  Ouvrir le widget
                </Link>
              </p>
            )
          ) : visibleReservations.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Aucune réservation ne correspond à « {searchTerm} ».{' '}
              <button
                type="button"
                onClick={() => setDaySearch('')}
                className="font-medium text-foreground underline underline-offset-4 transition-all duration-200 hover:text-primary"
              >
                Effacer la recherche
              </button>
            </p>
          ) : isMobile ? (
            /* ========== MOBILE: Reservation Card List ========== */
            <div className="space-y-2.5">
              {visibleReservations.map((res, index) =>
                (() => {
                  const state = reservationState(res);
                  const available = actionsFor(res);
                  const pendingInfo = pendingConfirmation(res);
                  const notice = rereadNotice(res);
                  return (
                    <Fragment key={res.id}>
                      {startsService(index) && (
                        <p className="px-1 pt-2 text-xs text-muted-foreground">
                          <ServiceSummary
                            label={serviceOf(reservationTime(res), timeZone)}
                            reservations={serviceReservations(res)}
                          />
                        </p>
                      )}
                      <MobileDataCard
                        accentClass={highlightedId === res.id ? 'border-l-primary' : undefined}
                        onClick={() => setSelectedReservation(res)}
                        title={res.customerName}
                        subtitle={[
                          res.customerPhone && formatPhone(res.customerPhone),
                          channelLabel(res.channel),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        badge={
                          <div className="flex flex-wrap gap-1">
                            {state !== 'CONFIRMED' && <StatusBadge status={state} />}
                            {res.overbooked && <StatusPill level="action">Surbooking</StatusPill>}
                            <VipBadge isVip={res.isVip} />
                            <ReportedDelayBadge delay={res.reportedDelay} timeZone={timeZone} />
                            <CustomerChangeBadge change={customerChangeById.get(res.id)} />
                            {endHint(res) && (
                              <span className="text-xs text-muted-foreground">{endHint(res)}</span>
                            )}
                          </div>
                        }
                        primaryAction={
                          notice
                            ? {
                                label: REREAD_LABEL,
                                className: 'min-h-[44px]',
                                disabled: pendingActionId !== null,
                                onClick: () => void rereadReservation(res.id),
                              }
                            : available.primary
                              ? {
                                  label: pendingInfo
                                    ? pendingInfo.label
                                    : pendingActionId === res.id
                                      ? 'En cours…'
                                      : actionLabels[available.primary],
                                  disabled:
                                    pendingActionId !== null || pendingInfo?.disabled === true,
                                  onClick: () => runReservationAction(res, available.primary!),
                                }
                              : undefined
                        }
                        actions={available.secondary.map((action) => ({
                          label: actionLabels[action],
                          colorClass: 'bg-secondary text-secondary-foreground',
                          onClick: () => runReservationAction(res, action),
                        }))}
                        details={[
                          ...(notice
                            ? [
                                {
                                  label: 'À relire',
                                  value: (
                                    <span role="alert" className="whitespace-normal text-warning">
                                      {notice}
                                    </span>
                                  ),
                                },
                              ]
                            : []),
                          {
                            label: allDatesActive ? 'Date et heure' : 'Heure',
                            value: (
                              <span className="font-semibold tabular-nums text-foreground">
                                {slotLabel(reservationTime(res))}
                              </span>
                            ),
                          },
                          {
                            label: 'Couverts',
                            value: <span className="tabular-nums">{res.partySize} pers.</span>,
                          },
                          {
                            label: 'Table',
                            value: res.tableId ? (
                              (res.table?.name ?? '—')
                            ) : isActiveForTable(state) ? (
                              <StatusPill level="action">Sans table</StatusPill>
                            ) : (
                              '—'
                            ),
                          },
                          ...(res.specialRequests
                            ? [
                                {
                                  label: 'Notes',
                                  value: (
                                    <span className="line-clamp-2 whitespace-normal">
                                      {res.specialRequests}
                                    </span>
                                  ),
                                },
                              ]
                            : []),
                          ...(serviceCards.loading ||
                          serviceCards.unavailable.has(res.id) ||
                          (serviceCards.cards.get(res.id)?.badges.length ?? 0) > 0
                            ? [
                                {
                                  label: 'Fiche',
                                  value: (
                                    <ServiceCardBadges
                                      reservationId={res.id}
                                      state={serviceCards}
                                    />
                                  ),
                                },
                              ]
                            : []),
                          ...(hasEstimatedRevenue
                            ? [
                                {
                                  label: 'Revenu estimé',
                                  value:
                                    res.estimatedRevenue != null
                                      ? eur.format(res.estimatedRevenue)
                                      : '—',
                                },
                              ]
                            : []),
                        ]}
                      />
                    </Fragment>
                  );
                })(),
              )}
            </div>
          ) : (
            /* ========== DESKTOP: Reservation Table ========== */
            <div className="suppernote-card overflow-hidden">
              <div className="mobile-table-wrapper">
                <Table className="[&_th]:px-2 [&_td]:px-2">
                  <TableHeader>
                    <TableRow className="bg-muted/20 hover:bg-muted/20">
                      <TableHead className={allDatesActive ? 'min-w-[110px]' : 'w-[64px]'}>
                        {allDatesActive ? 'Date et heure' : 'Heure'}
                      </TableHead>
                      <TableHead className="min-w-[110px]">Client</TableHead>
                      <TableHead className="w-[70px] text-center">Couverts</TableHead>
                      {hasEstimatedRevenue && (
                        <TableHead className="hidden xl:table-cell">Revenu estimé</TableHead>
                      )}
                      <TableHead className="min-w-[90px]">Statut</TableHead>
                      <TableHead className="min-w-[85px]">Table</TableHead>
                      <TableHead className="w-[140px] text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleReservations.map((res, index) => (
                      <Fragment key={res.id}>
                        {startsService(index) && (
                          <TableRow className="bg-muted/20 hover:bg-muted/20">
                            <TableCell
                              colSpan={hasEstimatedRevenue ? 7 : 6}
                              className="py-2 text-xs text-muted-foreground"
                            >
                              <ServiceSummary
                                label={serviceOf(reservationTime(res), timeZone)}
                                reservations={serviceReservations(res)}
                              />
                            </TableCell>
                          </TableRow>
                        )}
                        <TableRow
                          className={cn(
                            'cursor-pointer transition-all duration-200 hover:bg-accent',
                            highlightedId === res.id && 'bg-accent',
                          )}
                          onClick={() => setSelectedReservation(res)}
                          tabIndex={0}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              setSelectedReservation(res);
                            }
                          }}
                        >
                          {(() => {
                            const state = reservationState(res);
                            return (
                              <>
                                <TableCell className="py-3">
                                  <time
                                    dateTime={reservationTime(res)}
                                    className="text-sm font-semibold tabular-nums text-foreground"
                                  >
                                    {slotLabel(reservationTime(res))}
                                  </time>
                                </TableCell>
                                <TableCell className="max-w-[220px] py-3">
                                  <div className="min-w-0">
                                    <div className="flex min-w-0 items-center gap-1.5">
                                      <p className="truncate font-medium" title={res.customerName}>
                                        {res.customerName}
                                      </p>
                                      <VipBadge isVip={res.isVip} compact />
                                      {res.overbooked && (
                                        <StatusPill level="action">Surbooking</StatusPill>
                                      )}
                                    </div>
                                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                      {[
                                        res.customerPhone && formatPhone(res.customerPhone),
                                        channelLabel(res.channel),
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </p>
                                    {res.specialRequests && (
                                      <ReservationNote note={res.specialRequests} />
                                    )}
                                    {rereadNotice(res) && (
                                      <p role="alert" className="mt-1 text-xs text-warning">
                                        {rereadNotice(res)}
                                      </p>
                                    )}
                                    <ServiceCardBadges
                                      reservationId={res.id}
                                      state={serviceCards}
                                      className="mt-1.5"
                                    />
                                  </div>
                                </TableCell>
                                <TableCell className="py-3 text-center font-medium tabular-nums">
                                  {res.partySize}
                                </TableCell>
                                {hasEstimatedRevenue && (
                                  <TableCell className="hidden py-3 tabular-nums xl:table-cell">
                                    {res.estimatedRevenue != null
                                      ? eur.format(res.estimatedRevenue)
                                      : '—'}
                                  </TableCell>
                                )}
                                <TableCell className="py-3">
                                  <div className="flex flex-wrap gap-1">
                                    {state !== 'CONFIRMED' && <StatusBadge status={state} />}
                                    <ReportedDelayBadge
                                      delay={res.reportedDelay}
                                      timeZone={timeZone}
                                    />
                                    <CustomerChangeBadge change={customerChangeById.get(res.id)} />
                                  </div>
                                </TableCell>
                                <TableCell className="py-3">
                                  {res.tableId ? (
                                    (res.table?.name ?? '—')
                                  ) : isActiveForTable(state) ? (
                                    <div className="flex items-center gap-2">
                                      <StatusPill level="action">Sans table</StatusPill>
                                    </div>
                                  ) : (
                                    '—'
                                  )}
                                </TableCell>
                                <TableCell
                                  className="py-3 text-right"
                                  onClick={(event) => event.stopPropagation()}
                                  onKeyDown={(event) => event.stopPropagation()}
                                >
                                  {(() => {
                                    const available = actionsFor(res);
                                    const pendingInfo = pendingConfirmation(res);
                                    return (
                                      <div className="flex items-center justify-end gap-1">
                                        {rereadNotice(res) ? (
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            disabled={pendingActionId !== null}
                                            onClick={() => void rereadReservation(res.id)}
                                            className="min-h-[44px] whitespace-nowrap px-3 text-xs transition-all duration-200"
                                          >
                                            {REREAD_LABEL}
                                          </Button>
                                        ) : (
                                          available.primary && (
                                            <Button
                                              size="sm"
                                              variant={
                                                available.primary !== 'seat' ||
                                                slotMs(res) - now <= SEAT_SOON_MS
                                                  ? 'default'
                                                  : 'outline'
                                              }
                                              disabled={
                                                pendingActionId !== null ||
                                                pendingInfo?.disabled === true
                                              }
                                              title={pendingInfo?.detail}
                                              onClick={() =>
                                                runReservationAction(res, available.primary!)
                                              }
                                              className="h-8 whitespace-nowrap px-3 text-xs transition-all duration-200"
                                            >
                                              {pendingInfo
                                                ? pendingInfo.label
                                                : pendingActionId === res.id
                                                  ? 'En cours…'
                                                  : actionLabels[available.primary]}
                                            </Button>
                                          )
                                        )}
                                        {endHint(res) && (
                                          <span className="text-xs text-muted-foreground">
                                            {endHint(res)}
                                          </span>
                                        )}
                                        {available.secondary.length > 0 && (
                                          <DropdownMenu modal={false}>
                                            <DropdownMenuTrigger asChild>
                                              <Button
                                                variant="outline"
                                                size="icon"
                                                className="h-8 w-8 shrink-0 transition-all duration-200"
                                                disabled={pendingActionId !== null}
                                                aria-label={`Autres actions pour ${res.customerName}`}
                                              >
                                                <MoreHorizontal className="h-4 w-4" />
                                              </Button>
                                            </DropdownMenuTrigger>
                                            <DropdownMenuContent align="end">
                                              {available.secondary.map((action) => (
                                                <DropdownMenuItem
                                                  key={action}
                                                  onSelect={() => runReservationAction(res, action)}
                                                >
                                                  {actionLabels[action]}
                                                </DropdownMenuItem>
                                              ))}
                                            </DropdownMenuContent>
                                          </DropdownMenu>
                                        )}
                                      </div>
                                    );
                                  })()}
                                </TableCell>
                              </>
                            );
                          })()}
                        </TableRow>
                      </Fragment>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </>
      )}

      {activeTab === 'waiting-list' && selectedDate && (
        <div className="space-y-4">
          {waitingListLoading ? (
            <div className="space-y-2">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-12 w-full rounded-xl" />
              ))}
            </div>
          ) : waitingList.length === 0 ? (
            error ? null : (
              <p className="text-sm text-muted-foreground">
                Aucune demande en attente le {format(selectedDate, 'EEEE d MMMM', { locale: fr })}
              </p>
            )
          ) : visibleWaitingList.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Aucune demande ne correspond à « {searchTerm} ».{' '}
              <button
                type="button"
                onClick={() => setDaySearch('')}
                className="font-medium text-foreground underline underline-offset-4 transition-all duration-200 hover:text-primary"
              >
                Effacer la recherche
              </button>
            </p>
          ) : isMobile ? (
            // Sur téléphone : une carte par demande, avec « Confirmer la réservation » visible sans défilement latéral.
            <div className="space-y-2">
              {visibleWaitingList.map((entry) => (
                <div key={entry.id}>
                  <MobileDataCard
                    title={`#${entry.position} · ${`${entry.customerFirstName} ${entry.customerLastName ?? ''}`.trim()}`}
                    subtitle={entry.customerPhone ? formatPhone(entry.customerPhone) : undefined}
                    badge={<WaitingListStatusBadge status={entry.status} />}
                    details={[
                      { label: 'Couverts', value: entry.partySize },
                      {
                        label: 'Heure',
                        value: timeZone ? zonedClock(new Date(entry.slotStart), timeZone) : '—',
                      },
                      { label: 'Section', value: entry.preferredSectionName || '—' },
                    ]}
                    primaryAction={
                      canWrite && entry.status === 'PENDING'
                        ? {
                            label:
                              promotingId === entry.id
                                ? 'Confirmation…'
                                : 'Confirmer la réservation',
                            onClick: () => void promoteEntry(entry),
                            disabled: promotingId === entry.id,
                          }
                        : undefined
                    }
                    actions={
                      canWrite
                        ? [
                            {
                              label: 'Retirer',
                              colorClass: 'bg-secondary text-secondary-foreground',
                              onClick: () => setEntryToRemove(entry),
                            },
                          ]
                        : []
                    }
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="suppernote-card overflow-hidden">
              <div className="mobile-table-wrapper">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="hidden xl:table-cell">Position</TableHead>
                      <TableHead>Nom</TableHead>
                      <TableHead className="hidden lg:table-cell">Téléphone</TableHead>
                      <TableHead>Couverts</TableHead>
                      <TableHead>Heure</TableHead>
                      <TableHead className="hidden xl:table-cell">Section</TableHead>
                      <TableHead>Statut</TableHead>
                      {canWrite && <TableHead className="text-right">Actions</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleWaitingList.map((entry) => (
                      <TableRow
                        key={entry.id}
                        className="transition-all duration-200 hover:bg-accent"
                      >
                        <TableCell className="hidden font-medium xl:table-cell">
                          #{entry.position}
                        </TableCell>
                        <TableCell>
                          {`${entry.customerFirstName} ${entry.customerLastName ?? ''}`.trim()}
                          <span className="block text-xs text-muted-foreground lg:hidden">
                            {entry.customerPhone ? formatPhone(entry.customerPhone) : '—'}
                          </span>
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground lg:table-cell">
                          {entry.customerPhone ? formatPhone(entry.customerPhone) : '—'}
                        </TableCell>
                        <TableCell>{entry.partySize}</TableCell>
                        <TableCell>
                          {timeZone ? zonedClock(new Date(entry.slotStart), timeZone) : '—'}
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground xl:table-cell">
                          {entry.preferredSectionName || <span className="opacity-50">—</span>}
                        </TableCell>
                        <TableCell>
                          <WaitingListStatusBadge status={entry.status} />
                        </TableCell>
                        {canWrite && (
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-1">
                              {entry.status === 'PENDING' && (
                                <Button
                                  size="sm"
                                  className="h-8 whitespace-nowrap px-3 text-xs"
                                  disabled={promotingId === entry.id}
                                  onClick={() => promoteEntry(entry)}
                                >
                                  {promotingId === entry.id
                                    ? 'Confirmation…'
                                    : 'Confirmer la réservation'}
                                </Button>
                              )}
                              <DropdownMenu modal={false}>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    size="icon"
                                    variant="outline"
                                    className="h-8 w-8 shrink-0 transition-all duration-200"
                                    disabled={removingId === entry.id}
                                    aria-label={`Autres actions pour ${`${entry.customerFirstName} ${entry.customerLastName ?? ''}`.trim()}`}
                                  >
                                    <MoreHorizontal className="h-4 w-4" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem onSelect={() => setEntryToRemove(entry)}>
                                    Retirer
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </div>
      )}

      {creating && canWrite && timeZone && (
        <CreateReservation
          timeZone={timeZone}
          initialDate={dateParam}
          restaurantId={orgId!}
          get={get}
          post={post}
          onClose={() => setCreating(false)}
          onSaved={async (id, date) => {
            setCreating(false);
            setHighlightedId(id);
            if (date === dateParam) await fetchReservations();
            else selectDay(date);
          }}
        />
      )}

      {drawerReservation && (
        <ReservationDetails
          timeZone={timeZone}
          reservation={drawerReservation}
          serviceCards={serviceCards}
          onClose={closeReservation}
          onSaved={async () => {
            const editedId = drawerReservation.id;
            setReadFacts(({ [editedId]: _edited, ...others }) => others);
            closeReservation();
            await fetchReservations();
          }}
          post={post}
          readOnly={!canWrite}
        />
      )}

      <ConfirmDialog
        open={entryToRemove !== null}
        pending={removingId !== null}
        onConfirm={() => {
          if (entryToRemove) void removeEntry(entryToRemove);
        }}
        onCancel={() => setEntryToRemove(null)}
        title="Retirer de la file d'attente ?"
        description="Cette demande sera retirée de la file d'attente."
        confirmLabel="Confirmer le retrait"
        variant="destructive"
      />
      <ConfirmDialog
        open={noShowAsked !== null}
        onConfirm={() => {
          if (noShowAsked) void markNoShow(noShowAsked);
          setNoShowAsked(null);
        }}
        onCancel={() => setNoShowAsked(null)}
        title="Marquer absent ?"
        description={
          noShowAsked
            ? `Cette table est indiquée comme installée. Confirmez-vous que les clients ne sont pas venus ?\n${noShowAsked.customerName} · ${noShowAsked.partySize} personne${noShowAsked.partySize > 1 ? 's' : ''} · ${slotLabel(reservationTime(noShowAsked))}`
            : ''
        }
        confirmLabel="Marquer absent"
        cancelLabel="Annuler"
        variant="destructive"
      />
      <ConfirmDialog
        open={confirmOpen}
        pending={pendingActionId === pendingCancelId && pendingCancelId !== null}
        onConfirm={confirmCancelReservation}
        onCancel={() => {
          setConfirmOpen(false);
          setPendingCancelId(null);
        }}
        title="Annuler la réservation"
        description="Cette réservation passera au statut Annulée. Son historique restera conservé."
        confirmLabel="Annuler la réservation"
        variant="destructive"
      />
    </div>
  );
}

function CreateReservation({
  initialDate,
  restaurantId,
  get,
  post,
  onClose,
  onSaved,
  timeZone,
}: {
  timeZone: string;
  initialDate: string;
  restaurantId: string;
  get: ReturnType<typeof useApi>['get'];
  post: ReturnType<typeof useApi>['post'];
  onClose: () => void;
  onSaved: (id: string, date: string) => Promise<void>;
}) {
  const staff = useSiteSelection().activeSite?.role === 'STAFF';
  const [partySize, setPartySize] = useState('2');
  const [date, setDate] = useState(initialDate);
  const [slot, setSlot] = useState<{ time: string; available: boolean } | null>(null);
  const [slots, setSlots] = useState<{ time: string; available: boolean; past: boolean }[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const [reloadSlots, setReloadSlots] = useState(0);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [search, setSearch] = useState('');
  const [searchField, setSearchField] = useState<'phone' | 'name' | null>(null);
  const [customers, setCustomers] = useState<CustomerSuggestion[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerSuggestion | null>(null);
  const [searchError, setSearchError] = useState(false);
  const [confirmSlot, setConfirmSlot] = useState<{ time: string; available: boolean } | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const [initialKey] = useState(() => crypto.randomUUID());
  const key = useRef<string | null>(initialKey);
  const lastPayload = useRef('');
  const size = Number(partySize);
  const validSize = Number.isInteger(size) && size >= 1 && size <= TEAM_MAX_PARTY_SIZE;
  const normalizedPhone = normalizePhone(phone);
  const validPhone = /^[+\d\s().-]+$/.test(phone) && isValidE164Phone(normalizedPhone);
  const validEmail = !email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const valid =
    validSize &&
    !!slot &&
    validPhone &&
    name.trim().length > 0 &&
    name.trim().length <= 200 &&
    validEmail;

  useEffect(() => {
    if (!validSize) {
      setSlots([]);
      setSlotsLoading(false);
      return;
    }
    let current = true;
    setSlotsLoading(true);
    setSlotsError('');
    setSlots([]);
    get<{ slots: { time: string; available: boolean; past: boolean }[] }>(
      `reservations/staff-availability?date=${date}&partySize=${size}`,
    )
      .then((result) => {
        if (current) setSlots(result.slots);
      })
      .catch((err) => {
        if (current) setSlotsError(getErrorMessage(err, 'Impossible de charger les créneaux.'));
      })
      .finally(() => {
        if (current) setSlotsLoading(false);
      });
    return () => {
      current = false;
    };
  }, [get, date, size, validSize, reloadSlots]);

  useEffect(() => {
    const term = search.trim();
    if (staff || term.length < 2) {
      setCustomers([]);
      setSearchError(false);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      get<{ data: CustomerSuggestion[] }>(
        `customers/suggestions?search=${encodeURIComponent(term)}&limit=5`,
      )
        .then((result) => {
          if (current) {
            setCustomers(result.data ?? []);
            setSearchError(false);
          }
        })
        .catch(() => {
          if (current) {
            setCustomers([]);
            setSearchError(true);
          }
        });
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [get, search, staff]);

  async function submit(selected = slot, forceNewKey = false) {
    if (
      inFlight.current ||
      !validSize ||
      !selected ||
      !validPhone ||
      !name.trim() ||
      name.trim().length > 200 ||
      !validEmail
    )
      return;
    const resolved = slotInstant(date, selected.time, timeZone);
    if (typeof resolved === 'string') {
      setError(resolved);
      return;
    }
    const fields = {
      startsAt: resolved.toISOString(),
      partySize: size,
      customerName: name.trim(),
      customerPhone: normalizedPhone,
      ...(email.trim() ? { customerEmail: email.trim() } : {}),
      ...(notes.trim() ? { specialRequests: notes.trim() } : {}),
      ...(selected.available ? {} : { overbook: true }),
    };
    const fingerprint = JSON.stringify(fields);
    if (forceNewKey || !key.current || (lastPayload.current && lastPayload.current !== fingerprint))
      key.current = crypto.randomUUID();
    lastPayload.current = fingerprint;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const result = await post<{ reservationId: string }>('reservations/staff', {
        ...fields,
        idempotencyKey: key.current,
      });
      toast.success('Réservation créée.');
      await onSaved(result.reservationId, date);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) key.current = crypto.randomUUID();
      setError(getErrorMessage(err, 'Impossible de créer la réservation.'));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }
  const visibleSlots = slots.filter((item) => !item.past);
  const todayKey = zonedDayKey(new Date(), timeZone);
  const tomorrowKey = format(addDays(parseISO(todayKey), 1), 'yyyy-MM-dd');
  const suggestions = (customers.length > 0 || searchError) && (
    <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-md border border-border bg-popover p-2 text-popover-foreground shadow-md">
      {customers.map((customer) => (
        <button
          type="button"
          key={customer.id}
          className="block w-full rounded-md p-2 text-left text-sm transition-all duration-200 hover:bg-accent"
          onClick={() => {
            setName(customer.name ?? '');
            setPhone(formatPhone(customer.phone));
            setEmail(customer.email ?? '');
            setSelectedCustomer(customer);
            setSearch('');
            setSearchField(null);
            setCustomers([]);
          }}
        >
          <span className="block font-medium">
            {customer.name || 'Sans nom'} · {formatPhone(customer.phone)}
          </span>
          {customer.pastBookings != null && (
            <span className="block text-xs text-muted-foreground">
              {customer.pastBookings === 0
                ? 'Première réservation'
                : `${customer.pastBookings} réservation${customer.pastBookings > 1 ? 's' : ''} passée${customer.pastBookings > 1 ? 's' : ''}`}
              {customer.lastVisitAt
                ? ` · dernière le ${format(parseISO(customer.lastVisitAt), 'dd/MM')}`
                : ''}
            </span>
          )}
          <ServiceBadgeList badges={customer.badges} className="mt-1" />
        </button>
      ))}
      {searchError && (
        <p className="p-2 text-sm text-muted-foreground">Recherche client indisponible.</p>
      )}
    </div>
  );
  function changeDate(value: string) {
    setDate(value);
    setSlot(null);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        sidePanel
        style={dashboardDateTheme}
        className="left-auto right-0 top-0 h-dvh max-h-dvh w-full max-w-md translate-x-0 translate-y-0 content-start overflow-y-auto rounded-none sm:rounded-none"
      >
        <DialogTitle>Nouvelle réservation</DialogTitle>
        <DialogDescription>
          Choisissez un créneau et renseignez les coordonnées du client.
        </DialogDescription>
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Couverts</legend>
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: 8 }, (_, i) => i + 1).map((n) => (
                <Button
                  key={n}
                  type="button"
                  size="sm"
                  variant={size === n ? 'default' : 'outline'}
                  aria-pressed={size === n}
                  onClick={() => {
                    setPartySize(String(n));
                    setSlot(null);
                  }}
                >
                  {n}
                </Button>
              ))}
              <Input
                aria-label="Nombre de couverts"
                className="w-20"
                type="number"
                min={1}
                max={TEAM_MAX_PARTY_SIZE}
                step={1}
                value={partySize}
                onChange={(event) => {
                  setPartySize(event.target.value);
                  setSlot(null);
                }}
              />
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Jour</legend>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={date === todayKey ? 'default' : 'outline'}
                onClick={() => changeDate(todayKey)}
              >
                Aujourd’hui
              </Button>
              <Button
                type="button"
                size="sm"
                variant={date === tomorrowKey ? 'default' : 'outline'}
                onClick={() => changeDate(tomorrowKey)}
              >
                Demain
              </Button>
              <ReservationDatePicker
                value={date}
                min="1900-01-01"
                max="2100-12-31"
                theme={dashboardDateTheme}
                onChange={changeDate}
              />
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Heure</legend>
            {!validSize ? (
              <p className="text-sm text-muted-foreground">
                Choisissez de 1 à {TEAM_MAX_PARTY_SIZE} couverts.
              </p>
            ) : slotsLoading ? (
              <p role="status" className="text-sm text-muted-foreground">
                Chargement des créneaux…
              </p>
            ) : slotsError ? (
              <div className="text-sm text-destructive" role="alert">
                {slotsError}{' '}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setReloadSlots((value) => value + 1)}
                >
                  Réessayer
                </Button>
              </div>
            ) : slots.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucun créneau ce jour</p>
            ) : visibleSlots.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucun créneau restant aujourd’hui</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {visibleSlots.map((item) => (
                  <Button
                    key={item.time}
                    type="button"
                    size="sm"
                    variant={slot?.time === item.time ? 'default' : 'outline'}
                    aria-pressed={slot?.time === item.time}
                    aria-label={`${item.time}${item.available ? '' : ' — complet'}`}
                    className={
                      !item.available && slot?.time !== item.time ? 'text-muted-foreground' : ''
                    }
                    onClick={() => (item.available ? setSlot(item) : setConfirmSlot(item))}
                  >
                    {item.time}
                    {!item.available && ' · Complet'}
                  </Button>
                ))}
              </div>
            )}
          </fieldset>
          <div className="relative">
            <label className="block space-y-1 text-sm font-medium">
              Téléphone
              <Input
                type="tel"
                autoComplete="tel"
                value={phone}
                onChange={(event) => {
                  setPhone(event.target.value);
                  setSelectedCustomer(null);
                  setSearchField('phone');
                  setSearch(event.target.value);
                  setCustomers([]);
                  setSearchError(false);
                }}
                required
              />
            </label>
            {searchField === 'phone' && suggestions}
          </div>
          <div className="relative">
            <label className="block space-y-1 text-sm font-medium">
              Nom
              <Input
                value={name}
                maxLength={200}
                onChange={(event) => {
                  setName(event.target.value);
                  setSelectedCustomer(null);
                  setSearchField('name');
                  setSearch(event.target.value);
                  setCustomers([]);
                  setSearchError(false);
                }}
                required
              />
            </label>
            {searchField === 'name' && suggestions}
          </div>
          {selectedCustomer && <ServiceBadgeList badges={selectedCustomer.badges} />}
          <label className="block space-y-1 text-sm font-medium">
            E-mail (facultatif)
            <Input
              type="email"
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <div className="space-y-2">
            <label className="block text-sm font-medium" htmlFor="new-reservation-notes">
              Notes
            </label>
            <div className="flex flex-wrap gap-2">
              {['Anniversaire', 'Allergie', 'Chaise bébé', 'Terrasse'].map((label) => (
                <Button
                  key={label}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setNotes((current) => (current ? `${current}, ${label}`.slice(0, 500) : label))
                  }
                >
                  {label}
                </Button>
              ))}
            </div>
            <textarea
              id="new-reservation-notes"
              className="min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              maxLength={500}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {slot && !slot.available && (
            <p className="text-sm text-foreground">
              Surbooking : la réservation sera créée sans table.
            </p>
          )}
          <Button type="submit" disabled={!valid || saving}>
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </form>
        <ConfirmDialog
          open={confirmSlot !== null}
          title="Ce créneau est complet. Forcer quand même ?"
          description="La réservation sera créée sans table attribuée."
          confirmLabel="Forcer la réservation"
          onCancel={() => setConfirmSlot(null)}
          onConfirm={() => {
            const chosen = confirmSlot;
            setConfirmSlot(null);
            if (!chosen) return;
            setSlot(chosen);
            key.current = crypto.randomUUID();
            lastPayload.current = '';
            if (validSize && validPhone && name.trim() && validEmail) void submit(chosen);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ReservationDetails({
  serviceCards,
  reservation,
  onClose,
  onSaved,
  post,
  readOnly,
  timeZone,
}: {
  serviceCards: ReturnType<typeof useServiceCards>;
  timeZone?: string;
  reservation: Reservation;
  onClose: () => void;
  onSaved: () => Promise<void>;
  post: ReturnType<typeof useApi>['post'];
  /** Rôle en lecture seule, ou droits pas encore connus : aucune commande d'écriture. */
  readOnly: boolean;
}) {
  // Jour et heure au restaurant ; vides sans fuseau, et le créneau ne se modifie alors pas.
  const original = new Date(reservationTime(reservation));
  const originalDay = timeZone ? zonedDayKey(original, timeZone) : '';
  const originalTime = timeZone ? zonedClock(original, timeZone) : '';
  const originalShown = originalDay ? format(parseISO(originalDay), 'dd/MM/yyyy') : '';
  const [editing, setEditing] = useState(false);
  if (editing && readOnly) setEditing(false);
  const [date, setDate] = useState(originalDay);
  const [time, setTime] = useState(originalTime);
  const [partySize, setPartySize] = useState(reservation.partySize);
  const [name, setName] = useState(reservation.customerName);
  const [notes, setNotes] = useState(reservation.specialRequests ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Addition rapprochée : lue seulement avec le droit pos.connect, absente sans ticket MATCHED.
  const role = useSiteSelection().activeSite?.role;
  const canSeeAddition = useCapabilities()?.['pos.connect'] === true && role !== 'STAFF';
  const addition = useReservationAddition(reservation.id, canSeeAddition);
  const validPartySize =
    Number.isInteger(partySize) && partySize >= 1 && partySize <= TEAM_MAX_PARTY_SIZE;
  const dateChanged = date !== originalDay || time !== originalTime;
  const changes = [
    ...(dateChanged
      ? [
          `Date et heure : ${originalShown} ${originalTime} → ${date.split('-').reverse().join('/')} ${time}`,
        ]
      : []),
    ...(validPartySize && partySize !== reservation.partySize
      ? [`Couverts : ${reservation.partySize} → ${partySize}`]
      : []),
    ...(name !== reservation.customerName ? [`Nom : ${reservation.customerName} → ${name}`] : []),
    ...(notes !== (reservation.specialRequests ?? '')
      ? [`Notes : ${reservation.specialRequests || '—'} → ${notes || '—'}`]
      : []),
  ];
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!changes.length || saving || !validPartySize) return;
    let startsAt: Date | undefined;
    if (dateChanged && timeZone) {
      const resolved = slotInstant(date, time, timeZone);
      if (typeof resolved === 'string') {
        setError(resolved);
        return;
      }
      startsAt = resolved;
    }
    setSaving(true);
    setError('');
    try {
      await post(`reservations/${reservation.id}/staff-modification`, {
        ...(startsAt ? { startsAt: startsAt.toISOString() } : {}),
        ...(partySize !== reservation.partySize ? { partySize } : {}),
        ...(name !== reservation.customerName ? { customerName: name } : {}),
        ...(notes !== (reservation.specialRequests ?? '')
          ? { specialRequests: notes || null }
          : {}),
      });
      toast.success(
        dateChanged
          ? `Réservation déplacée au ${date.split('-').reverse().slice(0, 2).join('/')} à ${time}`
          : 'Réservation modifiée.',
      );
      await onSaved();
    } catch (err) {
      setError(getErrorMessage(err, 'Impossible de modifier la réservation.'));
    } finally {
      setSaving(false);
    }
  }
  const pendingDetails = pendingConfirmation(reservation);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        sidePanel
        style={dashboardDateTheme}
        className="left-auto right-0 top-0 h-dvh max-h-dvh w-full max-w-md translate-x-0 translate-y-0 content-start overflow-y-auto rounded-none sm:rounded-none"
      >
        <DialogTitle>
          Détail de la réservation{' '}
          {reservation.overbooked && <Badge variant="outline">Surbooking</Badge>}
        </DialogTitle>
        <DialogDescription>Informations et modification de la réservation.</DialogDescription>
        {!editing ? (
          <div className="space-y-4 text-sm">
            <dl className="grid grid-cols-2 gap-4">
              <div>
                <dt className="text-muted-foreground">Date et heure</dt>
                <dd>
                  {originalDay
                    ? `${format(parseISO(originalDay), 'dd MMMM yyyy', { locale: fr })} · ${originalTime}`
                    : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Couverts</dt>
                <dd>{reservation.partySize}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Nom</dt>
                <dd>{reservation.customerName}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Téléphone</dt>
                <dd>{reservation.customerPhone ? formatPhone(reservation.customerPhone) : '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Canal</dt>
                <dd>{channelLabel(reservation.channel)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Table</dt>
                <dd>{reservation.table?.name || '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Statut</dt>
                <dd>
                  <StatusBadge status={reservationState(reservation)} />
                </dd>
              </div>
              {pendingDetails && (
                <div>
                  <dt className="text-muted-foreground">Confirmation</dt>
                  <dd>
                    <span className="font-medium">{pendingDetails.label}</span> ·{' '}
                    <span className="text-muted-foreground">{pendingDetails.detail}</span>
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-muted-foreground">Revenu estimé</dt>
                <dd>
                  {reservation.estimatedRevenue != null
                    ? new Intl.NumberFormat('fr-FR', {
                        style: 'currency',
                        currency: 'EUR',
                        maximumFractionDigits: 0,
                      }).format(reservation.estimatedRevenue)
                    : '—'}
                </dd>
              </div>
              <ReservationAdditionLine addition={addition} />
              <div className="col-span-2">
                <dt className="text-muted-foreground">Notes</dt>
                <dd className="whitespace-pre-wrap">{reservation.specialRequests || '—'}</dd>
              </div>
            </dl>
            <ServiceCardBadges reservationId={reservation.id} state={serviceCards} />
            {role !== 'STAFF' && role !== 'READ_ONLY' && (
              <ReservationCardGuarantee
                reservation={{
                  id: reservation.id,
                  reservedAt: reservation.reservedAt,
                  state: reservationState(reservation),
                }}
              />
            )}
            {role !== 'READ_ONLY' &&
              (reservationState(reservation) === 'PENDING' ||
                reservationState(reservation) === 'CONFIRMED') && (
                <Button onClick={() => setEditing(true)}>Modifier</Button>
              )}
          </div>
        ) : (
          <form className="space-y-4" onSubmit={save}>
            <div className="space-y-1">
              <span className="text-sm font-medium">Date</span>
              <div>
                <ReservationDatePicker
                  value={date}
                  min="1900-01-01"
                  max="2100-12-31"
                  theme={dashboardDateTheme}
                  onChange={setDate}
                />
              </div>
            </div>
            <label className="block space-y-1 text-sm font-medium">
              Heure
              <Input
                type="time"
                step={time === originalTime ? 'any' : 900}
                required
                disabled={!timeZone}
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            </label>
            <label className="block space-y-1 text-sm font-medium">
              Couverts
              <Input
                type="number"
                min={1}
                max={TEAM_MAX_PARTY_SIZE}
                required
                value={Number.isNaN(partySize) ? '' : partySize}
                onChange={(e) => setPartySize(e.target.valueAsNumber)}
              />
            </label>
            <label className="block space-y-1 text-sm font-medium">
              Nom
              <Input
                required
                maxLength={200}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="block space-y-1 text-sm font-medium">
              Notes
              <textarea
                className="flex min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
            <div className="rounded-lg bg-muted p-3 text-sm">
              <p className="font-medium">Résumé des changements</p>
              {changes.length ? (
                <ul className="mt-2 space-y-1">
                  {changes.map((change) => (
                    <li key={change}>{change}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-muted-foreground">Aucun changement.</p>
              )}
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={saving || !changes.length || !validPartySize}>
                {saving ? 'Enregistrement…' : 'Enregistrer'}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => {
                  setEditing(false);
                  setError('');
                }}
              >
                Retour
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ServiceSummary({ label, reservations }: { label: string; reservations: Reservation[] }) {
  const counted = reservations.filter(
    (reservation) => !['CANCELLED', 'NO_SHOW'].includes(reservationState(reservation)),
  );
  const covers = counted.reduce((sum, reservation) => sum + reservation.partySize, 0);
  return (
    <>
      <span className="text-sm font-semibold text-foreground">{label}</span> · {counted.length}{' '}
      réservation{counted.length === 1 ? '' : 's'} · {covers} couverts
    </>
  );
}

function StatusBadge({ status }: { status: string }) {
  switch (status) {
    case 'CONFIRMED':
      return <StatusPill level="progress">Confirmée</StatusPill>;
    case 'CANCELLED':
      return <StatusPill level="error">Annulée</StatusPill>;
    case 'SEATED':
      return <StatusPill level="progress">Installée</StatusPill>;
    case 'NO_SHOW':
      return <StatusPill level="error">Absent</StatusPill>;
    case 'HONORED':
      return <StatusPill level="done">Terminée</StatusPill>;
    case 'FAILED':
      return <StatusPill level="error">Échouée</StatusPill>;
    case 'EXPIRED':
      return <StatusPill level="neutral">Expirée</StatusPill>;
    case 'PENDING':
      return <StatusPill level="action">En attente</StatusPill>;
    default:
      return <StatusPill level="neutral">{status}</StatusPill>;
  }
}

function WaitingListStatusBadge({ status }: { status: WaitingListStatus }) {
  switch (status) {
    case 'PENDING':
      return <StatusPill level="action">En attente</StatusPill>;
    case 'PROMOTED':
      return <StatusPill level="progress">Réservation confirmée</StatusPill>;
    case 'CANCELLED':
      return <StatusPill level="error">Annulée</StatusPill>;
    case 'EXPIRED':
      return <StatusPill level="neutral">Expirée</StatusPill>;
    default:
      return <StatusPill level="neutral">{status}</StatusPill>;
  }
}
