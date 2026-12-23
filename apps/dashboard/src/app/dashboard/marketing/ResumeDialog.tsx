'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { messageProblem, readable, serialize, withOptOut } from './campaigns/new/campaign';
import type { MarketingChannel } from './campaigns/new/campaign';
import { MessageEditor } from './campaigns/new/Message';

export type ResumeChanges = { subject?: string | null; bodyTemplate?: string };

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
  campaign: { channel: MarketingChannel; subject: string | null; bodyTemplate: string };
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
  const subjectValue = campaign.channel === 'EMAIL' ? serialize(subject) : null;
  const problem = edited ? messageProblem(body, subjectValue, campaign.channel) : '';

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
        <MessageEditor
          channel={campaign.channel}
          body={body}
          subject={subject}
          setBody={setBody}
          setSubject={setSubject}
        />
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
