'use client';

/** Les trois messages automatiques et leurs réglages, pour l'ancienne page Marketing et la nouvelle. */
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useApi } from '@/lib/api';
import { featureLockFromError } from '@/lib/api-error';
import { cn } from '@/lib/utils';
import { getErrorMessage } from '@/types/api';
import { channelChoices } from './offered-channels';
import { ReplyAddress } from './ReplyAddress';

type AutomationType = 'AFTER_FIRST_HONORED' | 'DORMANT' | 'BIRTHDAY';
type MarketingChannel = 'SMS' | 'EMAIL' | 'WHATSAPP';

type AutomationConfig = {
  bodyTemplate: string;
  subject: string | null;
  timezone: string;
  delayHours?: number;
  inactiveDays?: number;
  daysBefore?: number;
  sendHour?: number;
};

export type Automation = {
  id: string;
  type: AutomationType;
  channel: MarketingChannel;
  config: AutomationConfig;
  version: number;
  enabled: boolean;
  lastEvaluatedAt: string | null;
};

type Draft = {
  enabled: boolean;
  channel: MarketingChannel;
  bodyTemplate: string;
  subject: string;
  timezone: string;
  delayHours: string;
  inactiveDays: string;
  daysBefore: string;
  sendHour: string;
};

const AUTOMATION_META: Record<AutomationType, { title: string; description: string }> = {
  AFTER_FIRST_HONORED: {
    title: 'Après la première visite',
    description: 'Remerciez un nouveau client après une visite honorée.',
  },
  DORMANT: {
    title: 'Client dormant',
    description: 'Relancez les clients sans visite récente et sans réservation future.',
  },
  BIRTHDAY: {
    title: 'Anniversaire',
    description: 'Proposez une attention avant la date anniversaire renseignée.',
  },
};

const AUTOMATION_ORDER: AutomationType[] = ['AFTER_FIRST_HONORED', 'DORMANT', 'BIRTHDAY'];

function emptyDraft(type: AutomationType): Draft {
  return {
    enabled: false,
    channel: 'EMAIL',
    bodyTemplate:
      type === 'AFTER_FIRST_HONORED'
        ? 'Merci {{customer.firstName}} pour votre visite. À bientôt, {{restaurant.name}}. {{unsubscribeUrl}}'
        : type === 'DORMANT'
          ? 'Bonjour {{customer.firstName}}, vous nous manquez. {{unsubscribeUrl}}'
          : 'Joyeux anniversaire {{customer.firstName}} ! {{unsubscribeUrl}}',
    subject:
      type === 'AFTER_FIRST_HONORED'
        ? 'Merci pour votre visite'
        : type === 'DORMANT'
          ? 'Au plaisir de vous revoir'
          : 'Joyeux anniversaire',
    timezone: 'Europe/Paris',
    delayHours: '24',
    inactiveDays: '90',
    daysBefore: '7',
    sendHour: '10',
  };
}

function draftFromAutomation(automation: Automation): Draft {
  const config = automation.config ?? emptyDraft(automation.type);
  return {
    enabled: automation.enabled,
    channel: automation.channel,
    bodyTemplate: config.bodyTemplate ?? '',
    subject: config.subject ?? '',
    timezone: config.timezone ?? 'Europe/Paris',
    delayHours: String(config.delayHours ?? 24),
    inactiveDays: String(config.inactiveDays ?? 90),
    daysBefore: String(config.daysBefore ?? 7),
    sendHour: String(config.sendHour ?? 10),
  };
}

export function formatDate(value: string | null | undefined, timeZone?: string): string {
  if (!value) return 'Jamais';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone });
}

export function channelLabel(channel: MarketingChannel): string {
  return channel === 'SMS' ? 'SMS' : channel === 'EMAIL' ? 'Email' : 'WhatsApp';
}

const TIMEZONES: Array<[string, string]> = [
  ['Europe/Paris', 'Paris (métropole)'],
  ['Europe/Brussels', 'Bruxelles'],
  ['Europe/Zurich', 'Zurich'],
  ['Europe/London', 'Londres'],
  ['America/Martinique', 'Martinique'],
  ['America/Guadeloupe', 'Guadeloupe'],
  ['America/Cayenne', 'Guyane'],
  ['Indian/Reunion', 'La Réunion'],
  ['Indian/Mayotte', 'Mayotte'],
  ['Pacific/Tahiti', 'Polynésie française'],
  ['Pacific/Noumea', 'Nouvelle-Calédonie'],
];

type DraftField =
  | 'bodyTemplate'
  | 'subject'
  | 'delayHours'
  | 'inactiveDays'
  | 'daysBefore'
  | 'sendHour';
type DraftErrors = Partial<Record<DraftField, string>>;

