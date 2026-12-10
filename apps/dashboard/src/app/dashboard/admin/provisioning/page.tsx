'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import {
  PhoneForwarded,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  PhoneCall,
  Search,
  Sparkles,
  ShieldCheck,
  Building2,
  RefreshCw,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import { PendingNumbersSection } from './PendingNumbersSection';
import { ForwardingQueue } from './ForwardingQueue';
import { NumberPoolSection, type NumberPool } from './NumberPoolSection';

interface TelnyxNumberItem {
  id: string;
  phoneNumber: string;
  status: string;
  assignedToRestaurantId?: string | null;
  assignedToRestaurantName?: string | null;
}

type NumbersSource = 'telnyx' | 'dev-fallback' | 'unavailable';

type VoiceAppLinkState =
  | 'linked'
  | 'failed'
  | 'skipped_no_connection_id'
  | 'skipped_manual_number'
  | 'skipped_no_telnyx';

/** Ce que l'opérateur doit faire quand le numéro n'est pas relié à l'application voix. */
const VOICE_APP_LINK_WARNING: Record<Exclude<VoiceAppLinkState, 'linked'>, string> = {
  failed:
    'Telnyx a refusé de relier ce numéro à l’application voix. Reliez-le dans le portail Telnyx.',
  skipped_no_connection_id:
    'TELNYX_CONNECTION_ID n’est pas défini sur l’API : le numéro n’est pas relié à l’application voix. Reliez-le dans le portail Telnyx.',
  skipped_manual_number:
    'Numéro saisi à la main : il n’a pas été relié à l’application voix. Reliez-le dans le portail Telnyx.',
  skipped_no_telnyx:
    'Telnyx n’est pas configuré sur cette API : aucun lien avec l’application voix.',
};

/** Libellés opérateur : « en attente » uniquement, aucun numéro ni délai promis. */
const PROVISIONING_STATUS_LABELS: Record<string, string> = {
  PENDING: 'En attente de numéro',
  LINE_PENDING: 'Ligne en attente',
  PHONE_ASSIGNED: 'Numéro attribué',
  WEBHOOK_READY: 'Webhook prêt',
  FORWARDING_CONFIGURED: 'Renvoi configuré',
  TEST_CALL_VALIDATED: 'Appel test validé',
  ACTIVE: 'Pilote actif',
};

/** Sous-libellé : la raison exacte renvoyée par l'API, sans promesse de délai. */
const LINE_PENDING_REASON_LABELS: Record<string, string> = {
  POOL_EMPTY: 'Aucun numéro libre',
  LINE_NOT_READY: 'Numéro à vérifier dans Telnyx',
  LINE_CHECK_UNAVAILABLE: 'Vérification Telnyx indisponible, nouvelle tentative automatique',
};

function linePendingReasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return LINE_PENDING_REASON_LABELS[reason] ?? null;
}

interface ProvisioningStatusView {
  restaurantId: string;
  restaurantName: string;
  city: string | null;
  phoneNumber: string;
  hasAssignedPhone: boolean;
  provisioningStatus: string;
  /** Pourquoi la ligne manque : lu dans les tâches d'onboarding, jamais deviné côté dashboard. */
  lineStatus?: {
    state: 'assigned' | 'pending';
    reason: 'POOL_EMPTY' | 'LINE_NOT_READY' | 'LINE_CHECK_UNAVAILABLE' | string | null;
  } | null;
  telnyxPhoneNumberId: string | null;
  forwardingConfiguredAt: string | null;
  /** Statut à trois états dérivé côté API : une déclaration n'est jamais « vérifiée ». */
  forwardingStatus: 'non_demande' | 'declare' | 'verifie';
  forwardingVerifiedAt: string | null;
  testCallValidatedAt: string | null;
  firstCallAt: string | null;
  floorCompletedAt: string | null;
  testCallControlId: string | null;
  forwardingCode: string | null;
  steps: {
    assignment: {
      completed: boolean;
      phoneNumber: string;
      /** `null` : numéro attribué avant l'enregistrement du lien (état inconnu). */
      voiceAppLink: VoiceAppLinkState | null;
    };
    webhook: {
      completed: boolean;
      webhookUrl: string;
    };
    forwarding: {
      completed: boolean;
      configuredAt: string | null;
      ussdCode: string | null;
    };
    testCall: {
      completed: boolean;
      validatedAt: string | null;
    };
  };
}

