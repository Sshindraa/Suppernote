'use client';

import { useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Check } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/StatusBadge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useWebsiteCheck } from './use-website-check';
import { WebsiteCheckCard } from './WebsiteCheckCard';
import { CopyButton, InstallOptions } from './InstallOptions';
import { InstallStatusCard } from './InstallStatusCard';
import { WidgetPreview, PreviewDialog } from './WidgetPreview';
import { WidgetAppearance } from './WidgetAppearance';
import { WidgetStats, useWidgetStats } from './WidgetStats';
import { BookingQr } from './BookingQr';
import { buildBookingUrl, describeInstallStatus } from './website-check';
import { cn } from '@/lib/utils';
import { defaultColors, validColors, type WidgetColors } from '@/lib/widget-colors';
import type { useApi } from '@/lib/api';

type Props = {
  restaurantId: string;
  slug: string;
  name: string;
  websiteUrl?: string | null;
  api: Pick<ReturnType<typeof useApi>, 'get' | 'post'>;
};

const steps = ['Format', 'Couleurs', 'Installation', 'Vérification'];
const nextLabels = ['Personnaliser les couleurs', 'Obtenir le code', 'Passer à la vérification'];

function savedColors(key: string) {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (validColors(saved)) return saved;
  } catch {
    // Le navigateur peut interdire le stockage local.
  }
  return defaultColors;
}

export function WidgetSetup({ restaurantId, slug, name, websiteUrl, api }: Props) {
  const check = useWebsiteCheck(api, websiteUrl ?? '');
  const [step, setStep] = useState(0);
  const [days, setDays] = useState('7');
  const results = useWidgetStats(api.get, days);
  const period = (
    <Select value={days} onValueChange={setDays}>
      <SelectTrigger aria-label="Période des résultats" className="h-9 w-auto gap-3 rounded-xl">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="1">Aujourd’hui</SelectItem>
        <SelectItem value="7">7 jours</SelectItem>
        <SelectItem value="30">30 jours</SelectItem>
      </SelectContent>
    </Select>
  );
  const storageKey = `suppernote:widget:${restaurantId}:colors`;
  const [colors, setColors] = useState(() => savedColors(storageKey));
  function updateColors(value: WidgetColors) {
    setColors(value);
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      // La personnalisation et le téléchargement restent disponibles dans cet onglet.
    }
  }
  const link = buildBookingUrl(slug, colors);
  const status = describeInstallStatus(check.heartbeats ?? [], new Date());
  const detected = !check.heartbeatsError && status.tone === 'ok';
  const preview = { slug, name, choice: check.choice, colors };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl md:text-3xl">
            Réservations en ligne
          </h1>
          {period}
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:[&_button]:px-3">
          <Button asChild variant="ghost" className="px-2 sm:px-4">
            <a href={link} target="_blank" rel="noopener noreferrer" aria-label="Voir la page">
              <span className="sm:hidden">Voir</span>
              <span className="hidden sm:inline">Voir la page</span>
              <ArrowUpRight aria-hidden />
            </a>
          </Button>
          <BookingQr name={name} slug={slug} link={link} period={period} {...results} />
          <CopyButton key={link} value={link} link />
        </div>
      </div>
      <WidgetStats {...results} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.18fr)_minmax(0,1fr)]">
        <Card className="min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-6">
            <h2 className="text-base font-semibold tracking-tight sm:text-lg">
              Widget de réservation
            </h2>
            <div className="flex items-center gap-2">
              {check.heartbeats && !check.heartbeatsError && (
                <button
                  type="button"
                  className="rounded-full transition-all duration-200 hover:opacity-70"
                  aria-label="Consulter le statut d’installation"
                  onClick={() => setStep(3)}
                >
                  <StatusBadge
                    level={detected ? 'done' : status.tone === 'empty' ? 'neutral' : 'action'}
                  >
                    {detected ? 'Installé' : status.tone === 'empty' ? 'Non détecté' : 'À vérifier'}
                  </StatusBadge>
                </button>
              )}
              <PreviewDialog compact {...preview} />
            </div>
          </div>
          <nav
            aria-label="Étapes d’installation"
            className="mt-2 grid grid-cols-4 border-b border-border px-1 sm:px-5"
          >
            {steps.map((label, index) => (
              <button
                type="button"
                key={label}
                aria-current={index === step ? 'step' : undefined}
                onClick={() => setStep(index)}
                className={cn(
                  'flex flex-col items-center justify-center gap-1 border-b-2 py-2.5 text-xs font-medium transition-all duration-200 sm:flex-row sm:gap-2 sm:text-sm',
                  step === index
                    ? 'border-foreground text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'grid size-5 place-items-center rounded-full border text-xs',
                    step === index
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border',
                  )}
                >
                  {index === 3 && detected ? <Check className="size-3" /> : index + 1}
                </span>
                {label}
              </button>
            ))}
          </nav>
          {(step === 0 || step === 3) && (
            <WebsiteCheckCard
              url={check.url}
              onUrlChange={check.setUrl}
              onAnalyse={check.analyse}
              analysing={
                check.busy === 'analyse' || (check.busy === 'verify' && !!check.url.trim())
              }
              analysisError={check.analysisError}
              analysis={check.analysis}
              needsFallback={step === 0 && check.needsFallback}
              answer={check.answer}
              onAnswer={check.setAnswer}
            />
          )}
          {(step === 0 || step === 2) && (
            <InstallOptions
              colors={colors}
              install={step === 2}
              slug={slug}
              choice={check.choice}
              onChoiceChange={check.setChoice}
              recommended={check.recommended}
              needsFallback={check.needsFallback}
              platform={check.analysis?.platform ?? 'unknown'}
            />
          )}
          {step === 1 && <WidgetAppearance colors={colors} onChange={updateColors} />}
          {step === 3 && (
            <>
              <p className="px-5 py-5 text-sm text-muted-foreground sm:px-6">
                Ouvrez votre site publié pour que le widget envoie un signal. Un lien partagé seul
                ne déclenche pas la détection.
              </p>
              <InstallStatusCard
                heartbeats={check.heartbeats}
                heartbeatsError={check.heartbeatsError}
                busy={check.busy}
                verified={check.verified}
                onVerify={check.verify}
              />
            </>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/25 px-5 py-3 sm:px-6">
            {step === 0 ? (
              <span className="hidden text-sm text-muted-foreground sm:inline">Étape 1 sur 4</span>
            ) : (
              <Button
                type="button"
                variant="ghost"
                className="px-2"
                onClick={() => setStep(step - 1)}
              >
                <ArrowLeft aria-hidden />
                Retour
              </Button>
            )}
            {step < 3 ? (
              <Button
                type="button"
                className={cn(step === 0 && 'w-full sm:w-auto', 'max-sm:px-3')}
                disabled={!!check.busy}
                onClick={() => setStep(step + 1)}
              >
                {nextLabels[step]}
                <ArrowRight aria-hidden />
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setStep(0)}>
                Revoir le format
              </Button>
            )}
          </div>
        </Card>
        <WidgetPreview key={check.choice} {...preview} />
      </div>
    </>
  );
}