function integerInRange(raw: string, min: number, max: number): boolean {
  if (!/^\d+$/.test(raw.trim())) return false;
  const value = Number(raw);
  return value >= min && value <= max;
}

/** Contrôle avant l'envoi à l'API : un message en français par champ, jamais un nombre vide envoyé comme 0. */
function validateDraft(type: AutomationType, draft: Draft): DraftErrors {
  const errors: DraftErrors = {};
  if (!draft.bodyTemplate.trim()) {
    errors.bodyTemplate = 'Écrivez le message à envoyer.';
  } else if (!draft.bodyTemplate.includes('{{unsubscribeUrl}}')) {
    errors.bodyTemplate =
      'Le message doit contenir {{unsubscribeUrl}} : le lien de désinscription est obligatoire.';
  }
  if (draft.channel === 'EMAIL' && !draft.subject.trim()) {
    errors.subject = 'Indiquez un objet pour l’e-mail.';
  }
  if (type === 'AFTER_FIRST_HONORED' && !integerInRange(draft.delayHours, 0, 168)) {
    errors.delayHours = 'Entre 0 et 168 heures.';
  }
  if (type === 'DORMANT' && !integerInRange(draft.inactiveDays, 30, 365)) {
    errors.inactiveDays = 'Entre 30 et 365 jours.';
  }
  if (type === 'BIRTHDAY') {
    if (!integerInRange(draft.daysBefore, 0, 30)) errors.daysBefore = 'Entre 0 et 30 jours.';
    if (!integerInRange(draft.sendHour, 8, 19)) errors.sendHour = 'Entre 8 et 19 h.';
  }
  return errors;
}

function draftsEqual(left: Draft, right: Draft): boolean {
  return (Object.keys(left) as Array<keyof Draft>).every((key) => left[key] === right[key]);
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-xs font-normal text-destructive">
      {message}
    </p>
  );
}

