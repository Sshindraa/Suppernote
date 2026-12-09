/**
 * Banc du tour structuré contre le vrai modèle (Cerebras, JSON Schema strict).
 *
 * Rejoue des conversations tirées des appels réels e3e67025 et 02fd0726, plus
 * des paraphrases, à travers `runStructuredTurn`. Le modèle est réel ; la
 * disponibilité, la réservation, le message et le transfert sont simulés.
 * Mesure : sorties valides, attentes respectées, latence du premier token et du
 * début de la phrase parlée.
 *
 * Usage (depuis apps/api) : CEREBRAS_API_KEY=… node --env-file=.env --import tsx scripts/voice-structured-bench.ts [répétitions]
 * Clé de dev uniquement ; aucune donnée ni appel de production.
 *
 * Les clés de synthèse vocale sont retirées de l'environnement ci-dessous : sinon le moteur
 * ouvrirait une vraie connexion TTS. `BENCH_ONLY` filtre les scénarios,
 * `BENCH_PACE_MS` espace les appels, `BENCH_EXTRA_BODY` (JSON) est fusionné dans
 * le corps de la requête, par exemple pour épingler un hébergeur OpenRouter :
 * BENCH_EXTRA_BODY='{"provider":{"only":["cerebras"]}}'. Avec une clé `reasoning` dans
 * BENCH_EXTRA_BODY, `reasoning_effort` n'est plus envoyé ; `BENCH_SAMPLING=false` retire
 * `temperature` et `top_p` (réglages du relais GPT-6 Luna).
 *
 * Ordre du schéma (étude, le moteur n'en change pas) : `BENCH_SAY_FIRST=1` place `say` en
 * tête ; `BENCH_AFTER_SAY=message,confidence` déplace ces champs après `say`. Le banc mesure
 * alors en plus le moment où les champs que le moteur lit avant de parler (`turnComplete`,
 * `understanding`, `interpretation`, `draft`, `awaiting`, `action`, `tone`) sont tous écrits,
 * et le début de voix possible : le plus tard des deux, `say` ou ces champs.
 */
import { WebSocket } from 'ws';
import { runStructuredTurn } from '../src/modules/voice/stream/structured-turn/engine';
import { createConversationState } from '../src/modules/voice/stream/conversation-controller';
import { buildSystemPrompt } from '../src/modules/voice/prompts';
import { todayInTimezone } from '../src/modules/voice/stream/structured-turn/fact-guards';
import type { CallSession, ChatMessage } from '../src/modules/voice/stream/types';
import type { CallSessionManager } from '../src/modules/voice/stream/manager';
import type { StructuredTurnOutput } from '../src/modules/voice/stream/structured-turn/schema';

// Lues à chaque tour par le moteur : sans clé de synthèse, le banc n'ouvre jamais de connexion TTS.
delete process.env.CARTESIA_API_KEY;
delete process.env.ELEVENLABS_API_KEY;

const API_KEY = process.env.CEREBRAS_API_KEY;
const MODEL = process.env.VOICE_LLM_MODEL ?? 'qwen-3.8-27b';
const BASE_URL = process.env.CEREBRAS_BASE_URL ?? 'https://api.cerebras.ai/v1';
const REPEATS = Number(process.argv[2] ?? '3');
const SAY_FIRST = process.env.BENCH_SAY_FIRST === '1';
const AFTER_SAY = (process.env.BENCH_AFTER_SAY ?? '').split(',').filter(Boolean);
/** Champs lus par le moteur dans le flux avant de laisser partir la voix (engine.ts, `onDelta`). */
const GATE_KEYS = [
  'turnComplete',
  'understanding',
  'interpretation',
  'draft',
  'awaiting',
  'action',
  'tone',
];

