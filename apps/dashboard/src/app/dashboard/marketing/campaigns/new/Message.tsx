import { useRef } from 'react';
import { Mail, MessageCircle, MessageSquare, Plus } from 'lucide-react';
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
}: MessageProps & { setBody: (value: string) => void; setSubject: (value: string) => void }) {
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
            placeholder="Une invitation à découvrir notre carte"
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
          placeholder="Écrivez votre invitation…"
          onChange={(event) => setBody(readable(event.target.value))}
          className="min-h-32 sm:min-h-48 w-full rounded-xl border border-input bg-background p-4 text-base leading-relaxed transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
        />
        <div className="mt-2 flex flex-wrap gap-2">
          {Object.keys(FIELDS).map((label) => (
            <Button key={label} size="sm" variant="outline" onClick={() => insert(label)}>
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
  const email = channel === 'EMAIL';
  return (
    <aside
      aria-label="Exemple de message"
      className="min-w-0 space-y-4 rounded-2xl border border-border bg-muted/30 p-4 sm:p-6"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Aperçu</h2>
        <span className="text-sm text-muted-foreground">{CHANNEL_LABELS[channel]}</span>
      </div>
      <div
        className={cn(
          'overflow-hidden rounded-2xl bg-primary text-primary-foreground shadow-sm [overflow-wrap:anywhere]',
          !email && 'rounded-bl-sm',
        )}
      >
        <div className="flex items-center gap-3 border-b border-primary-foreground/10 px-5 py-4">
          <span
            aria-hidden
            className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-foreground/10 font-serif text-xl"
          >
            {restaurant[0]}
          </span>
          <div>
            <p className="text-sm font-semibold">{restaurant}</p>
            <p className="text-xs opacity-70">À Camille</p>
          </div>
        </div>
        <div className="space-y-4 p-5 text-sm leading-relaxed sm:p-6">
          {email && (
            <p className="text-balance text-xl font-semibold leading-tight">
              {sample(subject) || 'Objet de votre e-mail'}
            </p>
          )}
          <div className="whitespace-pre-wrap">
            {sample(body || 'Votre message apparaîtra ici.')
              .split('«Lien de réservation»')
              .map((part, i) => (
                <span key={i}>
                  {i > 0 && (
                    <span
                      className={
                        email
                          ? 'inline-block rounded-full bg-primary-foreground px-5 py-2.5 font-medium text-primary'
                          : 'underline'
                      }
                    >
                      {email ? 'Réserver une table' : 'Lien de réservation'}
                    </span>
                  )}
                  {part}
                </span>
              ))}
          </div>
          <p className="text-xs underline opacity-70">
            {email ? 'Se désinscrire' : 'STOP · Lien de désinscription'}
          </p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Aperçu indicatif. Aucun message ne sera envoyé.
      </p>
    </aside>
  );
}
