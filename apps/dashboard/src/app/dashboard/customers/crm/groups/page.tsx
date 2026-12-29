'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Unlink,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError, type FeatureLock } from '@/lib/api-error';
import { readEntitlements } from '@/lib/entitlements';
import { cn } from '@/lib/utils';
import { getErrorMessage } from '@/types/api';

type ConsentStatus = 'UNKNOWN' | 'OPTED_IN' | 'OPTED_OUT';

type GroupView = {
  id: string;
  name: string;
  consentStatus: ConsentStatus;
  memberCount: number;
};

type GroupMember = {
  customerId: string;
  restaurantId: string;
  restaurantName?: string;
  customerName: string | null;
  phoneLast4: string;
  visits365d?: number;
};

type GroupDetail = GroupView & {
  summary?: {
    siteCount: number;
    visits365d: number;
    noShows365d: number;
    covers365d: number;
    spend365d: string;
    lastVisitAt: string | null;
  };
  members: GroupMember[];
};

type Suggestion = {
  phoneLast4: string;
  customers: Array<{
    customerId: string;
    restaurantId: string;
    restaurantName: string;
    customerName: string | null;
    groupId: string | null;
  }>;
};

const CONSENT_LABELS: Record<ConsentStatus, string> = {
  OPTED_IN: 'Accord du client',
  UNKNOWN: 'Accord à recueillir',
  OPTED_OUT: 'Refus du client',
};

const ERROR_MESSAGES: Record<string, string> = {
  CUSTOMER_GROUP_ROLE_REQUIRED: 'Cette page est réservée aux responsables.',
  CUSTOMER_GROUP_OWNER_REQUIRED: 'Seul le propriétaire peut modifier l’accord du client.',
  CUSTOMER_GROUP_ACCOUNT_REQUIRED: 'Cette page demande un compte avec plusieurs restaurants.',
  CUSTOMER_GROUP_ACCOUNT_MISMATCH: 'Ce restaurant ne fait pas partie de ce compte.',
  CUSTOMER_GROUP_MEMBER_ALREADY_LINKED: 'Ce client est déjà dans un autre groupe.',
  CUSTOMER_GROUP_NOT_FOUND: 'Ce groupe n’existe plus.',
  CUSTOMER_GROUP_CUSTOMER_NOT_FOUND: 'Ce client n’est pas dans ce restaurant.',
};

function groupErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.code && ERROR_MESSAGES[err.code]) {
    return ERROR_MESSAGES[err.code];
  }
  return getErrorMessage(err, fallback);
}

function customerLabel(name: string | null): string {
  return name?.trim() || 'Client sans nom';
}

const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const day = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

function SummaryTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold">{value}</p>
    </div>
  );
}