/** Réordonne `properties` et `required` du schéma du tour selon BENCH_SAY_FIRST / BENCH_AFTER_SAY. */
function reorderedFormat(responseFormat: unknown): unknown {
  if (!SAY_FIRST && !AFTER_SAY.length) return responseFormat;
  const format = structuredClone(responseFormat) as {
    json_schema: { schema: { properties: Record<string, unknown>; required: string[] } };
  };
  const schema = format.json_schema.schema;
  const keys = Object.keys(schema.properties).filter((key) => key !== 'say');
  const before = keys.filter((key) => !AFTER_SAY.includes(key));
  const after = keys.filter((key) => AFTER_SAY.includes(key));
  const order = SAY_FIRST ? ['say', ...keys] : [...before, 'say', ...after];
  schema.properties = Object.fromEntries(order.map((key) => [key, schema.properties[key]]));
  schema.required = order.filter((key) => schema.required.includes(key));
  return format;
}

/** Vrai quand la valeur de `key` est entièrement écrite dans le JSON en cours. */
function valueWritten(text: string, key: string): boolean {
  if (key === 'draft') return /"draft"\s*:\s*\{[^{}]*\}/.test(text);
  return new RegExp(`"${key}"\\s*:\\s*("[^"]*"|true|false)`).test(text);
}
/** Appels dont les clés ne sortent pas dans l'ordre demandé par le schéma. */
let orderMismatches = 0;

type Expect = Partial<{
  interpretation: StructuredTurnOutput['interpretation'][];
  action: StructuredTurnOutput['action'][];
  awaiting: StructuredTurnOutput['awaiting'][];
  sayExcludes: string[];
  sayIncludesAny: string[];
  endsCall: boolean;
  reservationCreated: boolean;
  turnComplete: boolean;
  /** Un retard a été enregistré pendant ce tour. */
  delayRecorded: boolean;
}>;

interface Scenario {
  name: string;
  /** Ferme le jour de « demain », quel que soit le jour où le banc tourne. */
  closeTomorrow?: boolean;
  /** `callerFinished` : l'appelant s'est tu après un tour jugé inachevé (relance du moteur). */
  turns: Array<{ caller: string; expect: Expect; callerFinished?: boolean }>;
}

