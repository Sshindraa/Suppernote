import type { MarketingChannel } from './campaigns/new/campaign';

/** Canaux proposés à l’écran. SMS et WhatsApp restent dans le code : les ajouter ici les rouvre. */
const OFFERED: MarketingChannel[] = ['EMAIL'];

/** Les canaux à proposer, sans cacher celui qu’un brouillon ou une règle utilise déjà. */
export const channelChoices = (current: MarketingChannel): MarketingChannel[] => [
  ...new Set([...OFFERED, current]),
];
