'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  ChartNoAxesColumn,
  PanelsTopLeft,
  Paintbrush,
  QrCode,
  Copy,
  Eye,
  Globe2,
  Link2,
  Settings2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { useApi } from '@/lib/api';
import { ApiError } from '@/lib/api-error';
import { DataFetchError } from '@/components/DataFetchError';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { OnboardingLockBanner } from '@/features/onboarding/onboarding-guard';
import { cn } from '@/lib/utils';
import { CustomDomainCard, type Props as CustomDomainCardProps } from './custom-domain-card';
import { SubdomainCard } from './subdomain-card';
import { TestBookingButton } from './test-booking-button';
import { ProfileChecklist } from './profile-checklist';
import { ProfileEditor } from './profile-editor';
import { CustomerPreview } from './customer-preview';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { ConnectPerformance } from './connect-performance';

import { SiteEditor } from './site-editor';
import { SiteDistribution } from './site-distribution';

type ConnectSettings = {
  siteUrl?: string | null;
  restaurantId: string;
  slug: string | null;
  name: string;
  connectPublished: boolean;
  connectAgentic: boolean;
  connectPublishedAt: string | null;
  pageUrl: string | null;
  customDomain: string | null;
  customDomainStatus: CustomDomainCardProps['customDomainStatus'];
};

export default function ConnectDashboardPage() {
  const { orgId } = useApi();
  if (!orgId)
    return (
      <Card className="p-8 text-center text-muted-foreground">
        Sélectionnez un restaurant pour configurer Connect.
      </Card>
    );
  return <ConnectWorkspace key={orgId} id={orgId} />;
}