export function AutomationRules({
  initial,
  stacked,
  readOnly,
  onDirtyChange,
}: {
  initial: Automation[];
  /** Une règle par ligne, pour une fenêtre étroite. */
  stacked?: boolean;
  readOnly?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { put } = useApi();
  const [automations, setAutomations] = useState(initial);
  const [drafts, setDrafts] = useState<Record<AutomationType, Draft>>(() => {
    const next = {
      AFTER_FIRST_HONORED: emptyDraft('AFTER_FIRST_HONORED'),
      DORMANT: emptyDraft('DORMANT'),
      BIRTHDAY: emptyDraft('BIRTHDAY'),
    };
    for (const automation of initial) next[automation.type] = draftFromAutomation(automation);
    return next;
  });
  const [saving, setSaving] = useState<AutomationType | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<AutomationType, DraftErrors>>>({});
  const [editingAutomation, setEditingAutomation] = useState<AutomationType | null>(null);

  function updateDraft(type: AutomationType, patch: Partial<Draft>) {
    setDrafts((previous) => ({ ...previous, [type]: { ...previous[type], ...patch } }));
    setFieldErrors((previous) => ({ ...previous, [type]: undefined }));
  }

  /** Brouillon enregistré (ou valeurs de départ) : sert à repérer les modifications en attente. */
  function baselineFor(type: AutomationType): Draft {
    const saved = automations.find((automation) => automation.type === type);
    return saved ? draftFromAutomation(saved) : emptyDraft(type);
  }

  const dirtyTypes = AUTOMATION_ORDER.filter(
    (type) => !draftsEqual(drafts[type], baselineFor(type)),
  );
  const hasUnsavedChanges = dirtyTypes.length > 0;

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedChanges]);

  /**
   * L'interrupteur agit tout de suite : activer enregistre le message affiché, couper repart du dernier
   * message enregistré, pour toujours pouvoir arrêter une règle.
   */
  function toggleAutomation(type: AutomationType, enabled: boolean) {
    if (enabled && drafts[type].channel !== 'EMAIL') {
      toast.error(
        `L’envoi par ${channelLabel(drafts[type].channel)} n’est pas encore ouvert. Passez cette règle en e-mail pour l’activer.`,
      );
      return;
    }
    void saveAutomation(type, { ...(enabled ? drafts[type] : baselineFor(type)), enabled });
  }

  async function saveAutomation(type: AutomationType, draft = drafts[type]) {
    const stopping = !draft.enabled && baselineFor(type).enabled;
    const problems = stopping ? {} : validateDraft(type, draft);
    setFieldErrors((previous) => ({ ...previous, [type]: problems }));
    if (Object.keys(problems).length > 0) {
      setEditingAutomation(type);
      return;
    }
    setSaving(type);
    const config: Record<string, unknown> = {
      bodyTemplate: draft.bodyTemplate,
      subject: draft.channel === 'EMAIL' ? draft.subject || null : null,
      timezone: draft.timezone,
    };
    if (type === 'AFTER_FIRST_HONORED') config.delayHours = Number(draft.delayHours);
    if (type === 'DORMANT') config.inactiveDays = Number(draft.inactiveDays);
    if (type === 'BIRTHDAY') {
      config.daysBefore = Number(draft.daysBefore);
      config.sendHour = Number(draft.sendHour);
    }
    try {
      const response = await put<{ data: Automation }>(`marketing/automations/${type}`, {
        enabled: draft.enabled,
        channel: draft.channel,
        config,
      });
      if (response.data) {
        setAutomations((previous) => {
          const without = previous.filter((item) => item.type !== type);
          return [...without, response.data!].sort(
            (left, right) =>
              AUTOMATION_ORDER.indexOf(left.type) - AUTOMATION_ORDER.indexOf(right.type),
          );
        });
        setDrafts((previous) => ({
          ...previous,
          [type]: stopping
            ? { ...previous[type], enabled: false }
            : draftFromAutomation(response.data!),
        }));
      }
      toast.success(
        draft.enabled === baselineFor(type).enabled
          ? 'Modifications enregistrées.'
          : draft.enabled
            ? 'Automation activée.'
            : 'Automation désactivée.',
      );
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Impossible d’enregistrer cette automation.'));
    } finally {
      setSaving(null);
    }
  }

  useEffect(() => {
    onDirtyChange?.(hasUnsavedChanges);
  }, [hasUnsavedChanges, onDirtyChange]);

  return (
    <div className={cn('grid gap-4', !stacked && 'xl:grid-cols-3')}>
      {/* Une automation active enverra à de vrais clients : c'est là que l'adresse devient nécessaire. */}
      {automations.some((automation) => automation.enabled) && <ReplyAddress variant="needed" />}
      {AUTOMATION_ORDER.map((type) => {
        const draft = drafts[type];
        const saved = automations.find((automation) => automation.type === type);
        const dirty = dirtyTypes.includes(type);
        return (
          <Card key={type} className="flex flex-col">
            <CardHeader className="pb-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <CardTitle className="text-base">{AUTOMATION_META[type].title}</CardTitle>
                  <CardDescription className="mt-1">
                    {AUTOMATION_META[type].description}
                  </CardDescription>
                </div>
                <Switch
                  checked={draft.enabled}
                  onCheckedChange={(enabled) => toggleAutomation(type, enabled)}
                  disabled={readOnly || saving === type}
                  aria-label={`Activer ${AUTOMATION_META[type].title}`}
                />
              </div>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col gap-3">
              <Button
                size="sm"
                variant="outline"
                className="self-start transition-all duration-200"
                aria-expanded={editingAutomation === type}
                onClick={() => setEditingAutomation(editingAutomation === type ? null : type)}
              >
                Modifier
              </Button>
              {dirty && editingAutomation !== type && (
                <p className="text-xs font-medium text-foreground">
                  Modifications non enregistrées
                </p>
              )}
              {editingAutomation === type && (
                <div className="flex flex-col gap-3">
                  {channelChoices(draft.channel).length > 1 && (
                    <label className="space-y-1 text-xs font-medium">
                      Canal
                      <select
                        value={draft.channel}
                        onChange={(event) =>
                          updateDraft(type, { channel: event.target.value as MarketingChannel })
                        }
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                      >
                        {channelChoices(draft.channel).map((value) => (
                          <option key={value} value={value}>
                            {channelLabel(value)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {draft.channel === 'EMAIL' && (
                    <label className="space-y-1 text-xs font-medium">
                      Objet
                      <input
                        value={draft.subject}
                        onChange={(event) => updateDraft(type, { subject: event.target.value })}
                        placeholder="Une attention pour vous"
                        aria-invalid={Boolean(fieldErrors[type]?.subject)}
                        aria-describedby={`${type}-subject-error`}
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                      />
                      <FieldError
                        id={`${type}-subject-error`}
                        message={fieldErrors[type]?.subject}
                      />
                    </label>
                  )}
                  <label className="space-y-1 text-xs font-medium">
                    Message
                    <textarea
                      value={draft.bodyTemplate}
                      onChange={(event) => updateDraft(type, { bodyTemplate: event.target.value })}
                      rows={4}
                      aria-invalid={Boolean(fieldErrors[type]?.bodyTemplate)}
                      aria-describedby={`${type}-body-error`}
                      className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                    />
                    <FieldError
                      id={`${type}-body-error`}
                      message={fieldErrors[type]?.bodyTemplate}
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {type === 'AFTER_FIRST_HONORED' && (
                      <label className="space-y-1 text-xs font-medium">
                        Délai (heures)
                        <input
                          type="number"
                          min={0}
                          max={168}
                          value={draft.delayHours}
                          onChange={(event) =>
                            updateDraft(type, { delayHours: event.target.value })
                          }
                          aria-invalid={Boolean(fieldErrors[type]?.delayHours)}
                          aria-describedby={`${type}-delayHours-error`}
                          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                        />
                        <FieldError
                          id={`${type}-delayHours-error`}
                          message={fieldErrors[type]?.delayHours}
                        />
                      </label>
                    )}
                    {type === 'DORMANT' && (
                      <label className="space-y-1 text-xs font-medium">
                        Inactivité (jours)
                        <input
                          type="number"
                          min={30}
                          max={365}
                          value={draft.inactiveDays}
                          onChange={(event) =>
                            updateDraft(type, { inactiveDays: event.target.value })
                          }
                          aria-invalid={Boolean(fieldErrors[type]?.inactiveDays)}
                          aria-describedby={`${type}-inactiveDays-error`}
                          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                        />
                        <FieldError
                          id={`${type}-inactiveDays-error`}
                          message={fieldErrors[type]?.inactiveDays}
                        />
                      </label>
                    )}
                    {type === 'BIRTHDAY' && (
                      <>
                        <label className="space-y-1 text-xs font-medium">
                          Jours avant
                          <input
                            type="number"
                            min={0}
                            max={30}
                            value={draft.daysBefore}
                            onChange={(event) =>
                              updateDraft(type, { daysBefore: event.target.value })
                            }
                            aria-invalid={Boolean(fieldErrors[type]?.daysBefore)}
                            aria-describedby={`${type}-daysBefore-error`}
                            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                          />
                          <FieldError
                            id={`${type}-daysBefore-error`}
                            message={fieldErrors[type]?.daysBefore}
                          />
                        </label>
                        <label className="space-y-1 text-xs font-medium">
                          Heure locale
                          <input
                            type="number"
                            min={8}
                            max={19}
                            value={draft.sendHour}
                            onChange={(event) =>
                              updateDraft(type, { sendHour: event.target.value })
                            }
                            aria-invalid={Boolean(fieldErrors[type]?.sendHour)}
                            aria-describedby={`${type}-sendHour-error`}
                            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                          />
                          <FieldError
                            id={`${type}-sendHour-error`}
                            message={fieldErrors[type]?.sendHour}
                          />
                        </label>
                      </>
                    )}
                    <label className="col-span-2 space-y-1 text-xs font-medium">
                      Fuseau horaire
                      <select
                        value={draft.timezone}
                        onChange={(event) => updateDraft(type, { timezone: event.target.value })}
                        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                      >
                        {TIMEZONES.some(([value]) => value === draft.timezone) ? null : (
                          <option value={draft.timezone}>{draft.timezone}</option>
                        )}
                        {TIMEZONES.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                    <span
                      className={cn(
                        'text-xs',
                        dirty ? 'font-medium text-foreground' : 'text-muted-foreground',
                      )}
                    >
                      {dirty
                        ? 'Modifications non enregistrées'
                        : saved
                          ? saved.lastEvaluatedAt
                            ? `Exécutée le ${formatDate(saved.lastEvaluatedAt)}`
                            : 'Jamais exécutée'
                          : 'Pas encore enregistrée'}
                    </span>
                    <Button
                      size="sm"
                      variant={dirty ? 'default' : 'outline'}
                      onClick={() => void saveAutomation(type)}
                      disabled={saving === type}
                      className="transition-all duration-200"
                    >
                      {saving === type ? 'Enregistrement…' : 'Enregistrer'}
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

/** La même chose, avec sa propre lecture : pour la nouvelle page, à la demande. */
export function Automations({
  readOnly,
  onDirtyChange,
}: {
  readOnly?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { get } = useApi();
  const [rules, setRules] = useState<Automation[]>();
  const [error, setError] = useState<unknown>(null);
  const load = useCallback(() => {
    setError(null);
    get<{ data: Automation[] }>('marketing/automations')
      .then(({ data }) => setRules(Array.isArray(data) ? data : []))
      .catch(setError);
  }, [get]);
  useEffect(load, [load]);

  if (error) {
    const lock = featureLockFromError(error);
    return lock ? (
      <FeatureLockCard lock={lock} feature="Messages automatiques" />
    ) : (
      <DataFetchError
        message={`${getErrorMessage(error, 'Impossible de lire vos règles.')} Vos règles enregistrées n’ont pas été modifiées.`}
        onRetry={load}
      />
    );
  }
  if (!rules) return <Skeleton className="h-64" />;
  return (
    <AutomationRules initial={rules} stacked readOnly={readOnly} onDirtyChange={onDirtyChange} />
  );
}