interface ExpiredCallAlertView {
  restaurantId: string;
  restaurantName: string;
  expiredAt: string;
  transfersDuringGrace: number;
}

export default function AdminProvisioningPage() {
  const { get, post } = useApi();

  const [loadingList, setLoadingList] = useState(true);
  const [restaurants, setRestaurants] = useState<ProvisioningStatusView[]>([]);
  const [expiredCallAlerts, setExpiredCallAlerts] = useState<ExpiredCallAlertView[]>([]);
  // Inventaire du pool : chargé à part, son échec ne casse jamais la liste des restaurants.
  const [pool, setPool] = useState<NumberPool | null>(null);
  const [loadingPool, setLoadingPool] = useState(true);
  const [poolError, setPoolError] = useState<string | null>(null);
  const [availableNumbers, setAvailableNumbers] = useState<TelnyxNumberItem[]>([]);
  const [numbersSource, setNumbersSource] = useState<NumbersSource>('telnyx');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Form states per step
  const [customPhoneInput, setCustomPhoneInput] = useState('');
  const [selectedTelnyxId, setSelectedTelnyxId] = useState('');
  const [testCallPhone, setTestCallPhone] = useState('');

  // Step action loading states & feedback
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);

  // Les boutons sont en bas du cockpit, le message en haut de page : on l'amène sous les yeux.
  useEffect(() => {
    if (actionError || actionSuccess) {
      feedbackRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }
  }, [actionError, actionSuccess]);

  const fetchRestaurants = useCallback(async () => {
    setLoadingList(true);
    setActionError(null);
    setListError(null);
    try {
      const [resList, resNumbers, resExpiredCalls] = await Promise.all([
        get<{ ok: boolean; restaurants: ProvisioningStatusView[] }>(
          'admin/provisioning/restaurants',
        ),
        get<{ ok: boolean; numbers: TelnyxNumberItem[]; source?: NumbersSource }>(
          'admin/provisioning/available-numbers',
        ),
        // Panneau indicatif : son échec ne doit pas empêcher le provisioning.
        get<{ ok: boolean; restaurants: ExpiredCallAlertView[] }>(
          'admin/provisioning/expired-calls',
        ).catch(() => null),
      ]);
      setRestaurants(resList.restaurants ?? []);
      setAvailableNumbers(resNumbers.numbers ?? []);
      setExpiredCallAlerts(resExpiredCalls?.restaurants ?? []);
      setNumbersSource(resNumbers.source ?? 'telnyx');

      // Premier restaurant par défaut, sans écraser un choix déjà fait.
      if (resList.restaurants && resList.restaurants.length > 0) {
        setSelectedId((current) => current ?? resList.restaurants[0].restaurantId);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur lors de la récupération des données';
      setActionError(msg);
      setListError(msg);
    } finally {
      setLoadingList(false);
    }
  }, [get]);

  useEffect(() => {
    fetchRestaurants();
  }, [fetchRestaurants]);

  const fetchPool = useCallback(async () => {
    setLoadingPool(true);
    setPoolError(null);
    try {
      const res = await get<{
        ok: boolean;
        counts: NumberPool['counts'];
        numbers: NumberPool['numbers'];
      }>('admin/provisioning/number-pool');
      setPool({ counts: res.counts, numbers: res.numbers ?? [] });
    } catch (err: unknown) {
      const detail = err instanceof Error && err.message ? ` ${err.message}` : '';
      setPoolError(`Impossible de charger le pool de numéros.${detail}`);
    } finally {
      setLoadingPool(false);
    }
  }, [get]);

  useEffect(() => {
    fetchPool();
  }, [fetchPool]);

  const refreshAll = useCallback(() => {
    void fetchRestaurants();
    void fetchPool();
  }, [fetchRestaurants, fetchPool]);

  const selectedStatus = restaurants.find((r) => r.restaurantId === selectedId);
  const forwardingStatus = selectedStatus?.forwardingStatus ?? 'non_demande';
  const completionRequirements = selectedStatus
    ? [
        {
          key: 'phone',
          label: 'numéro attribué',
          ready: selectedStatus.steps.assignment.completed,
        },
        { key: 'webhook', label: 'webhook vérifié', ready: selectedStatus.steps.webhook.completed },
        {
          key: 'forwarding',
          // `steps.forwarding.completed` ne veut dire que « déclaré » (forwardingConfiguredAt),
          // jamais « vérifié » : le critère se lit donc « déclaré » et ne promet pas de confirmation.
          label: 'renvoi d’appel déclaré',
          // Une déclaration suffit à `completeProvisioning` côté API : le critère ne bloque pas,
          // l'absence de vérification est dite par la note sous le bouton.
          ready: selectedStatus.steps.forwarding.completed,
        },
        {
          key: 'test-call',
          label: 'appel test confirmé',
          ready: selectedStatus.steps.testCall.completed,
        },
      ]
    : [];
  const missingCompletionRequirements = completionRequirements
    .filter((requirement) => !requirement.ready)
    .map((requirement) => requirement.label);
  const canComplete =
    completionRequirements.length > 0 && missingCompletionRequirements.length === 0;

  const handleSelectRestaurant = (id: string) => {
    setSelectedId(id);
    setActionSuccess(null);
    setActionError(null);
    setCustomPhoneInput('');
    setSelectedTelnyxId('');
    setTestCallPhone('');
  };

  // Depuis « En attente de numéro » : le restaurant s'ouvre dans le panneau d'attribution.
  const handleSelectPending = (id: string) => {
    handleSelectRestaurant(id);
    document.getElementById('provisioning-cockpit')?.scrollIntoView?.({ behavior: 'smooth' });
  };

  // Action 1 : Assign Phone
  const handleAssignPhone = async () => {
    if (!selectedId) return;
    const selectedNumber = availableNumbers.find((n) => n.id === selectedTelnyxId);
    const phoneToAssign = customPhoneInput.trim() || selectedNumber?.phoneNumber;
    if (!phoneToAssign) {
      setActionError(
        'Sélectionnez un numéro Telnyx ou saisissez un numéro E.164 (ex: +33451221528).',
      );
      return;
    }

    setActionLoading('assign');
    setActionSuccess(null);
    setActionError(null);

    try {
      const res = await post<{ ok: boolean; message: string; status: ProvisioningStatusView }>(
        `admin/provisioning/${selectedId}/assign-phone`,
        {
          phoneNumber: phoneToAssign,
          // L'identifiant Telnyx n'est envoyé que s'il correspond au numéro saisi : sinon l'API relierait
          // à l'application voix un autre numéro que celui affiché.
          telnyxPhoneNumberId:
            selectedNumber && selectedNumber.phoneNumber === phoneToAssign
              ? selectedNumber.id
              : undefined,
        },
      );
      setActionSuccess(res.message);
      // Refresh status locally
      setRestaurants((prev) =>
        prev.map((item) => (item.restaurantId === selectedId ? res.status : item)),
      );
      setCustomPhoneInput('');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Erreur lors de l'attribution";
      setActionError(msg);
    } finally {
      setActionLoading(null);
    }
  };

  // Action 2 : Verify Webhook
  const handleVerifyWebhook = async () => {
    if (!selectedId) return;
    setActionLoading('webhook');
    setActionSuccess(null);
    setActionError(null);

    try {
      const res = await post<{ ok: boolean; message: string; status: ProvisioningStatusView }>(
        `admin/provisioning/${selectedId}/verify-webhook`,
      );
      setActionSuccess(res.message);
      setRestaurants((prev) =>
        prev.map((item) => (item.restaurantId === selectedId ? res.status : item)),
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur lors de la vérification webhook';
      setActionError(msg);
    } finally {
      setActionLoading(null);
    }
  };

  // Action 3 : Mark Forwarding
  const handleMarkForwarding = async () => {
    if (!selectedId) return;
    setActionLoading('forwarding');
    setActionSuccess(null);
    setActionError(null);

    try {
      const res = await post<{ ok: boolean; message: string; status: ProvisioningStatusView }>(
        `admin/provisioning/${selectedId}/mark-forwarding`,
      );
      setActionSuccess(res.message);
      setRestaurants((prev) =>
        prev.map((item) => (item.restaurantId === selectedId ? res.status : item)),
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur lors de la mise à jour';
      setActionError(msg);
    } finally {
      setActionLoading(null);
    }
  };

  // Action 4 : Test Call
  const handleTestCall = async () => {
    if (!selectedId) return;
    setActionLoading('testcall');
    setActionSuccess(null);
    setActionError(null);

    try {
      const res = await post<{
        ok: boolean;
        callControlId: string;
        message: string;
        status: ProvisioningStatusView;
      }>(`admin/provisioning/${selectedId}/test-call`, {
        targetPhoneNumber: testCallPhone.trim() || undefined,
      });

      setActionSuccess(`${res.message} (Call ID: ${res.callControlId})`);
      setRestaurants((prev) =>
        prev.map((item) => (item.restaurantId === selectedId ? res.status : item)),
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Échec du déclenchement de l'appel test";
      setActionError(msg);
    } finally {
      setActionLoading(null);
    }
  };

  const handleValidateTestCall = async () => {
    if (!selectedId || !selectedStatus?.testCallControlId) return;
    setActionLoading('validate-testcall');
    setActionSuccess(null);
    setActionError(null);

    try {
      const res = await post<{ ok: boolean; message: string; status: ProvisioningStatusView }>(
        `admin/provisioning/${selectedId}/validate-test-call`,
        { callControlId: selectedStatus.testCallControlId },
      );
      setActionSuccess(res.message);
      setRestaurants((prev) =>
        prev.map((item) => (item.restaurantId === selectedId ? res.status : item)),
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Impossible de confirmer l'appel test";
      setActionError(msg);
    } finally {
      setActionLoading(null);
    }
  };

  // Final Action : Complete
  const handleCompletePilot = async () => {
    if (!selectedId) return;
    setActionLoading('complete');
    setActionSuccess(null);
    setActionError(null);

    try {
      const res = await post<{ ok: boolean; message: string; status: ProvisioningStatusView }>(
        `admin/provisioning/${selectedId}/complete`,
      );
      setActionSuccess(res.message);
      setRestaurants((prev) =>
        prev.map((item) => (item.restaurantId === selectedId ? res.status : item)),
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur lors de la finalisation du pilote';
      setActionError(msg);
    } finally {
      setActionLoading(null);
    }
  };

  const filteredRestaurants = restaurants.filter(
    (r) =>
      r.restaurantName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.phoneNumber.includes(searchTerm),
  );

  // Noms déjà chargés : le pool affiche le restaurant d'un numéro attribué sans appel réseau en plus.
  const restaurantNames: Record<string, string> = {};
  for (const restaurant of restaurants) {
    restaurantNames[restaurant.restaurantId] = restaurant.restaurantName;
  }

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between border-b border-border pb-6">
        <div>
          <div className="flex items-center gap-2 text-primary font-semibold text-sm tracking-wide uppercase">
            <Zap className="h-4 w-4" /> Administration Suppernote
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground mt-1">
            Préparer un pilote restaurant
          </h1>
          <p className="text-muted-foreground text-sm mt-1 max-w-2xl">
            Attribution Telnyx, vérification du webhook, consignes de renvoi d&apos;appel et
            validation d&apos;appel test. Aucune modification manuelle de base de données requise.
          </p>
        </div>

        <Button
          variant="outline"
          onClick={refreshAll}
          disabled={loadingList}
          className="gap-2 transition-all duration-200"
        >
          <RefreshCw className={cn('h-4 w-4', loadingList && 'animate-spin')} />
          Actualiser
        </Button>
      </div>

      <div ref={feedbackRef} className="space-y-3 empty:hidden">
        {actionError && (
          <div
            role="alert"
            className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive flex items-start gap-3 transition-all duration-200"
          >
            <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Erreur de provisioning</p>
              <p className="mt-0.5 leading-relaxed">{actionError}</p>
            </div>
          </div>
        )}

        {actionSuccess && (
          <div className="rounded-xl border border-success/30 bg-success/10 p-4 text-sm text-success flex items-start gap-3 transition-all duration-200">
            <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Opération réussie</p>
              <p className="mt-0.5 leading-relaxed">{actionSuccess}</p>
            </div>
          </div>
        )}
      </div>

      <NumberPoolSection
        pool={pool}
        loading={loadingPool}
        error={poolError}
        restaurantNames={restaurantNames}
        onRetry={fetchPool}
      />

      <section
        aria-labelledby="expired-call-alerts-title"
        className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-5 space-y-4"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
          <div>
            <h2 id="expired-call-alerts-title" className="font-semibold text-foreground">
              Restaurants expirés — suivi des appels
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Ces restaurants ont dépassé la grâce téléphonique de sept jours et ne peuvent plus
              recevoir de transfert automatique.
            </p>
          </div>
        </div>
        {expiredCallAlerts.length === 0 ? (
          <p className="rounded-lg bg-background/70 p-3 text-sm text-muted-foreground">
            Aucun restaurant expiré à relancer.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-background/70">
            {expiredCallAlerts.map((alert) => (
              <li
                key={alert.restaurantId}
                className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="font-medium text-foreground">{alert.restaurantName}</span>
                <span className="text-muted-foreground">
                  Expiré le{' '}
                  {new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(
                    new Date(alert.expiredAt),
                  )}
                  {' · '}
                  {alert.transfersDuringGrace} transfert
                  {alert.transfersDuringGrace === 1 ? '' : 's'}
                  {' pendant la grâce'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <PendingNumbersSection
        restaurants={restaurants}
        loading={loadingList}
        error={listError}
        onSelect={handleSelectPending}
        onRetry={fetchRestaurants}
      />

      {!loadingList && !listError && (
        <ForwardingQueue restaurants={restaurants} onSelect={handleSelectPending} />
      )}

      <div className="grid gap-8 xl:grid-cols-[320px_1fr]">
        {/* Colonne gauche : liste des restaurants */}
        <div className="space-y-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Rechercher un restaurant..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 bg-background"
            />
          </div>

          <div className="rounded-xl border border-border bg-card overflow-hidden divide-y divide-border shadow-sm">
            {loadingList ? (
              <div className="p-8 text-center text-muted-foreground space-y-2">
                <Loader2 className="h-6 w-6 animate-spin mx-auto text-primary" />
                <p className="text-xs">Chargement des comptes...</p>
              </div>
            ) : filteredRestaurants.length === 0 ? (
              <div className="p-6 text-center text-muted-foreground text-sm">
                Aucun restaurant trouvé.
              </div>
            ) : (
              filteredRestaurants.map((resto) => {
                const isSelected = resto.restaurantId === selectedId;
                const isPlaceholder = resto.phoneNumber.startsWith('+000');
                const isReady = resto.provisioningStatus === 'ACTIVE';
                // « Ligne en attente » : l'opérateur voit la raison exacte, aucun numéro promis.
                const isPendingLine = resto.provisioningStatus === 'LINE_PENDING';
                const pendingReason = isPendingLine
                  ? linePendingReasonLabel(resto.lineStatus?.reason)
                  : null;
                const statusLabel = isPendingLine
                  ? PROVISIONING_STATUS_LABELS.LINE_PENDING
                  : isReady
                    ? 'Pilote Actif'
                    : isPlaceholder
                      ? 'À attribuer'
                      : 'En cours';

                return (
                  <button
                    key={resto.restaurantId}
                    onClick={() => handleSelectRestaurant(resto.restaurantId)}
                    className={cn(
                      'w-full text-left p-4 transition-all duration-200 flex flex-col gap-1.5 hover:bg-accent/50 focus-visible:outline-none',
                      isSelected && 'bg-primary/10 border-l-4 border-l-primary font-medium',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground truncate text-sm">
                        {resto.restaurantName}
                      </span>
                      <span
                        className={cn(
                          'text-[10px] uppercase tracking-wider font-semibold px-2 py-0.5 rounded-full border',
                          isReady
                            ? 'bg-success/15 border-success/30 text-success'
                            : isPendingLine || isPlaceholder
                              ? 'bg-warning/15 border-warning/30 text-warning'
                              : 'bg-primary/15 border-primary/30 text-primary',
                        )}
                      >
                        {statusLabel}
                      </span>
                    </div>

                    <p className="text-xs font-mono text-muted-foreground">
                      {isPlaceholder ? 'Numéro fictif +000...' : resto.phoneNumber}
                    </p>

                    {pendingReason && (
                      <p className="text-xs text-muted-foreground">{pendingReason}</p>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Colonne droite : Cockpit de provisioning */}
        {selectedStatus ? (
          <div id="provisioning-cockpit" className="scroll-mt-6 space-y-6">
            {/* Header du restaurant sélectionné */}
            <div className="rounded-xl border border-border bg-card p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Building2 className="h-5 w-5 text-primary" />
                  <h2 className="text-xl font-bold text-foreground">
                    {selectedStatus.restaurantName}
                  </h2>
                </div>
                <p className="text-xs font-mono text-muted-foreground">
                  ID: {selectedStatus.restaurantId} &bull; Statut :{' '}
                  <span className="font-semibold text-foreground uppercase">
                    {PROVISIONING_STATUS_LABELS[selectedStatus.provisioningStatus] ??
                      selectedStatus.provisioningStatus}
                  </span>
                </p>
                {selectedStatus.provisioningStatus === 'LINE_PENDING' &&
                  linePendingReasonLabel(selectedStatus.lineStatus?.reason) && (
                    <p className="text-xs text-muted-foreground">
                      {linePendingReasonLabel(selectedStatus.lineStatus?.reason)}
                    </p>
                  )}
              </div>

              <div className="flex items-center gap-3">
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">Numéro Suppernote attribué</p>
                  <p className="text-base font-semibold font-mono text-foreground">
                    {selectedStatus.hasAssignedPhone
                      ? selectedStatus.phoneNumber
                      : 'À attribuer (+000...)'}
                  </p>
                </div>

                <Button
                  onClick={handleCompletePilot}
                  disabled={actionLoading === 'complete' || !canComplete}
                  aria-describedby="provisioning-completion-requirements"
                  className="bg-success text-success-foreground hover:bg-success/90 gap-2 transition-all duration-200"
                >
                  {actionLoading === 'complete' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  Finaliser le pilote
                </Button>
              </div>
              {(!canComplete || forwardingStatus === 'declare') && (
                <div className="space-y-1 md:ml-auto md:max-w-sm md:text-right">
                  {!canComplete && (
                    <p
                      id="provisioning-completion-requirements"
                      className="text-xs text-muted-foreground"
                    >
                      Finalisation disponible après : {missingCompletionRequirements.join(', ')}.
                    </p>
                  )}
                  {forwardingStatus === 'declare' && (
                    <p className="text-xs text-muted-foreground">
                      Renvoi d’appel déclaré (à vérifier) : aucun appel ne l’a encore constaté.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Grille des 4 étapes */}
            <div className="grid gap-6 2xl:grid-cols-2">
              {/* ÉTAPE 1 : Attribution Telnyx */}
              <div className="rounded-xl border border-border bg-card p-6 space-y-4 shadow-sm flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-semibold text-foreground">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">
                        1
                      </span>
                      Attribution numéro Telnyx
                    </div>
                    {selectedStatus.steps.assignment.completed ? (
                      <span className="text-xs font-semibold text-success flex items-center gap-1 bg-success/10 px-2 py-0.5 rounded-md">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Attribué
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-warning bg-warning/10 px-2 py-0.5 rounded-md">
                        En attente
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Associe un numéro E.164 réel du compte Telnyx au restaurant.
                  </p>

                  {selectedStatus.steps.assignment.completed &&
                    selectedStatus.steps.assignment.voiceAppLink !== 'linked' && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs text-foreground"
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                        <span>
                          {selectedStatus.steps.assignment.voiceAppLink
                            ? VOICE_APP_LINK_WARNING[selectedStatus.steps.assignment.voiceAppLink]
                            : 'Le lien entre ce numéro et l’application voix n’a jamais été vérifié : sans lui, le restaurant ne reçoit aucun appel. Vérifiez-le dans le portail Telnyx.'}
                        </span>
                      </div>
                    )}

                  {numbersSource === 'unavailable' && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs text-foreground"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                      <span>
                        L’inventaire Telnyx est indisponible (clé absente ou erreur Telnyx).
                        Saisissez le numéro à la main, puis reliez-le à l’application voix dans le
                        portail.
                      </span>
                    </div>
                  )}
                  {numbersSource === 'telnyx' && availableNumbers.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      Le compte Telnyx ne contient aucun numéro. Commandez-en un dans le portail
                      Telnyx.
                    </p>
                  )}

                  <div className="space-y-3 pt-2">
                    {availableNumbers.length > 0 && (
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-foreground">
                          Inventaire Telnyx disponible
                        </label>
                        <select
                          value={selectedTelnyxId}
                          onChange={(e) => {
                            setSelectedTelnyxId(e.target.value);
                            const found = availableNumbers.find((n) => n.id === e.target.value);
                            if (found) setCustomPhoneInput(found.phoneNumber);
                          }}
                          className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-xs shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        >
                          <option value="">-- Choisir dans l&apos;inventaire Telnyx --</option>
                          {availableNumbers.map((num) => (
                            <option
                              key={num.id}
                              value={num.id}
                              disabled={Boolean(num.assignedToRestaurantId)}
                            >
                              {num.phoneNumber}{' '}
                              {num.assignedToRestaurantName
                                ? `(Déjà: ${num.assignedToRestaurantName})`
                                : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="space-y-1">
                      <label className="text-xs font-medium text-foreground">
                        Ou saisie directe (E.164)
                      </label>
                      <Input
                        placeholder="+33451221528"
                        value={customPhoneInput}
                        onChange={(e) => {
                          setCustomPhoneInput(e.target.value);
                          // Un numéro tapé à la main remplace le choix de l'inventaire.
                          setSelectedTelnyxId('');
                        }}
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>

                <Button
                  onClick={handleAssignPhone}
                  disabled={actionLoading === 'assign'}
                  className="w-full gap-2 mt-4 transition-all duration-200"
                >
                  {actionLoading === 'assign' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <PhoneForwarded className="h-4 w-4" />
                  )}
                  Attribuer le numéro
                </Button>
              </div>

              {/* ÉTAPE 2 : Verification Webhook */}
              <div className="rounded-xl border border-border bg-card p-6 space-y-4 shadow-sm flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-semibold text-foreground">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">
                        2
                      </span>
                      Vérification du Webhook
                    </div>
                    {selectedStatus.steps.webhook.completed ? (
                      <span className="text-xs font-semibold text-success flex items-center gap-1 bg-success/10 px-2 py-0.5 rounded-md">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Webhook prêt
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-muted-foreground bg-muted px-2 py-0.5 rounded-md">
                        À valider
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    S&apos;assure que la route d&apos;accueil d&apos;appels Suppernote réagit
                    correctement.
                  </p>

                  <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
                    <p className="text-[11px] text-muted-foreground font-medium">
                      URL Webhook configurée :
                    </p>
                    <p className="text-xs font-mono text-foreground break-all">
                      {selectedStatus.steps.webhook.webhookUrl}
                    </p>
                  </div>
                </div>

                <Button
                  variant="outline"
                  onClick={handleVerifyWebhook}
                  disabled={actionLoading === 'webhook' || !selectedStatus.hasAssignedPhone}
                  className="w-full gap-2 mt-4 transition-all duration-200"
                >
                  {actionLoading === 'webhook' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-4 w-4" />
                  )}
                  Tester & valider le webhook
                </Button>
                {!selectedStatus.hasAssignedPhone ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Attribuez d’abord un numéro (étape 1).
                  </p>
                ) : null}
              </div>

              {/* ÉTAPE 3 : Consignes Renvoi d'appel */}
              <div className="rounded-xl border border-border bg-card p-6 space-y-4 shadow-sm flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-semibold text-foreground">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">
                        3
                      </span>
                      Renvoi d&apos;appel (Opérateur)
                    </div>
                    {forwardingStatus === 'verifie' ? (
                      <span className="text-xs font-semibold text-success flex items-center gap-1 bg-success/10 px-2 py-0.5 rounded-md">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Vérifié par appel
                      </span>
                    ) : forwardingStatus === 'declare' ? (
                      <span className="text-xs font-semibold text-foreground border border-foreground/20 bg-foreground/5 px-2 py-0.5 rounded-md">
                        Déclaré (à vérifier)
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-muted-foreground bg-muted px-2 py-0.5 rounded-md">
                        À communiquer
                      </span>
                    )}
                    {forwardingStatus === 'verifie' && selectedStatus.forwardingVerifiedAt ? (
                      <span className="text-[11px] text-muted-foreground">
                        Constaté le{' '}
                        {new Date(selectedStatus.forwardingVerifiedAt).toLocaleDateString('fr-FR')}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Code USSD à composer sur le téléphone du restaurant pour router les appels vers
                    Suppernote :
                  </p>

                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 text-center">
                    <p className="text-xs text-muted-foreground">Code de renvoi inconditionnel :</p>
                    <p className="text-lg font-mono font-bold text-primary mt-1">
                      {selectedStatus.forwardingCode ?? '*21*+33XXXXXXXXX#'}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-2">
                      (Désactivation à tout moment en composant{' '}
                      <span className="font-mono text-foreground">##21#</span>)
                    </p>
                  </div>
                </div>

                <Button
                  variant="outline"
                  onClick={handleMarkForwarding}
                  disabled={actionLoading === 'forwarding' || !selectedStatus.hasAssignedPhone}
                  className="w-full gap-2 mt-4 transition-all duration-200"
                >
                  {actionLoading === 'forwarding' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <PhoneCall className="h-4 w-4" />
                  )}
                  Marquer renvoi comme configuré
                </Button>
                {!selectedStatus.hasAssignedPhone ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Attribuez d’abord un numéro (étape 1).
                  </p>
                ) : null}
              </div>

              {/* ÉTAPE 4 : Validation Appel Test */}
              <div className="rounded-xl border border-border bg-card p-6 space-y-4 shadow-sm flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-semibold text-foreground">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">
                        4
                      </span>
                      Appel test & validation IA
                    </div>
                    {selectedStatus.steps.testCall.completed ? (
                      <span className="text-xs font-semibold text-success flex items-center gap-1 bg-success/10 px-2 py-0.5 rounded-md">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Appel validé
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-muted-foreground bg-muted px-2 py-0.5 rounded-md">
                        À tester
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Déclenche un appel sortant pour faire entendre Léa, l&apos;assistante IA, au
                    gérant.
                  </p>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground">
                      Numéro de téléphone cible (gérant)
                    </label>
                    <Input
                      placeholder="+33612345678"
                      value={testCallPhone}
                      onChange={(e) => setTestCallPhone(e.target.value)}
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                </div>

                {selectedStatus.testCallControlId && !selectedStatus.steps.testCall.completed ? (
                  <div className="space-y-2 mt-4">
                    <p className="text-xs text-muted-foreground">
                      L&apos;appel a été déclenché. Confirmez sa réception après avoir entendu la
                      réponse de l&apos;assistante.
                    </p>
                    <Button
                      onClick={handleValidateTestCall}
                      disabled={actionLoading === 'validate-testcall'}
                      className="w-full gap-2 bg-success text-success-foreground hover:bg-success/90 transition-all duration-200"
                    >
                      {actionLoading === 'validate-testcall' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" />
                      )}
                      Confirmer l&apos;appel reçu
                    </Button>
                    <Button
                      variant="outline"
                      onClick={handleTestCall}
                      disabled={actionLoading === 'testcall'}
                      className="w-full gap-2 transition-all duration-200"
                    >
                      {actionLoading === 'testcall' && <Loader2 className="h-4 w-4 animate-spin" />}
                      Relancer l&apos;appel test
                    </Button>
                  </div>
                ) : (
                  <Button
                    onClick={handleTestCall}
                    disabled={
                      actionLoading === 'testcall' ||
                      !selectedStatus.hasAssignedPhone ||
                      !selectedStatus.steps.webhook.completed ||
                      !selectedStatus.steps.forwarding.completed
                    }
                    className="w-full gap-2 mt-4 bg-primary text-primary-foreground hover:bg-primary/90 transition-all duration-200"
                  >
                    {actionLoading === 'testcall' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    Lancer l&apos;appel test IA
                  </Button>
                )}
                {!selectedStatus.steps.testCall.completed &&
                !selectedStatus.testCallControlId &&
                (!selectedStatus.hasAssignedPhone ||
                  !selectedStatus.steps.webhook.completed ||
                  !selectedStatus.steps.forwarding.completed) ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Disponible une fois le numéro attribué, le webhook validé et le renvoi
                    configuré.
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-card p-12 text-center text-muted-foreground space-y-2">
            <Building2 className="h-8 w-8 mx-auto text-muted-foreground/50" />
            <p className="text-sm font-medium">
              Sélectionnez un restaurant dans la liste de gauche pour préparer son pilote.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