function ConnectWorkspace({ id }: { id: string }) {
  const { get, patch } = useApi();
  const path = `restaurants/${id}/connect`;
  const [tab, setTab] = useState('profile');
  const [started, start] = useState(false);
  useEffect(() => {
    function navigate() {
      if (window.location.hash === '#personnaliser') {
        start(true);
        setTab('editor');
      }
    }
    navigate();
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  const [settings, setSettings] = useState<ConnectSettings>();
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  const onPublish = useCallback(() => refresh((n) => n + 1), []);
  const [operator, setOperator] = useState(false);
  const [panel, setPanel] = useState<'domains' | 'visibility' | null>(null);
  const [field, setField] = useState('');
  const [confirmHide, setConfirmHide] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    get<{ allowed: boolean }>('admin/access')
      .then((result) => {
        if (active) setOperator(result.allowed === true);
      })
      .catch(() => {
        if (active) setOperator(false);
      });
    return () => {
      active = false;
    };
  }, [get]);

  useEffect(() => {
    let active = true;
    get<ConnectSettings>(path)
      .then((data) => {
        if (active) setSettings(data);
      })
      .catch((err) => {
        if (active)
          setError(
            err instanceof ApiError ? err.message : 'Impossible de charger la page publique.',
          );
      });
    return () => {
      active = false;
    };
  }, [get, path, revision]);

  async function toggle(key: 'connectPublished' | 'connectAgentic') {
    if (!settings || saving) return;
    const value = !settings[key];
    setSaving(true);
    try {
      const result = await patch<{ exposureSettings: { connectPublishedAt: string | null } }>(
        path,
        { [key]: value },
      );
      setSettings({
        ...settings,
        [key]: value,
        connectPublishedAt: result.exposureSettings.connectPublishedAt,
      });
      setPanel(null);
      setConfirmHide(false);
      toast.success(
        key === 'connectPublished'
          ? value
            ? 'Votre page est en ligne.'
            : 'Votre page est hors ligne.'
          : value
            ? 'Découverte IA activée.'
            : 'Découverte IA désactivée.',
      );
    } catch (err) {
      toast.error(
        err instanceof ApiError && err.code === 'CONNECT_SLUG_REQUIRED'
          ? 'Choisissez d’abord l’adresse publique de votre restaurant.'
          : err instanceof ApiError
            ? err.message
            : 'Impossible de modifier la diffusion.',
      );
    } finally {
      setSaving(false);
    }
  }

  if (error)
    return (
      <DataFetchError
        message={error}
        onRetry={() => {
          setError('');
          refresh((n) => n + 1);
        }}
      />
    );
  if (!settings)
    return (
      <div className="space-y-5">
        <Skeleton className="h-16" />
        <Skeleton className="h-96" />
      </div>
    );
  const { name, slug, connectPublished: published, connectPublishedAt, connectAgentic } = settings;
  const pageUrl = settings.siteUrl ?? settings.pageUrl;
  const online = published && Boolean(pageUrl);
  const chooseAddress = () => setField('slug');

  return (
    <div className="space-y-5">
      <OnboardingLockBanner task="connect-identity" />
      <header
        className={cn(
          'flex flex-wrap items-center justify-between gap-4',
          tab === 'editor' && 'max-md:sr-only',
        )}
      >
        <div className="min-w-0 basis-full sm:basis-auto">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Page publique</h1>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs font-medium',
                online && 'bg-success/10 text-success',
              )}
            >
              <span className="size-1.5 rounded-full bg-current" />
              {online ? 'En ligne' : 'Hors ligne'}
            </span>
            {pageUrl && tab === 'profile' && (
              <a
                className="ml-auto inline-flex items-center gap-1 py-1 text-xs font-medium transition-all duration-200 hover:text-muted-foreground md:hidden"
                href="#apercu-client"
              >
                <Eye size={14} />
                Aperçu
              </a>
            )}
          </div>
          <div className="mt-1 flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
            <span className="truncate font-medium text-foreground">{name}</span>
            {pageUrl && (
              <>
                <span>·</span>
                <span className="truncate">{pageUrl.replace(/^https?:\/\//, '')}</span>
              </>
            )}
          </div>
        </div>
        {tab !== 'editor' && (tab !== 'distribution' || !online) && (
          <div className="flex flex-wrap items-center gap-2">
            {online && pageUrl ? (
              <>
                <Button
                  variant="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(pageUrl);
                      toast.success('Lien copié.');
                    } catch {
                      toast.error('Impossible de copier le lien. Copiez l’adresse sous le titre.');
                    }
                  }}
                >
                  <Copy />
                  Copier le lien
                </Button>
                <TestBookingButton />
              </>
            ) : !slug ? (
              <Button onClick={chooseAddress}>
                <Link2 />
                Choisir mon adresse web
              </Button>
            ) : (
              <Button disabled={saving} onClick={() => toggle('connectPublished')}>
                <Upload />
                Publier ma page
              </Button>
            )}
            {settings.pageUrl && tab === 'profile' && (
              <Button
                onClick={() => {
                  start(true);
                  setTab('editor');
                }}
              >
                <Paintbrush />
                Modifier mon site
              </Button>
            )}
          </div>
        )}
      </header>

      <Tabs
        value={tab}
        onValueChange={(value) => {
          if (value === 'editor') start(true);
          setTab(value);
        }}
      >
        <TabsList className="max-sm:gap-4" aria-label="Page publique">
          <TabsTrigger value="profile">
            <PanelsTopLeft size={16} className="max-sm:hidden" />
            Mon site
          </TabsTrigger>
          <TabsTrigger value="editor">
            <Paintbrush size={16} className="max-sm:hidden" />
            Personnaliser
          </TabsTrigger>
          <TabsTrigger value="distribution">
            <QrCode size={16} className="max-sm:hidden" />
            Diffuser
          </TabsTrigger>
          <TabsTrigger value="performance">
            <ChartNoAxesColumn size={16} className="max-sm:hidden" />
            Performances
          </TabsTrigger>
        </TabsList>
        <TabsContent forceMount value="editor" className="data-[state=inactive]:hidden">
          {started &&
            (settings.pageUrl ? (
              <SiteEditor
                key={settings.pageUrl}
                path={path}
                url={settings.pageUrl}
                onPublish={onPublish}
              />
            ) : (
              <Card className="p-6">
                <Button onClick={chooseAddress}>Choisir mon adresse web</Button>
              </Card>
            ))}
        </TabsContent>
        <TabsContent value="distribution">
          {online && pageUrl ? (
            <SiteDistribution key={pageUrl} url={pageUrl} domains={() => setPanel('domains')} />
          ) : (
            <Card className="p-6">
              Publiez votre site pour obtenir vos liens directs et QR codes.
            </Card>
          )}
        </TabsContent>
        <TabsContent value="performance">
          <ConnectPerformance online={online} onEdit={() => setTab('profile')} />
        </TabsContent>
        <TabsContent value="profile">
          <div className="grid items-start gap-5 md:grid-cols-2 lg:grid-cols-[minmax(23rem,0.86fr)_minmax(0,1.14fr)]">
            <Card className="flex min-w-0 flex-col overflow-hidden md:min-h-[32rem]">
              <ProfileChecklist
                path={path}
                revision={revision}
                onSelect={(key) => (key === 'slug' && slug ? setPanel('domains') : setField(key))}
              />
              <div className="mt-auto grid grid-cols-2 divide-x divide-border border-t bg-muted/30">
                <Button
                  variant="ghost"
                  className="h-14 rounded-none px-1"
                  onClick={() => setPanel('visibility')}
                >
                  <Settings2 />
                  Visibilité
                </Button>
                <Button
                  variant="ghost"
                  className="h-14 rounded-none px-1"
                  onClick={() => setPanel('domains')}
                >
                  <Globe2 />
                  Adresses web
                </Button>
              </div>
            </Card>
            {pageUrl ? (
              <CustomerPreview
                key={pageUrl}
                url={pageUrl}
                name={name}
                published={published}
                revision={revision}
              />
            ) : (
              <Card className="flex flex-col items-center justify-center gap-4 p-8 text-center md:self-stretch">
                <Globe2 className="size-8 text-muted-foreground" />
                <h2 className="text-lg font-semibold">Aperçu client</h2>
                <p className="max-w-xs text-sm text-muted-foreground">
                  Choisissez une adresse web pour prévisualiser votre fiche avant sa publication.
                </p>
                <Button variant="outline" onClick={chooseAddress}>
                  Choisir mon adresse web
                </Button>
              </Card>
            )}
          </div>
        </TabsContent>
      </Tabs>
      {operator && (
        <Link
          href="/dashboard/connect/pilot"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-all duration-200 hover:text-foreground"
        >
          KPIs pilote P1 <ArrowUpRight size={14} />
        </Link>
      )}

      <Dialog
        open={panel !== null}
        onOpenChange={(open) => {
          if (!open) setPanel(null);
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
          {panel === 'domains' ? (
            <>
              <DialogHeader>
                <DialogTitle>Adresses web</DialogTitle>
                <DialogDescription>
                  Gérez les liens qui mènent à la page de {name}.
                </DialogDescription>
              </DialogHeader>
              {slug ? (
                <SubdomainCard slug={slug} connectPublished={published} />
              ) : (
                <Button
                  onClick={() => {
                    setPanel(null);
                    chooseAddress();
                  }}
                >
                  Choisir mon adresse web
                </Button>
              )}
              <CustomDomainCard
                restaurantId={id}
                customDomain={settings.customDomain}
                customDomainStatus={settings.customDomainStatus}
              />
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Visibilité de la page</DialogTitle>
                <DialogDescription>
                  {online && connectPublishedAt
                    ? `En ligne depuis le ${new Date(connectPublishedAt).toLocaleDateString('fr-FR', { dateStyle: 'long' })}.`
                    : name}
                </DialogDescription>
              </DialogHeader>
              <div className="flex items-center justify-between gap-4 border-b pb-5">
                <div>
                  <p className="font-medium">Page publique</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Les clients peuvent consulter votre fiche et accéder à la réservation.
                  </p>
                </div>
                {slug ? (
                  <Switch
                    aria-label="Activer la page publique"
                    checked={published}
                    disabled={saving}
                    onCheckedChange={() =>
                      published ? setConfirmHide(true) : toggle('connectPublished')
                    }
                  />
                ) : (
                  <Button
                    onClick={() => {
                      setPanel(null);
                      chooseAddress();
                    }}
                  >
                    Choisir un lien
                  </Button>
                )}
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium">Découverte IA</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Permettez aux assistants IA de repérer le lien de réservation sur votre page
                    publique.
                  </p>
                </div>
                <Switch
                  aria-label="Activer la découverte IA"
                  checked={connectAgentic}
                  disabled={saving || !online}
                  onCheckedChange={() => toggle('connectAgentic')}
                />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmHide}
        title="Mettre la page hors ligne ?"
        description="Vos liens vers cette page et les QR codes qui y renvoient ne fonctionneront plus. Vos réservations existantes sont conservées."
        confirmLabel="Mettre hors ligne"
        variant="destructive"
        pending={saving}
        onCancel={() => setConfirmHide(false)}
        onConfirm={() => toggle('connectPublished')}
      />
      {field && (
        <ProfileEditor
          field={field}
          id={id}
          published={published}
          onClose={() => setField('')}
          onSaved={() => {
            setField('');
            refresh((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
