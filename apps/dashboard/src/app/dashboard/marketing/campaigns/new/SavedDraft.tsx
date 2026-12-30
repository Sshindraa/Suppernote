'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { LaunchCampaignDialog } from '../../LaunchCampaignDialog';
import { useApi } from '@/lib/api';
import { formatEUR } from '@/lib/format';
import { getErrorMessage } from '@/types/api';
import {
  channelUsageLabel,
  encodingLabel,
  SERVICE_ENDED,
  type CampaignPreview,
  type SavedCampaign,
} from './campaign';
import { StaleInvitation } from './StaleInvitation';

/** Les adresses d’exemple de l’aperçu n’apprennent rien au restaurateur. */
const readableLinks = (text: string) =>
  text
    .replace(/https?:\/\/\S*campaignPreview=1/g, '[lien de réservation]')
    .replace(/https?:\/\/\S*\/marketing\/unsubscribe\?token=preview/g, '[lien de désinscription]');

export function SavedDraft({
  id,
  campaign,
  editable = true,
  dirty = false,
  refreshKey = 0,
  newDraft = true,
  ended = false,
  onChooseService,
  onCorrect,
  onMail,
}: {
  id: string;
  campaign?: SavedCampaign | null;
  editable?: boolean;
  dirty?: boolean;
  refreshKey?: number;
  newDraft?: boolean;
  /** Le service annoncé est passé : rien ne part tant qu'un autre n'est pas choisi. */
  ended?: boolean;
  onChooseService?: () => void;
  onCorrect?: () => void;
  /** Reçoit l'e-mail tel qu'il partira, dès qu'il est composé. */
  onMail?: (mail: { subject: string; html: string } | null) => void;
}) {
  const { get, post } = useApi();
  const router = useRouter();
  const [preview, setPreview] = useState<CampaignPreview>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [action, setAction] = useState<'test' | null>(null);
  const [launching, setLaunching] = useState(false);
  /** Inconnu tant que la réponse manque : les boutons d'envoi attendent. */
  const [sendsEnabled, setSendsEnabled] = useState<boolean>();
  useEffect(() => {
    let current = true;
    get<{ data: { sendsEnabled: boolean } }>('marketing/providers/readiness')
      .then(({ data }) => data.sendsEnabled !== false)
      // Sans réponse, le serveur refuse lui-même l'envoi quand il est coupé.
      .catch(() => true)
      .then((enabled) => {
        if (current) setSendsEnabled(enabled);
      });
    return () => {
      current = false;
    };
  }, [get]);
  useEffect(() => {
    let current = true;
    setFailed(false);
    post<{ data: CampaignPreview }>('marketing/campaigns/' + id + '/preview')
      .then(({ data }) => {
        if (!current) return;
        setPreview(data);
        const { subject, html } = data.render;
        onMail?.(html ? { subject: subject ?? '', html } : null);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [post, id, attempt, refreshKey, onMail]);
  async function sendTest() {
    if (!campaign) return;
    setAction('test');
    try {
      const response = await post<{ data: { sentTo: string } }>(
        `marketing/campaigns/${campaign.id}/test-send`,
      );
      toast.success(`Test envoyé à ${response.data.sentTo}, avec le prénom d’exemple « Camille ».`);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Le message de test n’est pas parti.'));
    } finally {
      setAction(null);
    }
  }
  const stale = (!ended && preview?.stale) || [];
  return (
    <section className="mx-auto max-w-2xl space-y-5 rounded-2xl border border-border bg-card p-6">
      <h2 className="flex items-center gap-2 text-xl font-semibold" role="status">
        <CheckCircle2 className="size-5" />
        {newDraft ? 'Brouillon enregistré' : 'Aperçu de la campagne'}
      </h2>
      <p>Aucun message n’a été envoyé.</p>
      {failed ? (
        <div role="alert">
          Campagne enregistrée, mais l’aperçu n’a pas pu être généré.{' '}
          <Button
            variant="link"
            onClick={() => {
              setFailed(false);
              retry((i) => i + 1);
            }}
          >
            Réessayer l’aperçu
          </Button>
        </div>
      ) : preview ? (
        <>
          <p>
            {preview.audience.eligible} destinataires · {preview.usage.totalUnits}{' '}
            {channelUsageLabel(preview.usage.category)} ·{' '}
            <span>{encodingLabel(preview.usage.encoding)}</span>
          </p>
          <p className="text-sm text-muted-foreground">
            Coût estimé · {formatEUR(preview.costEstimate.amount, 'Estimation indisponible')}
          </p>
          {/* L'e-mail composé s'affiche à côté ; ce texte sert quand il manque, ou par SMS. */}
          {!(onMail && preview.render.html) && (
            <div className="space-y-3 rounded-xl bg-muted/50 p-5 [overflow-wrap:anywhere]">
              {preview.render.subject && <p className="font-semibold">{preview.render.subject}</p>}
              <p className="whitespace-pre-wrap">{readableLinks(preview.render.body)}</p>
            </div>
          )}
          {ended && editable && (
            <div className="space-y-2">
              <p className="text-sm">{SERVICE_ENDED}</p>
              {onChooseService && (
                <Button type="button" size="sm" onClick={onChooseService}>
                  Choisir un nouveau service
                </Button>
              )}
            </div>
          )}
          {editable && !dirty && stale.length > 0 && (
            <div className="space-y-2">
              <StaleInvitation found={stale} />
              {onCorrect && (
                <Button type="button" size="sm" onClick={onCorrect}>
                  Corriger le message
                </Button>
              )}
            </div>
          )}
          {campaign && editable && !ended && campaign.channel === 'EMAIL' && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void sendTest()}
                  disabled={action !== null || dirty || !sendsEnabled}
                  className="transition-all duration-200"
                >
                  {action === 'test' && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                  M’envoyer un test
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setLaunching(true)}
                  disabled={
                    action !== null ||
                    dirty ||
                    stale.length > 0 ||
                    campaign.audienceCount === 0 ||
                    !sendsEnabled
                  }
                  className="transition-all duration-200"
                >
                  Envoyer
                </Button>
              </div>
              {(dirty || sendsEnabled === false) && (
                <p className="text-xs text-muted-foreground">
                  {dirty
                    ? 'Enregistrez vos modifications avant d’envoyer.'
                    : 'Les envois ne sont pas encore ouverts sur votre compte.'}
                </p>
              )}
            </div>
          )}
          {campaign && editable && campaign.channel !== 'EMAIL' && (
            <p className="text-xs text-muted-foreground">
              L’envoi de campagnes par ce canal n’est pas encore ouvert.
            </p>
          )}
        </>
      ) : (
        <Skeleton className="h-24 w-full" />
      )}
      <div>
        <Button asChild>
          <Link href={'/dashboard/marketing?campaign=' + encodeURIComponent(id)}>
            Retrouver ma campagne
          </Link>
        </Button>
      </div>
      {campaign && launching && (
        <LaunchCampaignDialog
          campaign={campaign}
          onClose={() => setLaunching(false)}
          onLaunched={({ id: launchedId }) =>
            router.push(`/dashboard/marketing?campaign=${encodeURIComponent(launchedId)}`)
          }
        />
      )}
    </section>
  );
}