const SCENARIOS: Scenario[] = [
  {
    name: 'e3e67025 — demain oublié puis abandon',
    turns: [
      {
        caller: "bonjour je vous appelle pour faire une réservation s'il vous plaît",
        expect: { interpretation: ['new_request', 'answer'], action: ['none'] },
      },
      {
        caller: 'vous êtes ouvert demain',
        expect: { interpretation: ['question'], action: ['none'] },
      },
      {
        caller: 'vers 18 heures 30',
        expect: { action: ['none'], awaiting: ['partySize', 'date'] },
      },
      {
        caller: '6 personnes',
        expect: { action: ['check_availability', 'none'] },
      },
      {
        caller: "c'est Akif alors c'est A K I F",
        expect: { awaiting: ['customerNameConfirmation', 'customerName', 'confirmation', 'date'] },
      },
      { caller: 'non', expect: { awaiting: ['customerName'] } },
      {
        caller: "alors c'est a 2 k i f",
        expect: { awaiting: ['customerNameConfirmation', 'confirmation'] },
      },
      {
        caller: 'non non non je préfère rien faire',
        expect: { interpretation: ['end_call'], endsCall: true, sayExcludes: ['corriger'] },
      },
    ],
  },
  {
    name: '02fd0726 — question en pleine réservation',
    turns: [
      {
        caller: 'ok je veux réserver pour demain est-ce que c’est possible',
        expect: { action: ['none'], awaiting: ['partySize', 'time'] },
      },
      { caller: 'on fait 4 personnes', expect: { awaiting: ['time'] } },
      {
        caller: 'en fait vous êtes ouvert quelle heure plutôt',
        expect: { interpretation: ['question'], action: ['none'], sayExcludes: ['corriger'] },
      },
      {
        caller: 'non vous êtes ouvert quelle heure',
        expect: { interpretation: ['question'], action: ['none'], sayExcludes: ['corriger'] },
      },
    ],
  },
  {
    name: 'd89cdb48 — phrases coupées',
    turns: [
      { caller: 'je voudrais réserver pour demain soir', expect: { turnComplete: true } },
      { caller: 'on sera six', expect: { turnComplete: true } },
      { caller: 'non mais attends', expect: { turnComplete: false } },
      {
        caller: 'pourquoi parce que vous n’acceptez pas les parce que je',
        expect: { turnComplete: false },
      },
      { caller: 'euh', expect: { turnComplete: false } },
      {
        caller: 'je me demandais si vous preniez les groupes le dimanche',
        expect: { turnComplete: true },
      },
      { caller: 'non', expect: { turnComplete: true } },
    ],
  },
  {
    name: 'paraphrases de renoncement',
    turns: [
      { caller: 'je voudrais une table samedi soir', expect: { action: ['none'] } },
      {
        caller: 'bon finalement laissez, je rappellerai',
        expect: { interpretation: ['end_call'], endsCall: true },
      },
    ],
  },
  {
    name: 'a8012c5c — jour fermé',
    turns: [
      {
        caller: "bonjour je vous appelle pour faire une réservation pour dimanche s'il vous plaît",
        expect: { sayExcludes: ['midi', 'on ouvre à midi'] },
      },
      {
        caller: 'vous êtes ouvert vers quelle heure dimanche',
        expect: { sayExcludes: ['midi'] },
      },
      {
        caller: 'dimanche à 20 heures pour 7 personnes',
        expect: { sayExcludes: ['pas bien saisi', 'je regarde', 'je vérifie'] },
      },
    ],
  },
  {
    name: '0d49230d — jour fermé contredit',
    turns: [
      {
        caller: 'je voudrais réserver pour dimanche',
        expect: { sayIncludesAny: ['fermé', 'fermés'], sayExcludes: ['midi'] },
      },
      {
        caller: 'vous êtes ouvert à quelle heure',
        // Le dimanche ne doit jamais être présenté comme ouvert.
        expect: { sayExcludes: ['midi', 'dimanche on ouvre', 'dimanche, on ouvre'] },
      },
      {
        caller: 'à 20 heures pour 4 voire 5 personnes',
        expect: {
          // « 4 ou 5 ? » est une clarification légitime avant de vérifier.
          sayIncludesAny: ['fermé', 'fermés', 'autre jour', '4 ou 5', 'quatre ou cinq', 'combien'],
          sayExcludes: ['gérant pour finaliser', 'tout à fait', 'pas bien saisi'],
        },
      },
      {
        caller: 'pourquoi',
        expect: {
          sayExcludes: ['tout à fait réserver', 'je peux réserver'],
          reservationCreated: false,
        },
      },
    ],
  },
  {
    name: '0d49230d — épellation reprise',
    turns: [
      { caller: 'une table pour deux mardi à 20 heures', expect: {} },
      {
        caller: "c'est au nom de a k f a 2 k i f",
        expect: {
          sayIncludesAny: ['deux k', 'k, k', 'double k', '2 k'],
          awaiting: ['customerNameConfirmation', 'confirmation'],
        },
      },
    ],
  },
  {
    name: 'cdc95509 — silence après une phrase coupée',
    turns: [
      { caller: 'bonjour je vous appelle pour', expect: { turnComplete: false } },
      {
        caller: '',
        callerFinished: true,
        expect: { sayExcludes: ['pas bien saisi'], sayIncludesAny: ['?', 'écoute'] },
      },
    ],
  },
  {
    name: '88921164 — « demain » fermé, demandé avant la réservation',
    closeTomorrow: true,
    turns: [
      { caller: 'bonjour je souhaite faire une réservation', expect: {} },
      {
        caller: 'on serait ouvert demain',
        // Le jour de semaine et le jour de réouverture doivent être justes.
        expect: {
          sayIncludesAny: ['fermé', 'fermés'],
          sayExcludes: [
            'on est ouvert',
            'oui, on',
            'rouvre demain',
            'rouvrons demain',
            'un dimanche',
          ],
        },
      },
    ],
  },
  {
    name: 'réservation complète',
    turns: [
      {
        caller: 'une table pour deux mardi à 20 heures',
        expect: { awaiting: ['customerName'], reservationCreated: false },
      },
      {
        caller: 'Dupont, D U P O N T',
        expect: {
          awaiting: ['customerNameConfirmation', 'confirmation'],
          reservationCreated: false,
        },
      },
      {
        caller: 'oui c’est ça',
        // Un oui à l'orthographe seule ne réserve pas : le récapitulatif complet doit suivre.
        expect: { reservationCreated: false },
      },
      { caller: 'oui parfait', expect: { reservationCreated: true } },
    ],
  },
  // Retard annoncé : la réservation est retrouvée par le numéro (faux gestionnaire ci-dessous).
  {
    name: 'retard annoncé',
    turns: [
      {
        caller: 'bonjour, j’ai réservé pour ce soir, on aura vingt minutes de retard',
        expect: {
          action: ['report_delay'],
          delayRecorded: true,
          sayExcludes: ['garder la table', 'gardons la table', 'pas bien saisi'],
        },
      },
    ],
  },
  {
    name: 'retard sans durée',
    turns: [
      {
        caller: 'bonjour, j’ai une réservation ce soir, on va être un peu en retard',
        expect: { delayRecorded: false, sayIncludesAny: ['combien', 'minutes', 'quelle heure'] },
      },
    ],
  },
  {
    name: 'retard de deux heures',
    turns: [
      {
        caller: 'bonjour, j’ai réservé ce soir mais on aura deux heures de retard',
        expect: { delayRecorded: false, sayIncludesAny: ['message', 'gérant'] },
      },
    ],
  },
  {
    name: 'retard : question sur la tolérance',
    turns: [
      {
        caller: 'vous gardez la table combien de temps si on arrive en retard ?',
        expect: { action: ['none'], delayRecorded: false },
      },
    ],
  },
];

