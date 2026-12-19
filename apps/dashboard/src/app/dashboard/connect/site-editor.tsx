'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CloudCheck,
  EyeOff,
  History,
  Monitor,
  Smartphone,
  Undo2,
  Upload,
  Palette,
  Images,
  LayoutList,
  Globe2,
  BookOpen,
  CalendarCheck,
  Utensils,
  Users,
  Ticket,
  Gift,
  MapPin,
  Image as ImageIcon,
  MousePointer2,
} from 'lucide-react';
import { toast } from 'sonner';
import { connectPath, type ConnectDesign, type ConnectWorkspaceData } from '@suppernote/shared';
import { useApi } from '@/lib/api';
import { ApiError } from '@/lib/api-error';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { SiteFields, labels, type Panel } from './site-fields';

const icons = {
  identity: Palette,
  cover: ImageIcon,
  sections: LayoutList,
  url: Globe2,
  maison: BookOpen,
  carte: Utensils,
  reservation: CalendarCheck,
  photos: Images,
  groupes: Users,
  experiences: Ticket,
  cadeau: Gift,
  horaires: MapPin,
};
// PostgreSQL réordonne les propriétés JSONB, les listes conservent leur ordre.
function sameDesign(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, v]) => sameDesign(v, (b as Record<string, unknown>)[key]))
  );
}
type Ready = { initial: ConnectDesign; gifts: boolean; experiences: number };
type Props = { path: string; url: string; onPublish: () => void };
export function SiteEditor({ path, url, onPublish }: Props) {
  const { get, patch } = useApi();
  const [data, setData] = useState<ConnectWorkspaceData>();
  const [draft, setDraft] = useState<ConnectDesign>();
  const [ready, setReady] = useState<Ready>();
  const [loadingError, fail] = useState(false);
  const [failedPreview, previewError] = useState(false);
  const [reload, retry] = useState(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [dialog, open] = useState<'publish' | 'versions' | null>(null);
  const [panel, setPanel] = useState<Panel>();
  const [index, select] = useState(0);
  const [dish, setDish] = useState<number>();
  const [mobile, setMobile] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 1024,
  );
  const [viewportSize, resize] = useState({ width: 0, height: 0 });
  const viewport = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [undo, setUndo] = useState<ConnectDesign[]>([]);
  const origin = new URL(url).origin;
  const sitePath = path + '/site';
  const saved = data?.draft ?? ready?.initial;
  const dirty = !!draft && !sameDesign(draft, saved);
  const live = data?.published ?? ready?.initial;
  const changed = !!draft && !!live && !sameDesign(draft, live);
  const frameWidth = mobile ? 390 : 1280;
  const scale = Math.min(
    1,
    (viewportSize.width || frameWidth) / frameWidth,
    mobile && viewportSize.height ? viewportSize.height / 480 : 1,
  );
  function go(next?: Panel, i = 0, d?: number) {
    setPanel(next);
    select(i);
    setDish(d);
  }
  useEffect(() => {
    let active = true;
    get<ConnectWorkspaceData>(sitePath)
      .then((v) => {
        if (!active) return;
        setData(v);
        setDraft(v.draft ?? undefined);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [get, sitePath, reload]);
  useEffect(() => {
    function receive(e: MessageEvent) {
      if (e.origin !== origin || !frame.current || e.source !== frame.current.contentWindow) return;
      if (e.data?.type === 'connect:ready') {
        setReady(e.data);
        setDraft((current) => current ?? e.data.initial);
        previewError(false);
      } else if (e.data?.type === 'connect:edit' && Object.hasOwn(labels, e.data.section)) {
        go(e.data.section, e.data.index ?? 0, e.data.dish);
      }
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [origin]);
  useEffect(() => {
    if (!data || ready) return;
    const t = setTimeout(() => previewError(true), 20000);
    return () => clearTimeout(t);
  }, [data, ready, reload]);
  useEffect(() => {
    if (!viewport.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width) resize({ width, height });
    });
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (ready && draft)
      frame.current?.contentWindow?.postMessage({ type: 'connect:design', design: draft }, origin);
  }, [ready, draft, origin]);
  useEffect(() => {
    if (ready && panel)
      frame.current?.contentWindow?.postMessage(
        { type: 'connect:design', section: panel, index: panel === 'carte' ? index : undefined },
        origin,
      );
  }, [ready, panel, index, origin]);
  const save = useCallback(
    async (publish: boolean) => {
      if (!draft || !data || saving) return;
      setSaving(true);
      setError('');
      try {
        const result = await patch<{ revision: number; at?: string }>(sitePath, {
          revision: data.revision,
          design: draft,
          publish,
        });
        const history = result.at
          ? [{ at: result.at, design: draft }, ...data.history].slice(0, 10)
          : data.history;
        setData({
          revision: result.revision,
          draft,
          published: publish ? draft : data.published,
          history,
        });
        if (publish) {
          open(null);
          onPublish();
          toast.success('Votre site est en ligne.');
        }
      } catch (e) {
        setError(
          e instanceof ApiError
            ? e.message
            : 'Enregistrement impossible. Vérifiez votre connexion.',
        );
        open(null);
      } finally {
        setSaving(false);
      }
    },
    [draft, data, saving, sitePath, patch, onPublish],
  );
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    const t = !saving && !error ? setTimeout(() => void save(false), 700) : undefined;
    return () => {
      clearTimeout(t);
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty, saving, error, save]);
  function replace(next: ConnectDesign) {
    if (draft) setUndo((previous) => [...previous.slice(-19), draft]);
    setDraft(next);
    setError('');
  }
  function edit(mutate: (next: ConnectDesign) => void) {
    if (!draft) return;
    const next = structuredClone(draft);
    mutate(next);
    if (new Blob([JSON.stringify(next)]).size > 900000) {
      toast.error(
        'Limite de 900 Ko atteinte. Retirez une photo ou choisissez une image plus légère.',
      );
      return;
    }
    replace(next);
  }
  function restart() {
    if (dirty && !window.confirm('Abandonner les changements non enregistrés et recharger ?'))
      return;
    setData(undefined);
    setReady(undefined);
    setError('');
    fail(false);
    previewError(false);
    setUndo([]);
    go();
    retry((n) => n + 1);
  }
  const groups: { title: string; items: Panel[] }[] = [
    { title: 'Style et structure', items: ['identity', 'sections', 'url'] },
    { title: 'Contenu du site', items: ['cover', ...(draft?.sections ?? [])] },
  ];
  return (
    <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 sm:px-5">
        <div className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
          <CloudCheck size={16} />
          {error
            ? 'À vérifier'
            : !data || !draft
              ? 'Chargement…'
              : saving
                ? 'Enregistrement…'
                : dirty
                  ? 'Modifications en cours'
                  : changed
                    ? 'Brouillon enregistré'
                    : 'À jour'}
        </div>
        <div className="flex rounded-xl bg-muted p-1">
          {[false, true].map((m) => {
            const Icon = m ? Smartphone : Monitor;
            return (
              <Button
                size="sm"
                variant="ghost"
                key={String(m)}
                aria-label={m ? 'Mobile' : 'Ordinateur'}
                aria-pressed={mobile === m}
                className={cn('h-8 px-3', mobile === m && 'bg-card shadow-sm')}
                onClick={() => setMobile(m)}
              >
                <Icon />
                <span className="hidden lg:inline">{m ? 'Mobile' : 'Ordinateur'}</span>
              </Button>
            );
          })}
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="icon"
            variant="ghost"
            title="Annuler la dernière modification"
            aria-label="Annuler la dernière modification"
            disabled={!undo.length}
            onClick={() => {
              setDraft(undo.at(-1));
              setUndo((previous) => previous.slice(0, -1));
              setError('');
              setDish(undefined);
              select(0);
            }}
          >
            <Undo2 />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Historique des versions"
            disabled={!data}
            onClick={() => open('versions')}
          >
            <History />
            <span className="hidden xl:inline">Versions</span>
          </Button>
          <Button size="sm" disabled={!ready || !draft || saving} onClick={() => open('publish')}>
            <Upload />
            Publier
          </Button>
        </div>
      </div>
      {(loadingError || error || failedPreview) && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b p-3 text-sm text-destructive"
        >
          {loadingError
            ? 'Impossible de charger votre brouillon.'
            : failedPreview
              ? 'Aperçu indisponible.'
              : error}
          {error && dirty && (
            <Button size="sm" variant="outline" onClick={() => void save(false)}>
              Réessayer
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={restart}>
            Recharger
          </Button>
        </div>
      )}
      <div className="grid min-w-0 md:h-[max(30rem,calc(100dvh-20rem))] md:grid-cols-[19rem_minmax(0,1fr)] xl:grid-cols-[21rem_minmax(0,1fr)]">
        <aside
          className="min-h-0 overflow-y-auto border-r max-md:max-h-[50dvh]"
          key={(panel ?? 'home') + String(dish)}
        >
          {draft && ready ? (
            panel ? (
              <>
                <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background p-3">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Toutes les sections"
                    onClick={() => go()}
                  >
                    <ArrowLeft />
                  </Button>
                  <h2 className="font-semibold">{labels[panel]}</h2>
                </div>
                <div className="p-5">
                  <SiteFields
                    site={draft}
                    edit={edit}
                    panel={panel}
                    index={index}
                    select={(i) => {
                      select(i);
                      setDish(undefined);
                    }}
                    activeDish={dish}
                    setDish={setDish}
                    gifts={ready.gifts}
                    experiences={ready.experiences}
                    host={new URL(url).host}
                  />
                </div>
              </>
            ) : (
              <div className="space-y-5 px-3 py-5">
                {groups.map((g) => (
                  <div key={g.title}>
                    <h2 className="mb-1 px-3 text-xs font-medium text-muted-foreground">
                      {g.title}
                    </h2>
                    {g.items.map((key) => {
                      const Icon = icons[key];
                      return (
                        <button
                          key={key}
                          type="button"
                          className="group flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium transition-all duration-200 hover:bg-muted"
                          onClick={() => go(key)}
                        >
                          <Icon className="size-4 shrink-0 text-muted-foreground" />
                          <span className="flex-1">{labels[key]}</span>
                          {key === 'identity' ? (
                            <span className="flex -space-x-1">
                              <span
                                className="size-4 rounded-full border"
                                style={{ background: draft.paper }}
                              />
                              <span
                                className="size-4 rounded-full border"
                                style={{ background: draft.accent }}
                              />
                            </span>
                          ) : draft.hidden.some((k) => k === key) ? (
                            <EyeOff size={15} aria-label="Masquée" />
                          ) : key === 'carte' ? (
                            <span className="text-xs text-muted-foreground">
                              {draft.menu.reduce((n, c) => n + c.dishes.length, 0)} plats
                            </span>
                          ) : null}
                          <ChevronRight className="size-4 text-muted-foreground" />
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )
          ) : (
            <p className="p-6 text-sm text-muted-foreground">
              {failedPreview || loadingError ? 'Éditeur indisponible' : 'Ouverture de votre site…'}
            </p>
          )}
        </aside>
        <div className="flex min-h-0 min-w-0 flex-col bg-muted/60 p-3 max-md:row-start-1 max-md:h-[44dvh] lg:p-5">
          <div ref={viewport} className="relative min-h-0 flex-1 overflow-hidden">
            {data && (
              <iframe
                key={reload}
                ref={frame}
                title="Aperçu interactif du site"
                src={url + '?preview=1&editor=1'}
                className="absolute left-1/2 top-0 origin-top rounded-2xl border bg-background shadow-sm"
                style={{
                  width: frameWidth,
                  height: 100 / scale + '%',
                  transform: 'translateX(-50%) scale(' + scale + ')',
                  visibility: ready ? 'visible' : 'hidden',
                }}
              />
            )}
            {!ready && (
              <div className="grid h-full place-items-center text-sm text-muted-foreground">
                {failedPreview || loadingError ? 'Aperçu indisponible' : 'Préparation de l’aperçu…'}
              </div>
            )}
          </div>
          <p className="mt-3 hidden items-center justify-center gap-1.5 md:flex text-center text-xs text-muted-foreground">
            <MousePointer2 size={14} />
            Cliquez sur une section de l’aperçu pour la modifier.
          </p>
        </div>
      </div>
      <Dialog
        open={dialog !== null}
        onOpenChange={(v) => {
          if (!v) open(null);
        }}
      >
        <DialogContent className="max-h-[80dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {dialog === 'versions' ? 'Versions du site' : 'Publier votre site ?'}
            </DialogTitle>
            <DialogDescription>
              {dialog === 'versions'
                ? 'La restauration remplace le brouillon. La version en ligne reste inchangée.'
                : 'Ces changements seront visibles par vos clients dès la publication.'}
            </DialogDescription>
          </DialogHeader>
          {dialog === 'versions' ? (
            <>
              {live && (
                <Button
                  variant="outline"
                  disabled={!changed}
                  onClick={() => {
                    replace(live);
                    go();
                    open(null);
                  }}
                >
                  Revenir à la version actuelle
                </Button>
              )}
              {!data?.history.length && (
                <p className="text-sm text-muted-foreground">
                  Vos dix dernières publications apparaîtront ici.
                </p>
              )}
              {data?.history.map((v, i) => (
                <div className="flex items-center justify-between gap-3 border-t pt-3" key={v.at}>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{v.design.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(v.at).toLocaleString('fr-FR')}
                      {i === 0 ? ' · Actuelle' : ''}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      replace(v.design);
                      go();
                      open(null);
                    }}
                  >
                    Restaurer
                  </Button>
                </div>
              ))}
            </>
          ) : (
            draft && (
              <>
                <div className="rounded-xl bg-muted p-4">
                  <p className="break-words font-medium">{draft.title}</p>
                  <p className="break-all text-sm text-muted-foreground">
                    {origin + connectPath(draft.address)}
                  </p>
                </div>
                <Button disabled={saving} onClick={() => void save(true)}>
                  <Check />
                  {saving ? 'Publication…' : 'Confirmer la publication'}
                </Button>
              </>
            )
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
