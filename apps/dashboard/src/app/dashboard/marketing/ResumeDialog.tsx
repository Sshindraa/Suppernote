'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useApi } from '@/lib/api';
import {
  hasMailVersion,
  reviseSnapshot,
  type HouseMail,
  type HouseSnapshot,
} from '@suppernote/shared';
import { previewHtml } from './announce/announce';
import { MailPreview } from './announce/MailPreview';
import { PhotoField } from './announce/PhotoField';
import { useSender } from './announce/useSender';
import { messageProblem, readable, serialize, withOptOut } from './campaigns/new/campaign';
import type { MarketingChannel } from './campaigns/new/campaign';
import { MessageEditor } from './campaigns/new/Message';

export type ResumeChanges = {
  subject?: string | null;
  bodyTemplate?: string;
  headline?: string;
  photo?: string | null;
};

/** La photo et l'habillage que le brouillon reprendra. */
type Visual = { photoDataUrl: string | null; house: HouseMail & { logo?: string } };

/**
 * Relecture avant de reprendre une invitation arrêtée : créer le brouillon n'envoie rien. Seul un
 * champ corrigé est transmis, le serveur reprend le reste du texte approuvé tel quel.
 */
export function ResumeDialog({
  campaign,
  recipients,
  pending,
  error,
  onConfirm,
  onCancel,
}: {
  campaign: {
    id: string;
    channel: MarketingChannel;
    subject: string | null;
    bodyTemplate: string;
  };
  recipients: number;
  pending: boolean;
  error: string;
  onConfirm: (changes: ResumeChanges) => void;
  onCancel: () => void;
}) {
  const original = {
    body: readable(campaign.bodyTemplate).trim(),
    subject: readable(campaign.subject ?? ''),
  };
  const [body, setBody] = useState(original.body);
  const [subject, setSubject] = useState(original.subject);
  const bodyEdited = body !== original.body;
  const subjectEdited = subject !== original.subject;
  const edited = bodyEdited || subjectEdited;

  const { get } = useApi();
  const [visual, setVisual] = useState<Visual>();
  const [unread, setUnread] = useState(false);
  // Absents : inchangés. Une photo vide est retirée.
  const [title, setTitle] = useState<string>();
  const [newPhoto, setNewPhoto] = useState<string>();
  const { id, channel } = campaign;
  useEffect(() => {
    if (channel !== 'EMAIL') return;
    let current = true;
    get<{ data: Visual | null }>(`marketing/campaigns/${id}/resume`)
      .then(({ data }) => {
        if (current && data?.house) setVisual(data);
      })
      .catch(() => current && setUnread(true));
    return () => {
      current = false;
    };
  }, [get, id, channel]);
  const headline = title ?? visual?.house.headline ?? '';
  const photo = newPhoto ?? visual?.photoDataUrl ?? '';
  const headlineEdited = !!visual && headline.trim() !== visual.house.headline;
  const subjectValue = campaign.channel === 'EMAIL' ? serialize(subject) : null;
  const problem =
    headlineEdited && !headline.trim()
      ? 'Ajoutez un titre.'
      : edited
        ? messageProblem(body, subjectValue, campaign.channel)
        : '';

  return (
    <Dialog open onOpenChange={(open) => (open || pending ? null : onCancel())}>
      <DialogContent
        className="max-w-xl"
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          // Pas de champ présélectionné : une frappe ne doit pas remplacer l'objet approuvé.
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Reprendre en brouillon</DialogTitle>
          <DialogDescription>
            {recipients > 1
              ? `${recipients} personnes n’ont pas reçu cette invitation.`
              : '1 personne n’a pas reçu cette invitation.'}{' '}
            Vérifiez les dates et les horaires cités. Rien ne sera envoyé.
          </DialogDescription>
        </DialogHeader>
        {visual && (
          <div className="space-y-2">
            <label className="block text-sm font-medium">
              Titre affiché dans l’e-mail
              <Input
                value={headline}
                maxLength={120}
                className="mt-2 h-11"
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <p className="text-sm font-medium">Photo</p>
            {photo && (
              // eslint-disable-next-line @next/next/no-img-element -- data URL locale
              <img src={photo} alt="Photo de l’annonce" className="h-28 rounded-lg object-cover" />
            )}
            <PhotoField photo={photo} onChange={setNewPhoto} />
          </div>
        )}
        {unread && (
          <p role="status" className="text-sm text-muted-foreground">
            Titre et photo illisibles pour l’instant : ils seront repris tels quels.
          </p>
        )}
        <MessageEditor
          channel={campaign.channel}
          body={body}
          subject={subject}
          setBody={setBody}
          setSubject={setSubject}
        />
        {visual && (
          <ResumePreview
            house={retitled(visual.house, headline)}
            subject={subject}
            body={body}
            photo={photo}
          />
        )}
        {(problem || error) && (
          <p role="alert" className="text-sm text-destructive-text">
            {problem || error}
          </p>
        )}
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={onCancel} disabled={pending}>
            Fermer
          </Button>
          <Button
            disabled={pending || Boolean(problem)}
            onClick={() =>
              onConfirm({
                ...(subjectEdited && { subject: subjectValue }),
                ...(bodyEdited && { bodyTemplate: withOptOut(body, campaign.channel) }),
                ...(headlineEdited && { headline: headline.trim() }),
                ...(newPhoto !== undefined && { photo: newPhoto || null }),
              })
            }
          >
            Créer le brouillon
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Le titre saisi entre dans l'habillage comme le fera le serveur. */
function retitled(house: Visual['house'], headline: string): Visual['house'] {
  if (!headline.trim() || !hasMailVersion(house)) return { ...house, headline };
  const snapshot = house as unknown as HouseSnapshot;
  return reviseSnapshot(snapshot, { subject: headline.trim() }) as unknown as Visual['house'];
}

function ResumePreview({
  house,
  subject,
  body,
  photo,
}: {
  house: Visual['house'];
  subject: string;
  body: string;
  photo: string;
}) {
  const sender = useSender(house.name);
  return (
    <MailPreview
      subject={subject}
      html={previewHtml(house, body, sender, {
        photoSrc: photo || undefined,
        logoSrc: house.logo,
      })}
    />
  );
}