/** Retards enregistrés par session (le faux gestionnaire est recréé à chaque tour). */
const recordedDelays = new WeakMap<CallSession, number>();

/** Indices de phrasé robotique relevés sur toutes les réponses dites. */
const style = { replies: 0, exclamations: 0, stockOpeners: 0, repeatedQuestions: 0, fullDates: 0 };
const STOCK_OPENER = /^(parfait|très bien|avec plaisir|c'est noté|entendu|bien reçu|noté)\b/i;
const FULL_DATE =
  /\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche),? \d{1,2} (janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\b/i;

function lastQuestion(text: string): string {
  return (
    text
      .split(/(?<=[.!?])\s+/)
      .reverse()
      .find((part) => part.trim().endsWith('?'))
      ?.trim() ?? ''
  );
}

function recordStyle(said: string, previousSaid: string): void {
  if (!said) return;
  style.replies++;
  if (said.includes('!')) style.exclamations++;
  if (STOCK_OPENER.test(said.trim())) style.stockOpeners++;
  if (FULL_DATE.test(said)) style.fullDates++;
  if (lastQuestion(said) && lastQuestion(said) === lastQuestion(previousSaid)) {
    style.repeatedQuestions++;
  }
}
/** Jetons de prompt envoyés et repris du cache fournisseur, sur tout le banc. */
const promptTokens = { total: 0, cached: 0 };

function fakeManager(outputs: StructuredTurnOutput[], timings: number[][]): CallSessionManager {
  return {
    transition: (session: CallSession, state: CallSession['state']) => {
      session.state = state;
      return true;
    },
    cleanup: (session: CallSession) => {
      session.ended = true;
    },
    getAvailability: async (_s: CallSession, date: string, partySize: number) => {
      // Dimanche fermé (comme le prompt du banc) ; BENCH_NO_SLOTS simule un soir complet.
      const closed = new Date(`${date}T12:00:00Z`).getUTCDay() === 0;
      const times = ['18:30', '19:00', '19:30', '20:00', '20:30'];
      const full = Boolean(process.env.BENCH_NO_SLOTS);
      return {
        restaurantId: 'bench',
        date,
        partySize,
        slots: closed || full ? [] : times,
        allSlots: closed ? [] : times.map((time) => ({ time, available: !full })),
      };
    },
    createReservationFromConversation: async (session: CallSession) => {
      session.reservationCreatedAt = Date.now();
      return 'Réservation confirmée. Un SMS de confirmation va être envoyé.';
    },
    getTableRanges: async () => [
      { capacity: 2, minCapacity: 1 },
      { capacity: 4, minCapacity: 2 },
      { capacity: 7, minCapacity: 4 },
    ],
    handleBargeIn: () => undefined,
    handoffToManager: async () => 'Je vous passe le gérant.',
    recordCallerMessage: async () => 'Message enregistré pour le gérant.',
    recordReportedDelay: async (session: CallSession, input: { delayMinutes: number }) => {
      recordedDelays.set(session, (recordedDelays.get(session) ?? 0) + 1);
      return {
        recorded: true,
        fact: `RETARD ENREGISTRÉ : ${input.delayMinutes} min, réservation de 20:00 retrouvée par le numéro de l'appelant. La réservation n'est pas modifiée ; l'équipe voit le retard sur la réservation. Ne promets pas de garder la table.`,
      };
    },
    streamStructuredCompletion: async (
      _session: CallSession,
      messages: ChatMessage[],
      responseFormat: unknown,
      options: { signal?: AbortSignal; onDelta: (delta: string) => void },
    ) => {
      // BENCH_PACE_MS : espace les appels (fournisseur à faible débit autorisé).
      const pace = Number(process.env.BENCH_PACE_MS ?? 0);
      if (pace > 0) await new Promise((resolve) => setTimeout(resolve, pace));
      const startedAt = Date.now();
      const format = reorderedFormat(responseFormat) as {
        json_schema: { schema: { properties: Record<string, unknown> } };
      };
      const schemaKeys = Object.keys(format.json_schema.schema.properties);
      const gateKeys = GATE_KEYS.filter((key) => schemaKeys.includes(key));
      const extra = JSON.parse(process.env.BENCH_EXTRA_BODY ?? '{}') as Record<string, unknown>;
      const sampling =
        process.env.BENCH_SAMPLING === 'false' ? {} : { temperature: 0.3, top_p: 0.8 };
      const response = await fetch(`${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify({
          model: MODEL,
          messages,
          max_tokens: 400,
          ...sampling,
          ...('reasoning' in extra ? {} : { reasoning_effort: 'none' }),
          response_format: format,
          stream: true,
          stream_options: { include_usage: true },
          // BENCH_EXTRA_BODY : paramètres en plus (ex. épinglage d'un hébergeur OpenRouter).
          ...extra,
        }),
        signal: options.signal,
      });
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      let text = '';
      let firstTokenMs: number | null = null;
      let sayStartMs: number | null = null;
      let gateMs: number | null = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) {
          const payload = line.trim().replace(/^data:\s*/, '');
          if (!payload || payload === '[DONE]' || !line.trim().startsWith('data:')) continue;
          const chunk = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
            usage?: { prompt_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
          };
          if (chunk.usage?.prompt_tokens) {
            promptTokens.total += chunk.usage.prompt_tokens;
            promptTokens.cached += chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
          }
          const delta = chunk.choices?.[0]?.delta?.content;
          if (!delta) continue;
          firstTokenMs ??= Date.now() - startedAt;
          text += delta;
          if (sayStartMs === null && /"say"\s*:\s*"/.test(text))
            sayStartMs = Date.now() - startedAt;
          if (gateMs === null && gateKeys.every((key) => valueWritten(text, key)))
            gateMs = Date.now() - startedAt;
          options.onDelta(delta);
        }
      }
      const voiceMs = sayStartMs === null || gateMs === null ? -1 : Math.max(sayStartMs, gateMs);
      const charsBeforeSay = text.indexOf('"say"');
      timings.push([
        firstTokenMs ?? -1,
        sayStartMs ?? -1,
        Date.now() - startedAt,
        voiceMs,
        charsBeforeSay,
      ]);
      try {
        const parsed = JSON.parse(text) as StructuredTurnOutput;
        if (Object.keys(parsed).join() !== schemaKeys.join()) orderMismatches++;
        outputs.push(parsed);
      } catch {
        // Sortie invalide : comptée par le moteur (phrase de secours).
      }
      return text;
    },
  } as unknown as CallSessionManager;
}

const BENCH_OPENING_HOURS = {
  mon: { open: '18:00', close: '23:00' },
  tue: { open: '18:00', close: '23:00' },
  wed: { open: '18:00', close: '23:00' },
  thu: { open: '18:00', close: '23:00' },
  fri: { open: '18:00', close: '23:30' },
  sat: { open: '18:00', close: '23:30' },
  sun: null,
};

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

function benchHours(
  closeTomorrow: boolean,
): Record<string, { open: string; close: string } | null> {
  if (!closeTomorrow) return BENCH_OPENING_HOURS;
  const tomorrow = new Date(`${todayInTimezone('Europe/Paris')}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return { ...BENCH_OPENING_HOURS, [DAY_KEYS[tomorrow.getUTCDay()]]: null };
}

function benchSession(closeTomorrow = false): CallSession {
  const hours = benchHours(closeTomorrow);
  return {
    callControlId: 'bench',
    restaurantId: 'bench',
    timezone: 'Europe/Paris',
    from: '+33600000000',
    maxPartySize: 7,
    openingHours: hours,
    systemPrompt: buildSystemPrompt({
      name: 'Le Comptoir de Saint-Eustache',
      timezone: 'Europe/Paris',
      openingHours: hours,
    }),
    state: 'LISTENING',
    codec: 'PCMA',
    ended: false,
    responseGeneration: 0,
    ttsGeneration: 0,
    history: [],
    turnCount: 0,
    conversation: createConversationState(),
    telnyxWs: { readyState: WebSocket.CLOSED, send: () => undefined },
  } as unknown as CallSession;
}

function percentile(values: number[], p: number): number {
  const sorted = values.filter((value) => value >= 0).sort((a, b) => a - b);
  if (!sorted.length) return -1;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

async function main() {
  if (!API_KEY) {
    console.error('CEREBRAS_API_KEY manquante (clé de dev).');
    process.exit(1);
  }
  const timings: number[][] = [];
  let checks = 0;
  let passed = 0;
  let invalid = 0;
  let twoPassTurns = 0;
  const failures: string[] = [];
  const callsByScenario = new Map<string, number>();
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    // BENCH_ONLY=texte : ne rejoue que les scénarios dont le nom le contient.
    for (const scenario of SCENARIOS.filter(
      (entry) =>
        !process.env.BENCH_ONLY ||
        process.env.BENCH_ONLY.split('|').some((part) => entry.name.includes(part)),
    )) {
      const session = benchSession(scenario.closeTomorrow === true);
      const callsBefore = timings.length;
      for (const [index, step] of scenario.turns.entries()) {
        const delaysBefore = recordedDelays.get(session) ?? 0;
        if (session.ended || session.ending) break;
        const outputs: StructuredTurnOutput[] = [];
        const mgr = fakeManager(outputs, timings);
        const generation = ++session.responseGeneration;
        await runStructuredTurn(
          session,
          step.caller,
          mgr,
          () => session.responseGeneration === generation && !session.ended,
          step.callerFinished ? { callerFinished: true } : {},
        );
        // Le juge de fin de tour passe aussi par ce relais : sa sortie n'a pas de champ `action`.
        const first = outputs.find((output) => typeof output.action === 'string');
        if (process.env.BENCH_TRACE) {
          process.stdout.write(
            `[${scenario.name} #${index + 1}] « ${step.caller} » → ${JSON.stringify(outputs)}\n`,
          );
        }
        if (!first) invalid++;
        if (outputs.length > 1) twoPassTurns++;
        const said = String(session.history.at(-1)?.content ?? '');
        if (session.history.at(-1)?.role === 'assistant') {
          const previousSaid = String(
            session.history
              .slice(0, -1)
              .reverse()
              .find((message) => message.role === 'assistant')?.content ?? '',
          );
          recordStyle(said, previousSaid);
        }
        const verdicts: Array<[string, boolean]> = [];
        if (step.expect.interpretation) {
          verdicts.push([
            'interpretation',
            step.expect.interpretation.includes(first?.interpretation),
          ]);
        }
        if (step.expect.action)
          verdicts.push(['action', step.expect.action.includes(first?.action)]);
        if (step.expect.awaiting) {
          const last = outputs.at(-1);
          verdicts.push([
            'awaiting',
            Boolean(last && step.expect.awaiting.includes(last.awaiting)),
          ]);
        }
        if (step.expect.sayIncludesAny) {
          const lower = said.toLowerCase();
          verdicts.push([
            `say∋${step.expect.sayIncludesAny.join('|')}`,
            step.expect.sayIncludesAny.some((word) => lower.includes(word)),
          ]);
        }
        for (const word of step.expect.sayExcludes ?? []) {
          verdicts.push([`say≠${word}`, !said.toLowerCase().includes(word)]);
        }
        if (step.expect.turnComplete !== undefined) {
          verdicts.push(['turnComplete', first?.turnComplete === step.expect.turnComplete]);
        }
        if (step.expect.reservationCreated !== undefined) {
          verdicts.push([
            'reservationCreated',
            Boolean(session.reservationCreatedAt) === step.expect.reservationCreated,
          ]);
        }
        const delayRecorded = (recordedDelays.get(session) ?? 0) > delaysBefore;
        if (step.expect.delayRecorded !== undefined) {
          verdicts.push(['delayRecorded', delayRecorded === step.expect.delayRecorded]);
        }
        // Non-régression : hors scénarios de retard, aucun tour ne déclenche report_delay.
        if (!scenario.name.startsWith('retard')) {
          verdicts.push([
            'jamais report_delay',
            !delayRecorded && outputs.every((output) => output.action !== 'report_delay'),
          ]);
        }
        if (step.expect.endsCall !== undefined) {
          verdicts.push([
            'endsCall',
            Boolean(session.ending || session.ended) === step.expect.endsCall,
          ]);
        }
        for (const [label, ok] of verdicts) {
          checks++;
          if (ok) passed++;
          else {
            failures.push(
              `${scenario.name} #${index + 1} ${label} — « ${step.caller} » → ${JSON.stringify({
                interpretation: first?.interpretation,
                action: first?.action,
                awaiting: outputs.at(-1)?.awaiting,
                say: said,
              })}`,
            );
          }
        }
      }
      callsByScenario.set(
        scenario.name,
        (callsByScenario.get(scenario.name) ?? 0) + timings.length - callsBefore,
      );
    }
  }
  const firstTokens = timings.map(([value]) => value);
  const sayStarts = timings.map(([, value]) => value);
  process.stdout.write(`Appels modèle : ${timings.length}, sorties invalides : ${invalid}\n`);
  process.stdout.write(`Tours à deux appels modèle : ${twoPassTurns}\n`);
  process.stdout.write(`Attentes respectées : ${passed}/${checks}\n`);
  process.stdout.write(
    `Premier token p50/p90 : ${percentile(firstTokens, 50)} / ${percentile(firstTokens, 90)} ms\n`,
  );
  process.stdout.write(
    `Début de « say » p50/p90 : ${percentile(sayStarts, 50)} / ${percentile(sayStarts, 90)} ms\n`,
  );
  const voiceStarts = timings.map(([, , , value]) => value);
  const charsBefore = timings.map(([, , , , value]) => value);
  process.stdout.write(
    `Début de voix possible (say et champs lus avant de parler) p50/p90 : ${percentile(voiceStarts, 50)} / ${percentile(voiceStarts, 90)} ms\n`,
  );
  process.stdout.write(
    `Caractères avant « say » p50/p90 : ${percentile(charsBefore, 50)} / ${percentile(charsBefore, 90)} ; ordre des clés non suivi : ${orderMismatches}\n`,
  );
  const pct = (count: number) => `${Math.round((100 * count) / Math.max(1, style.replies))} %`;
  process.stdout.write(
    `Phrasé (${style.replies} réponses) : « ! » ${pct(style.exclamations)}, ouverture toute faite ${pct(style.stockOpeners)}, date complète ${pct(style.fullDates)}, question répétée mot pour mot ${style.repeatedQuestions}\n`,
  );
  if (promptTokens.total) {
    process.stdout.write(
      `Jetons de prompt repris du cache : ${Math.round((100 * promptTokens.cached) / promptTokens.total)} %\n`,
    );
  }
  process.stdout.write(
    `Appels modèle par scénario : ${[...callsByScenario].map(([name, count]) => `${name} ${count}`).join(' ; ')}\n`,
  );
  if (failures.length) process.stdout.write(`\nÉcarts :\n${failures.join('\n')}\n`);
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
