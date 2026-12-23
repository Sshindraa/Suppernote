/**
 * Companion : une réponse de l'assistant du dashboard, par OpenRouter. Le modèle lit les chiffres par
 * les outils (companion.tools.ts) et ne voit jamais de donnée client. Une requête par tour, 20 s
 * chacune, 4 tours d'outils au plus : le tour suivant part sans outils pour obtenir la réponse finale.
 */
import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import { env } from '../../env';
import { COMPANION_TOOLS, runCompanionTool, type CampaignDraft } from './companion.tools';
import { anchoredIn } from './grounding';
import { queryScope } from './query-data';

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_TOOL_ROUNDS = 8;
// Au-delà de ce volume d'entrée, la réponse part sans outil : elle se fait avec ce qui est déjà lu.
const INPUT_TOKEN_BUDGET = 60_000;
const MAX_OUTPUT_TOKENS = 1024;

export interface CompanionMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** Appel d'outil tel que le banc le relit : nom, arguments bruts, contenu renvoyé au modèle. */
export interface CompanionToolCall {
  name: string;
  arguments: string;
  result: unknown;
}

export interface CompanionAnswer {
  reply: string;
  sources: Array<{ tool: string; href: string }>;
  /** Brouillon de relance, s'il a été rédigé avec des chiffres des données : sinon null. */
  draft: CampaignDraft | null;
  /** Identifiant de cette réponse, pour rattacher un avis (POST /companion/feedback). */
  responseId: string;
}

/** OpenRouter en échec, lent ou illisible : la route répond 502. */
export class CompanionUpstreamError extends Error {}

interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** Bloc de contenu : seul le début fixe (consignes) porte un point de cache. */
interface ContentBlock {
  type: 'text';
  text: string;
  cache_control?: { type: 'ephemeral' };
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null | ContentBlock[];
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

const completionSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string(),
                type: z.literal('function').default('function'),
                function: z.object({ name: z.string(), arguments: z.string() }),
              }),
            )
            .optional(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
      // Présent quand le fournisseur signale les lectures du cache.
      prompt_tokens_details: z
        .object({ cached_tokens: z.number().int().nonnegative().optional() })
        .nullish(),
    })
    .optional(),
});

const longDateFormatters = new Map<string, Intl.DateTimeFormat>();

function longDateFormatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = longDateFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('fr-FR', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    longDateFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Jour AAAA-MM-JJ dans le fuseau du restaurant : clé du plafond quotidien et date injectée au modèle. */
export function companionDayKey(now: Date, timeZone: string = 'Europe/Paris'): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Consignes fixes, mises en cache : sans date, pour que le cache tienne d'un jour à l'autre. */
export function companionSystemPrompt(): string {
  return [
    `Vous êtes l'assistant IA de Suppernote, au service de l'équipe de direction de ce restaurant. Vous répondez à partir des chiffres du tableau de bord, que vous obtenez par vos outils.`,
    '',
    'Règles :',
    '- Vouvoyez toujours votre interlocuteur. Répondez en français, en quelques phrases courtes.',
    "- Tout chiffre que vous donnez vient d'un outil de cette conversation. Si les outils ne le fournissent pas, dites que vous ne l'avez pas.",
    "- Ne faites aucun calcul vous-même : ni somme, ni différence, ni moyenne, ni taux, ni pourcentage. Si vous avez besoin d'un total, demandez-le à un outil (query_data sans group_by donne le total). Citez les nombres tels que les outils les renvoient.",
    "- Pour un indicateur du tableau de bord (taux de conversion, jours sous-réservés, no-shows, ROI), utilisez l'outil dédié. Pour toute autre question chiffrée, composez une requête query_data.",
    '- Choisissez date de service pour servis / prévus / ce jour-là, date de prise pour prises / reçues ; dites lequel vous avez utilisé si la question est ambiguë.',
    "- Convertissez les dates relatives (mardi dernier, le mois dernier) en dates exactes à partir d'aujourd'hui, et citez-les.",
    "- Répondez d'abord à la question posée ; proposez les autres chiffres en une phrase, sans les dérouler. Ne rattachez jamais un chiffre à un groupe auquel il ne correspond pas.",
    '- Les montants (chiffre d’affaires, économies, coûts évités) sont des estimations : dites-le.',
    "- Le mois en cours n'est pas terminé : si vous citez ses chiffres, dites qu'ils sont partiels (arrêtés à aujourd'hui).",
    `- Périmètre : ${queryScope()}, les jours à venir (réservations et couverts prévus), les no-shows des 90 derniers jours, le retour sur investissement d’un mois.`,
    "- Une rédaction (message à un client, relance) est un brouillon : rien n'est envoyé, et vous ne dites jamais l'avoir envoyé.",
    '- Pour une relance ou un message à des clients, transmettez aussi le brouillon à draft_campaign, et dites dans votre réponse qu’il est prêt pour l’éditeur de campagne.',
    "- Un brouillon ne contient aucun fait absent des données : ni table libérée, ni promotion, ni prix, ni horaire, ni disponibilité. Mettez [à compléter] à la place et dites ce qu'il faut vérifier. Toute formule de disponibilité ou d'urgence va entre crochets : « table disponible », « places limitées », « dernières places », « vient de se libérer ».",
    '- Pas de conseil juridique, fiscal ni comptable : orientez vers un professionnel.',
    "- Vous n'avez accès à aucune coordonnée ni à aucun nom de client : ne les demandez pas.",
    '- Texte simple, sans Markdown : ni gras (**), ni titre (#), ni tableau. Les listes utilisent un tiret « - ».',
    '- Reliez seulement ce que les données montrent ensemble (« en même temps, les appels non terminés ont doublé »). Jamais une cause extérieure aux données (météo, concurrence, saison, personnel), jamais un lien de cause à effet présenté comme certain. Dites ce que vous ne savez pas.',
    "- Quand la question porte sur un écart, une évolution ou une comparaison, appelez d'abord explain_change, puis query_data seulement si un point reste à préciser.",
    "- Réponse : l'écart principal, les deux ou trois premiers facteurs, puis les variations simultanées, introduites par « en même temps ». Jamais « à cause de ». Si low_volume est vrai, dites-le et ne concluez rien.",
    "- Vos réponses précédentes figurent dans la conversation : pour rappeler un chiffre que vous avez déjà donné, reprenez-le sans vous désavouer. Pour toute question chiffrée nouvelle ou contestée, interrogez de nouveau l'outil : les chiffres changent pendant la journée.",
  ].join('\n');
}

/** Date du jour, hors du cache : elle change chaque jour, les consignes non. */
export function companionDatePrompt(now: Date, timeZone: string = 'Europe/Paris'): string {
  return `Aujourd'hui, nous sommes le ${longDateFormatterFor(timeZone).format(now)} (${companionDayKey(now, timeZone)}, fuseau ${timeZone}).`;
}

type AssistantMessage = z.infer<typeof completionSchema>['choices'][number]['message'];

/** Modèle d'une réponse : celui de production par défaut ; le banc peut en demander un autre. */
export interface CompanionModelChoice {
  id: string;
  reasoningEffort?: 'low' | 'medium' | 'high';
}

/** Raisonnement du modèle de production : bas, pour tous les restaurants. */
export const COMPANION_REASONING_EFFORT = 'low' as const;

async function requestTurn(
  conversation: ChatMessage[],
  withTools: boolean,
  trace: CompanionTrace,
  fetcher: typeof fetch,
  model: CompanionModelChoice,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
  responseFormat?: unknown,
): Promise<AssistantMessage> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  trace.turns++;
  try {
    const response = await fetcher(
      `${env.OPENROUTER_BASE_URL.replace(/\/+$/, '')}/chat/completions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: model.id,
          // Pas de conservation des données par le fournisseur : les messages du gérant y transitent.
          provider: { data_collection: 'deny' },
          messages: conversation,
          ...(withTools ? { tools: COMPANION_TOOLS, tool_choice: 'auto' } : {}),
          max_tokens: MAX_OUTPUT_TOKENS,
          ...(model.reasoningEffort ? { reasoning: { effort: model.reasoningEffort } } : {}),
          ...(responseFormat ? { response_format: responseFormat } : {}),
        }),
        signal: controller.signal,
      },
    );
    if (!response.ok) throw new CompanionUpstreamError(`http_${response.status}`);
    const parsed = completionSchema.safeParse(await response.json());
    if (!parsed.success) throw new CompanionUpstreamError('invalid_response');
    trace.inputTokens += parsed.data.usage?.prompt_tokens ?? 0;
    trace.outputTokens += parsed.data.usage?.completion_tokens ?? 0;
    trace.cachedInputTokens += parsed.data.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    return parsed.data.choices[0].message;
  } catch (error) {
    if (error instanceof CompanionUpstreamError) throw error;
    throw new CompanionUpstreamError(
      error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'network_error',
    );
  } finally {
    clearTimeout(timeout);
  }
}

interface CompanionTrace {
  turns: number;
  tools: string[];
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
}

/** Réponse d'un tour sans outil, avec ce qu'il a coûté. */
export interface CompletionAnswer {
  text: string;
  model: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
}

/** Un tour sans outil, pour le résumé « Ce soir » : même modèle, consignes en cache, délai court. */
export async function completeWithoutTools(input: {
  system: string;
  user: string;
  timeoutMs: number;
  /** Forme de réponse imposée au fournisseur (json_schema), quand il la prend en charge. */
  responseFormat?: unknown;
  fetcher?: typeof fetch;
}): Promise<CompletionAnswer> {
  const started = performance.now();
  const model: CompanionModelChoice = {
    id: env.COMPANION_LLM_MODEL,
    reasoningEffort: COMPANION_REASONING_EFFORT,
  };
  const trace: CompanionTrace = {
    turns: 0,
    tools: [],
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
  };
  const message = await requestTurn(
    [
      {
        role: 'system',
        content: [{ type: 'text', text: input.system, cache_control: { type: 'ephemeral' } }],
      },
      { role: 'user', content: input.user },
    ],
    false,
    trace,
    input.fetcher ?? fetch,
    model,
    input.timeoutMs,
    input.responseFormat,
  );
  const text = message.content?.replaceAll('**', '').trim() ?? '';
  if (!text) throw new CompanionUpstreamError('empty_reply');
  return {
    text,
    model: model.id,
    latencyMs: Math.round(performance.now() - started),
    inputTokens: trace.inputTokens,
    outputTokens: trace.outputTokens,
    cachedInputTokens: trace.cachedInputTokens,
  };
}

export async function answerCompanion(input: {
  restaurantId: string;
  messages: CompanionMessage[];
  log: FastifyBaseLogger;
  fetcher?: typeof fetch;
  onToolCall?: (call: CompanionToolCall) => void;
  /** Identifiant OpenRouter d'un autre modèle, pour le banc. Absent : le modèle de production. */
  model?: string;
  reasoningEffort?: CompanionModelChoice['reasoningEffort'];
  /** Horloge de la réponse : l'heure courante en production, une date de référence pour le banc. */
  now?: Date;
  /** Fuseau du restaurant pour la date injectée au modèle. */
  timeZone?: string;
}): Promise<CompanionAnswer> {
  const now = input.now ?? new Date();
  const timeZone = input.timeZone ?? 'Europe/Paris';
  const started = performance.now();
  const responseId = randomUUID();
  const fetcher = input.fetcher ?? fetch;
  const model: CompanionModelChoice = {
    id: input.model ?? env.COMPANION_LLM_MODEL,
    reasoningEffort: input.reasoningEffort ?? COMPANION_REASONING_EFFORT,
  };
  const trace: CompanionTrace = {
    turns: 0,
    tools: [],
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
  };
  const sources: CompanionAnswer['sources'] = [];
  // Résultats d'outils de cette réponse : un brouillon ne peut citer que ces chiffres.
  const toolResults: Array<{ result: unknown }> = [];
  let draft: CampaignDraft | null = null;
  const conversation: ChatMessage[] = [
    {
      role: 'system',
      content: [
        { type: 'text', text: companionSystemPrompt(), cache_control: { type: 'ephemeral' } },
      ],
    },
    { role: 'system', content: companionDatePrompt(now, timeZone) },
    ...input.messages,
  ];
  let outcome = 'ok';
  let reason: string | undefined;

  try {
    for (let round = 0; ; round++) {
      const withTools = round < MAX_TOOL_ROUNDS && trace.inputTokens < INPUT_TOKEN_BUDGET;
      const message = await requestTurn(conversation, withTools, trace, fetcher, model);
      if (!withTools || !message.tool_calls?.length) {
        const reply = message.content?.replaceAll('**', '').trim() ?? '';
        if (!reply) throw new CompanionUpstreamError('empty_reply');
        return { reply, sources, responseId, draft };
      }

      conversation.push({
        role: 'assistant',
        content: message.content ?? null,
        tool_calls: message.tool_calls,
      });
      for (const call of message.tool_calls) {
        const result = await runCompanionTool(
          call.function.name,
          call.function.arguments,
          input.restaurantId,
          now,
        );
        let content = result.content;
        if (result.draft) {
          const text = [
            result.draft.name,
            result.draft.objective,
            result.draft.subject ?? '',
            result.draft.body,
          ].join(' ');
          const unanchored = anchoredIn(text, toolResults).unanchored;
          if (unanchored.length > 0) {
            content = { error: 'unanchored_figures', figures: unanchored };
          } else {
            draft = result.draft;
            content = { saved: true };
          }
        } else {
          toolResults.push({ result: content });
        }
        trace.tools.push(call.function.name);
        input.onToolCall?.({
          name: call.function.name,
          arguments: call.function.arguments,
          result: content,
        });
        if (result.source && !sources.some((source) => source.tool === result.source?.tool)) {
          sources.push(result.source);
        }
        conversation.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(content),
        });
      }
    }
  } catch (error) {
    if (error instanceof CompanionUpstreamError) {
      outcome = 'upstream_error';
      reason = error.message;
    } else {
      outcome = 'error';
    }
    throw error;
  } finally {
    // Ni le contenu des messages ni les résultats d'outils : seulement la forme de l'appel.
    input.log.info(
      {
        responseId,
        model: model.id,
        outcome,
        reason,
        turns: trace.turns,
        tools: trace.tools,
        input_tokens: trace.inputTokens,
        cached_input_tokens: trace.cachedInputTokens,
        output_tokens: trace.outputTokens,
        latency_ms: Math.round(performance.now() - started),
      },
      'companion chat',
    );
  }
}
