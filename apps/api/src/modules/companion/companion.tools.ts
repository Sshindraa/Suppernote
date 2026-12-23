/**
 * Outils en lecture seule du Companion. Chaque outil appelle en process le même calcul que l'écran
 * du dashboard et ne renvoie que des agrégats : jamais de nom, téléphone, e-mail ni texte libre client.
 */
import { z } from 'zod';
import { logger } from '../../shared/logger/pino';
import { computeRoi } from '../analytics/roi.service';
import { computeCallStats } from '../calls/call-stats';
import {
  computeDashboardStats,
  computeEmptySlots,
  computeNoShowStats,
} from '../dashboard/dashboard.routes';
import { computeQueryData, queryDataDescription, queryDataParameters } from './query-data';
import { explainChange, explainChangeDescription, explainChangeParameters } from './explain-change';

const DASHBOARD_HREF = '/dashboard';
const SOURCE_HREFS: Record<string, string> = { call_stats: '/dashboard/calls' };
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export const COMPANION_TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'reservation_stats',
      description:
        'Réservations PRISES pendant la période (date de création), appels, couverts, CA estimé. 7d = 7 derniers jours, aujourd’hui compris ; 30d = 30 derniers jours, aujourd’hui compris. conversion_rate = taux de conversion affiché au tableau de bord : appels de la période dont la réservation liée est réelle et encore valable (confirmée, installée ou honorée) / appels reçus de la période ; les réservations de test sont exclues. C’est la source pour toute question de taux de conversion. by_channel = réservations et couverts par canal d’arrivée : phone (téléphone), website (site du restaurant), google, ai (assistants IA : ChatGPT, Perplexity…), team (saisie par l’équipe). C’est la source pour « par où / par quel moyen arrivent les clients ».',
      parameters: {
        type: 'object',
        properties: {
          period: {
            type: 'string',
            enum: ['today', '7d', '30d'],
            description:
              'today : depuis minuit dans le fuseau du restaurant. 7d : 7 derniers jours (défaut). 30d : 30 derniers jours.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'call_stats',
      description:
        'Appels reçus par l’assistant téléphonique Léa : intention, résultat, hors horaires, durée moyenne. 7d = 7 derniers jours, aujourd’hui compris ; 30d = 30 derniers jours, aujourd’hui compris. byOutcome.RESERVED = appels terminés par une réservation, y compris celles annulées depuis ou non honorées. Le tableau de bord compte seulement celles encore valables (reservation_stats.call_reservations) : si vous citez les deux, nommez la différence. afterHours et avgDurationSec portent sur des ensembles différents : avgDurationSec = moyenne de TOUS les appels de la période, jamais des seuls appels hors horaires.',
      parameters: {
        type: 'object',
        properties: {
          period: {
            type: 'string',
            enum: ['today', '7d', '30d'],
            description:
              'today : depuis minuit dans le fuseau du restaurant. 7d : 7 derniers jours (défaut). 30d : 30 derniers jours.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'query_data',
      description: queryDataDescription(),
      parameters: queryDataParameters(),
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'explain_change',
      description: explainChangeDescription(),
      parameters: explainChangeParameters(),
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'upcoming_days',
      description:
        'Les 7 prochains jours : réservations et couverts PRÉVUS par jour, jours sous-réservés (moins de 3 réservations), CA non réalisé ESTIMÉ. revenueAtRisk et avgRevenuePerReservation valent 0 sans historique de 30 jours : ne les citez pas alors.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'no_shows',
      description:
        'Taux de no-show des 90 derniers jours, effet du rappel SMS, CA perdu ESTIMÉ. Avec moins de 20 réservations, ne tirez aucune conclusion ; revenueLost à 0 sans no-show ne se cite pas.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'monthly_roi',
      description:
        'Retour sur investissement d’un mois : réservations, couverts, CA et estimation des commissions qu’une plateforme aurait prises sur les réservations en ligne, coût mensuel Suppernote.',
      parameters: {
        type: 'object',
        properties: {
          month: {
            type: 'string',
            pattern: MONTH_PATTERN.source,
            description: 'Mois au format AAAA-MM.',
          },
        },
        required: ['month'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'draft_campaign',
      description:
        'Brouillon d’une relance ou d’un message à envoyer à des clients, pour l’éditeur de campagne. Rien n’est envoyé. Chaque chiffre doit venir d’un outil de cette conversation ; sinon « [à compléter] ». Aucun nom, aucun destinataire. subject est obligatoire pour un e-mail.',
      parameters: {
        type: 'object',
        properties: {
          channel: { type: 'string', enum: ['SMS', 'EMAIL'] },
          name: {
            type: 'string',
            description: 'Nom interne de la campagne, 80 caractères au plus.',
          },
          objective: {
            type: 'string',
            description: 'Objectif en une phrase, 200 caractères au plus.',
          },
          subject: { type: 'string', description: 'Objet de l’e-mail, 120 caractères au plus.' },
          body: { type: 'string', description: 'Texte du message, 1000 caractères au plus.' },
        },
        required: ['channel', 'name', 'objective', 'body'],
        additionalProperties: false,
      },
    },
  },
];

const PeriodArgs = z.object({ period: z.enum(['today', '7d', '30d']).default('7d') });
const NoArgs = z.object({});
const MonthlyRoiArgs = z.object({ month: z.string().regex(MONTH_PATTERN) });

/** Brouillon de relance pour l'éditeur de campagne : aucun destinataire, aucun nom. */
export const CampaignDraftSchema = z
  .object({
    channel: z.enum(['SMS', 'EMAIL']),
    name: z.string().trim().min(1).max(80),
    objective: z.string().trim().min(1).max(200),
    subject: z.string().trim().min(1).max(120).optional(),
    body: z.string().trim().min(1).max(1000),
  })
  .refine((draft) => draft.channel !== 'EMAIL' || draft.subject !== undefined, {
    message: 'objet requis pour un e-mail',
    path: ['subject'],
  });
export type CampaignDraft = z.infer<typeof CampaignDraftSchema>;

export interface CompanionToolResult {
  content: unknown;
  /** Brouillon valide, à garder seulement si ses chiffres sont dans les données de la réponse. */
  draft?: CampaignDraft;
  /** Présent seulement si l'outil a réussi : l'écran où l'équipe retrouve ces chiffres. */
  source?: { tool: string; href: string };
}

function parseArgs(raw: string): unknown {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return undefined;
  }
}

/**
 * Exécute un appel d'outil. Un argument invalide ou un échec ne lève jamais : le résultat d'erreur
 * repart au modèle, qui peut s'en servir pour répondre. Seul le nom de l'erreur est journalisé.
 */
export async function runCompanionTool(
  name: string,
  rawArgs: string,
  restaurantId: string,
  now: Date = new Date(),
): Promise<CompanionToolResult> {
  const args = parseArgs(rawArgs);
  const invalid = { content: { error: 'invalid_arguments' } };
  let result: Promise<unknown>;

  switch (name) {
    case 'reservation_stats': {
      const parsed = PeriodArgs.safeParse(args);
      if (!parsed.success) return invalid;
      result = computeDashboardStats(restaurantId, parsed.data.period, now);
      break;
    }
    case 'call_stats': {
      const parsed = PeriodArgs.safeParse(args);
      if (!parsed.success) return invalid;
      result = computeCallStats(restaurantId, parsed.data.period, now);
      break;
    }
    case 'query_data': {
      result = computeQueryData(restaurantId, args);
      break;
    }
    case 'explain_change': {
      result = explainChange(restaurantId, args);
      break;
    }
    case 'upcoming_days': {
      if (!NoArgs.safeParse(args).success) return invalid;
      result = computeEmptySlots(restaurantId, now);
      break;
    }
    case 'no_shows': {
      if (!NoArgs.safeParse(args).success) return invalid;
      result = computeNoShowStats(restaurantId, now);
      break;
    }
    case 'monthly_roi': {
      const parsed = MonthlyRoiArgs.safeParse(args);
      if (!parsed.success) return invalid;
      result = computeRoi(restaurantId, parsed.data.month);
      break;
    }
    case 'draft_campaign': {
      const parsed = CampaignDraftSchema.safeParse(args);
      if (!parsed.success) {
        return {
          content: {
            error: 'invalid_draft',
            detail: parsed.error.issues.map((issue) => issue.message).join(' ; '),
          },
        };
      }
      return { content: { saved: true }, draft: parsed.data };
    }
    default:
      return { content: { error: 'unknown_tool' } };
  }

  try {
    return {
      content: await result,
      source: { tool: name, href: SOURCE_HREFS[name] ?? DASHBOARD_HREF },
    };
  } catch (error) {
    logger.warn(
      { tool: name, error: error instanceof Error ? error.name : 'unknown' },
      '[companion] outil en échec',
    );
    return { content: { error: 'tool_failed' } };
  }
}