export default function CustomerGroupsPage() {
  const { get, post, patch, del, orgId } = useApi();
  const [siteId, setSiteId] = useState<string | null>(null);
  const [groups, setGroups] = useState<GroupView[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [lock, setLock] = useState<FeatureLock | null>(null);
  const [action, setAction] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Création d'un groupe : l'accord du client est coché explicitement, jamais par défaut.
  const [consentFor, setConsentFor] = useState<string | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const detailRef = useRef<HTMLDivElement>(null);
  const detailId = detail?.id;

  // Sous 1280 px, le détail s'affiche sous les listes : on y amène le restaurateur.
  useEffect(() => {
    if (!detailId) return;
    if (typeof window !== 'undefined' && !window.matchMedia?.('(min-width: 1280px)').matches) {
      detailRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [detailId]);

  const load = useCallback(async () => {
    if (!orgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    setLock(null);
    setLoadFailed(false);
    try {
      const [entitlements, groupList, suggestionList] = await Promise.all([
        readEntitlements(orgId, get),
        get<{ data: GroupView[] }>('customer-groups'),
        get<{ data: Suggestion[] }>('customer-groups/suggestions'),
      ]);
      setSiteId(entitlements.restaurantId ?? null);
      setGroups(Array.isArray(groupList.data) ? groupList.data : []);
      setSuggestions(Array.isArray(suggestionList.data) ? suggestionList.data : []);
    } catch (err: unknown) {
      setLock(featureLockFromError(err));
      setLoadFailed(true);
      setError(groupErrorMessage(err, 'Impossible de charger les clients du groupe.'));
    } finally {
      setLoading(false);
    }
  }, [get, orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openGroup(groupId: string) {
    setAction(`open:${groupId}`);
    setError('');
    try {
      const response = await get<{ data: GroupDetail }>(`customer-groups/${groupId}`);
      setDetail(response.data ?? null);
    } catch (err: unknown) {
      setError(groupErrorMessage(err, 'Impossible d’ouvrir ce groupe.'));
    } finally {
      setAction('');
    }
  }

  async function run(key: string, task: () => Promise<string>, fallback: string) {
    setAction(key);
    setError('');
    setNotice('');
    try {
      setNotice(await task());
      await load();
    } catch (err: unknown) {
      setError(groupErrorMessage(err, fallback));
    } finally {
      setAction('');
    }
  }

  function linkCustomer(groupId: string, customerId: string) {
    return post(`customer-groups/${groupId}/members`, { customerId, source: 'PHONE_MATCH' });
  }

  function joinGroup(groupId: string, customerId: string) {
    void run(
      `join:${customerId}`,
      async () => {
        await linkCustomer(groupId, customerId);
        if (detail?.id === groupId) await openGroup(groupId);
        return 'Client ajouté au groupe.';
      },
      'Le client n’a pas été ajouté.',
    );
  }

  function createGroupFor(customerId: string, name: string | null) {
    void run(
      `create:${customerId}`,
      async () => {
        const created = await post<{ data: GroupView }>(
          'customer-groups',
          { name: customerLabel(name), consentStatus: 'OPTED_IN' },
          // Clé par clic : protège du double envoi sans rejouer un ancien groupe refusé.
          { headers: { 'Idempotency-Key': `group-${customerId}-${Date.now()}` } },
        );
        await linkCustomer(created.data.id, customerId);
        setConsentFor(null);
        setConsentChecked(false);
        return 'Groupe créé. L’autre restaurant ajoute sa fiche depuis son propre espace.';
      },
      'Le groupe n’a pas été créé.',
    );
  }

  function unlink(groupId: string, customerId: string) {
    void run(
      `unlink:${customerId}`,
      async () => {
        await del(`customer-groups/${groupId}/members/${customerId}`);
        await openGroup(groupId);
        return 'Client retiré du groupe.';
      },
      'Le client n’a pas été retiré.',
    );
  }

  function setConsent(groupId: string, consentStatus: ConsentStatus) {
    if (
      consentStatus === 'OPTED_OUT' &&
      !window.confirm('Le client refuse : toutes ses fiches seront retirées du groupe. Continuer ?')
    ) {
      return;
    }
    void run(
      `consent:${groupId}`,
      async () => {
        await patch(`customer-groups/${groupId}/consent`, { consentStatus });
        await openGroup(groupId);
        return consentStatus === 'OPTED_OUT'
          ? 'Refus enregistré : les fiches ont été retirées du groupe.'
          : 'Accord du client enregistré.';
      },
      'L’accord n’a pas été modifié.',
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
        <div className="space-y-3">
          <Button asChild variant="ghost" size="sm" className="-ml-3">
            <Link href="/dashboard/customers">
              <ArrowLeft size={16} />
              Retour aux clients
            </Link>
          </Button>
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Clients du groupe</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Reconnaissez un même client dans vos différents restaurants, avec son accord. Les notes
            privées de chaque restaurant ne sont jamais partagées.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="transition-all duration-200"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw size={15} />
          Actualiser
        </Button>
      </div>

      {notice ? (
        <Card className="border-success/40">
          <CardContent className="flex items-center gap-3 pt-6 text-sm text-success">
            <CheckCircle2 size={18} />
            {notice}
          </CardContent>
        </Card>
      ) : null}

      {lock ? (
        <FeatureLockCard lock={lock} feature="Clients du groupe" />
      ) : error ? (
        <Card className="border-destructive/40">
          <CardContent className="flex items-start gap-3 pt-6 text-sm text-destructive">
            <AlertCircle className="mt-0.5 shrink-0" size={18} />
            <div className="space-y-2">
              <p role="alert">{error}</p>
              {loadFailed ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="transition-all duration-200"
                  onClick={() => void load()}
                >
                  <RefreshCw size={14} />
                  Réessayer
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((row) => (
            <Skeleton key={row} className="h-32 w-full rounded-2xl" />
          ))}
        </div>
      ) : loadFailed || lock ? null : (
        <div className={cn('grid gap-6', detail && 'xl:grid-cols-[minmax(0,1fr)_440px]')}>
          <div className="space-y-6">
            <section className="space-y-3" aria-labelledby="suggestions-title">
              <h2 id="suggestions-title" className="text-base font-semibold">
                À rapprocher
              </h2>
              {suggestions.length === 0 ? (
                <Card>
                  <CardContent className="flex items-center gap-3 py-8 text-sm text-muted-foreground">
                    <ShieldCheck className="text-success" size={20} />
                    Aucun client de ce restaurant n’est connu ailleurs avec le même numéro.
                  </CardContent>
                </Card>
              ) : (
                suggestions.map((suggestion) => {
                  const local = suggestion.customers.find((c) => c.restaurantId === siteId);
                  const targetGroupId =
                    suggestion.customers.find((c) => c.restaurantId !== siteId && c.groupId)
                      ?.groupId ?? null;
                  return (
                    <Card key={suggestion.phoneLast4 + (local?.customerId ?? '')}>
                      <CardContent className="space-y-4 pt-6">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <Badge variant="outline">Même numéro ••{suggestion.phoneLast4}</Badge>
                        </div>
                        <ul className="space-y-1 text-sm">
                          {suggestion.customers.map((customer) => (
                            <li key={customer.customerId} className="flex justify-between gap-3">
                              <span className="font-medium">
                                {customerLabel(customer.customerName)}
                              </span>
                              <span className="text-muted-foreground">
                                {customer.restaurantName}
                                {customer.groupId ? ' · dans un groupe' : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                        {!local ? null : local.groupId ? (
                          <p className="text-sm text-muted-foreground">
                            Votre fiche est déjà dans un groupe : l’autre restaurant peut l’y
                            rejoindre depuis son espace.
                          </p>
                        ) : targetGroupId ? (
                          <Button
                            type="button"
                            size="sm"
                            className="transition-all duration-200"
                            disabled={Boolean(action)}
                            onClick={() => joinGroup(targetGroupId, local.customerId)}
                          >
                            {action === `join:${local.customerId}` ? (
                              <Loader2 className="animate-spin" size={14} />
                            ) : (
                              <Link2 size={14} />
                            )}
                            Ajouter au groupe existant
                          </Button>
                        ) : consentFor === local.customerId ? (
                          <div className="space-y-3 rounded-xl border border-border p-3">
                            <label className="flex items-start gap-2 text-sm">
                              <input
                                type="checkbox"
                                className="mt-0.5 h-4 w-4 accent-primary"
                                checked={consentChecked}
                                onChange={(event) => setConsentChecked(event.target.checked)}
                              />
                              <span>
                                Le client a accepté d’être reconnu dans tous nos restaurants.
                              </span>
                            </label>
                            <div className="flex gap-2">
                              <Button
                                type="button"
                                size="sm"
                                className="transition-all duration-200"
                                disabled={!consentChecked || Boolean(action)}
                                onClick={() => createGroupFor(local.customerId, local.customerName)}
                              >
                                {action === `create:${local.customerId}` ? (
                                  <Loader2 className="animate-spin" size={14} />
                                ) : null}
                                Créer le groupe
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="transition-all duration-200"
                                onClick={() => setConsentFor(null)}
                              >
                                Annuler
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="transition-all duration-200"
                            disabled={Boolean(action)}
                            onClick={() => {
                              setConsentFor(local.customerId);
                              setConsentChecked(false);
                            }}
                          >
                            <Users size={14} />
                            Créer un groupe pour ce client
                          </Button>
                        )}
                      </CardContent>
                    </Card>
                  );
                })
              )}
            </section>

            <section className="space-y-3" aria-labelledby="groups-title">
              <h2 id="groups-title" className="text-base font-semibold">
                Groupes
              </h2>
              {groups.length === 0 ? (
                <Card>
                  <CardContent className="py-8 text-sm text-muted-foreground">
                    Aucun groupe pour l’instant. Créez-en un depuis un client à rapprocher.
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-2">
                  {groups.map((group) => (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() => void openGroup(group.id)}
                      className={cn(
                        'flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-left transition-all duration-200 hover:bg-muted/50',
                        detail?.id === group.id && 'border-primary',
                      )}
                    >
                      <span className="font-medium">{group.name}</span>
                      <span className="flex items-center gap-2 text-sm text-muted-foreground">
                        {action === `open:${group.id}` ? (
                          <Loader2 className="animate-spin" size={14} />
                        ) : null}
                        {group.memberCount} fiche{group.memberCount > 1 ? 's' : ''}
                        <Badge
                          variant={group.consentStatus === 'OPTED_IN' ? 'secondary' : 'outline'}
                        >
                          {CONSENT_LABELS[group.consentStatus]}
                        </Badge>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>

          {detail ? (
            <Card ref={detailRef} className="h-fit scroll-mt-24">
              <CardHeader>
                <CardTitle>{detail.name}</CardTitle>
                <CardDescription>{CONSENT_LABELS[detail.consentStatus]}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                {detail.summary ? (
                  <div className="space-y-2">
                    <p className="text-sm font-medium">Sur 12 mois, tous restaurants</p>
                    <div className="grid grid-cols-2 gap-2">
                      <SummaryTile label="Restaurants" value={String(detail.summary.siteCount)} />
                      <SummaryTile
                        label="Visites estimées"
                        value={String(detail.summary.visits365d)}
                      />
                      <SummaryTile
                        label="Dépense"
                        value={euros.format(Number(detail.summary.spend365d))}
                      />
                      <SummaryTile
                        label="Absences sans prévenir"
                        value={String(detail.summary.noShows365d)}
                      />
                    </div>
                    {detail.summary.lastVisitAt ? (
                      <p className="text-sm text-muted-foreground">
                        Dernière réservation le {day.format(new Date(detail.summary.lastVisitAt))}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <ul className="space-y-2">
                  {detail.members.map((member) => (
                    <li
                      key={member.customerId}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border p-3 text-sm"
                    >
                      <div>
                        <p className="font-medium">{customerLabel(member.customerName)}</p>
                        <p className="text-muted-foreground">
                          {member.restaurantName ?? 'Autre restaurant'} · ••{member.phoneLast4}
                          {member.visits365d !== undefined
                            ? ` · ${member.visits365d} visite${member.visits365d > 1 ? 's' : ''}`
                            : ''}
                        </p>
                      </div>
                      {member.restaurantId === siteId ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="transition-all duration-200"
                          disabled={Boolean(action)}
                          onClick={() => unlink(detail.id, member.customerId)}
                        >
                          <Unlink size={14} />
                          Retirer
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                  {detail.consentStatus !== 'OPTED_IN' ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="transition-all duration-200"
                      disabled={Boolean(action)}
                      onClick={() => setConsent(detail.id, 'OPTED_IN')}
                    >
                      Le client a donné son accord
                    </Button>
                  ) : null}
                  {detail.consentStatus !== 'OPTED_OUT' ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-destructive transition-all duration-200"
                      disabled={Boolean(action)}
                      onClick={() => setConsent(detail.id, 'OPTED_OUT')}
                    >
                      Le client refuse
                    </Button>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}
