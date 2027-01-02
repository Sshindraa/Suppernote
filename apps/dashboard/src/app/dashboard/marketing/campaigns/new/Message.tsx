import { useRef } from 'react';
import { Mail, MessageCircle, MessageSquare, Plus } from 'lucide-react';
import { previewHtml } from '../../announce/announce';
import { MailPreview } from '../../announce/MailPreview';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  CHANNEL_LABELS,
  FIELDS,
  MAX_BODY_LENGTH,
  readable,
  withOptOut,
  type MarketingChannel,
} from './campaign';

type MessageProps = { channel: MarketingChannel; body: string; subject: string };

export function ChannelPicker({
  channel,
  onChange,
  choices = ['EMAIL', 'SMS', 'WHATSAPP'],
}: {
  channel: MarketingChannel;
  onChange: (value: MarketingChannel) => void;
  choices?: MarketingChannel[];
}) {
  const icons = { EMAIL: Mail, SMS: MessageSquare, WHATSAPP: MessageCircle };
  return (
    <div
      role="group"
      aria-label="Mode de contact"
      className="flex rounded-xl border border-border bg-muted/60 p-1"
    >
      {choices.map((value) => {
        const Icon = icons[value];
        return (
          <button
            key={value}
            type="button"
            aria-pressed={value === channel}
            onClick={() => onChange(value)}
            className={cn(
              'flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg px-2 text-sm font-medium transition-all duration-200',
              value === channel
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className="hidden size-4 sm:block" />
            {CHANNEL_LABELS[value]}
          </button>
        );
      })}
    </div>
  );
}

export function MessageEditor({
  body,
  subject,
  channel,
  setBody,
  setSubject,
  toSubscribers,
}: MessageProps & {
  setBody: (value: string) => void;
  setSubject: (value: string) => void;
  /** Des abonnés : aucun nom à insérer, et un message d'information plutôt qu'une invitation. */
  toSubscribers?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  function insert(label: string) {
    const field = ref.current;
    if (!field) return;
    const start = field.selectionStart;
    setBody(body.slice(0, start) + label + body.slice(field.selectionEnd));
    field.focus();
    requestAnimationFrame(() =>
      field.setSelectionRange(start + label.length, start + label.length),
    );
  }
  return (
    <div className="space-y-4">
      {channel === 'EMAIL' && (
        <label className="block text-sm font-medium">
          Objet de l’e-mail
          <Input
            className="mt-2"
            value={subject}
            placeholder={
              toSubscribers
                ? 'Nous fermons du 3 au 10 août'
                : 'Une invitation à découvrir notre carte'
            }
            onChange={(event) => setSubject(readable(event.target.value))}
          />
        </label>
      )}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <label htmlFor="message" className="text-sm font-medium">
            Votre message
          </label>
          <span className="text-xs tabular-nums text-muted-foreground">
            {withOptOut(body, channel).length} / {MAX_BODY_LENGTH[channel]}
          </span>
        </div>
        <textarea
          id="message"
          ref={ref}
          value={body}
          placeholder={toSubscribers ? 'Écrivez vos nouvelles…' : 'Écrivez votre invitation…'}
          onChange={(event) => setBody(readable(event.target.value))}
          className="min-h-32 sm:min-h-48 w-full rounded-xl border border-input bg-background p-4 text-base leading-relaxed transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
        />
        <div className="mt-2 flex flex-wrap gap-2">
          {(toSubscribers ? ['«Lien de réservation»'] : Object.keys(FIELDS)).map((label) => (
            <Button
              key={label}
              size="sm"
              variant="outline"
              className="min-h-11 sm:min-h-9"
              onClick={() => insert(label)}
            >
              <Plus className="mr-1 size-3.5" />
              {label.slice(1, -1)}
            </Button>
          ))}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Le lien de désinscription est ajouté automatiquement.
      </p>
    </div>
  );
}

export function MessagePreview({
  channel,
  body,
  subject,
  restaurant,
}: MessageProps & { restaurant: string }) {
  const sample = (text: string) =>
    text
      .replaceAll('«Prénom»', 'Camille')
      .replaceAll('«Nom»', 'Martin')
      .replaceAll('«Restaurant»', () => restaurant);
  // Par e-mail, la même composition que le serveur : ce qui est relu avant d'enregistrer est ce qui part.
  if (channel === 'EMAIL') {
    return (
      <MailPreview
        house={false}
        subject={sample(subject)}
        html={previewHtml(null, body || 'Votre message apparaîtra ici.', { name: restaurant }, {})}
      />
    );
  }
  return (
    <aside
      aria-label="Exemple de message"
      className="min-w-0 space-y-4 rounded-2xl border border-border bg-muted/30 p-4 sm:p-6"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Aperçu</h2>
        <span className="text-sm text-muted-foreground">{CHANNEL_LABELS[channel]}</span>
      </div>
      <div className="space-y-4 rounded-2xl rounded-bl-sm bg-primary p-5 text-sm leading-relaxed text-primary-foreground shadow-sm [overflow-wrap:anywhere] sm:p-6">
        <div className="whitespace-pre-wrap">
          {sample(body || 'Votre message apparaîtra ici.')
            .split('«Lien de réservation»')
            .map((part, i) => (
              <span key={i}>
                {i > 0 && <span className="underline">Lien de réservation</span>}
                {part}
              </span>
            ))}
        </div>
        <p className="text-xs underline opacity-70">STOP · Lien de désinscription</p>
      </div>
      <p className="text-xs text-muted-foreground">
        Aperçu indicatif. Aucun message ne sera envoyé.
      </p>
    </aside>
  );
}
