import {
  NEWS_SIGNUP_PROMISE,
  buildMarketingConsentLabel,
  newsSignupConsentLabel,
} from '@suppernote/shared';
import { houseFont, type House } from './news-signup.page';
import type { MarketingChannelCode } from './marketing-permission.service';

const CHANNEL_LABEL: Record<MarketingChannelCode, string> = {
  EMAIL: 'par e-mail',
  SMS: 'par SMS',
  WHATSAPP: 'par WhatsApp',
};

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Avec `house`, la page prend les couleurs du restaurant ; sans lui, une page neutre. */
function page(title: string, body: string, house?: House): string {
  const paper = house ? escapeHtml(house.paper) : '#ffffff';
  const ink = house ? escapeHtml(house.accent) : '#1c2733';
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;padding:40px 24px;background:${paper};color:${ink}}
main{max-width:420px;margin:0 auto}
.house{font:600 28px/1.2 ${house ? houseFont(house) : 'inherit'};padding-bottom:16px;margin-bottom:24px;border-bottom:2px solid ${ink};overflow-wrap:anywhere}
h1{font-size:20px;margin:0 0 12px}
p{line-height:1.55;margin:0 0 16px;overflow-wrap:anywhere}
button{font:600 16px system-ui,sans-serif;width:100%;min-height:52px;background:${ink};color:${paper};border:0;border-radius:999px;cursor:pointer;margin-top:8px}
</style>
</head>
<body>
<main>
${house ? `<p class="house">${escapeHtml(house.name)}</p>` : ''}
${body}
</main>
</body>
</html>`;
}

/** Étape de confirmation : un simple affichage du lien ne désinscrit personne. */
export function renderUnsubscribeConfirmPage(token: string, house?: House): string {
  return page(
    'Désinscription',
    `<h1>Ne plus recevoir ces messages ?</h1>
<p>Confirmez votre désinscription : vous ne recevrez plus de messages promotionnels de ce restaurant sur ce canal.</p>
<form method="post">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<button type="submit">Me désinscrire</button>
</form>`,
    house,
  );
}

export function renderUnsubscribeDonePage(channel: MarketingChannelCode, house?: House): string {
  return page(
    'Désinscription confirmée',
    `<h1>Vous êtes désinscrit</h1>
<p>Vous ne recevrez plus de messages promotionnels de ce restaurant ${CHANNEL_LABEL[channel]}. Vos confirmations de réservation ne sont pas concernées.</p>`,
    house,
  );
}

/** Échec technique : on ne prétend pas que la désinscription est faite, le même lien reste valable. */
export function renderUnsubscribeRetryPage(): string {
  return page(
    'Désinscription non terminée',
    `<h1>Votre désinscription n’a pas pu être terminée</h1>
<p>Un incident technique est survenu. Veuillez réessayer dans quelques instants avec le même lien. Si le problème persiste, répondez au message reçu ou contactez directement le restaurant.</p>`,
  );
}

export function renderUnsubscribeInvalidPage(): string {
  return page(
    'Lien invalide',
    `<h1>Ce lien n’est plus valide</h1>
<p>Il a expiré ou il est incomplet. Répondez au message reçu ou contactez directement le restaurant : votre demande sera traitée.</p>`,
  );
}

/** Case non cochée : rien n'est enregistré tant que le client ne la coche pas et ne valide pas. */
export function renderConsentPage(args: {
  token: string;
  restaurantName: string;
  notice?: string;
}): string {
  return page(
    'Recevoir les offres',
    `<h1>Recevoir les offres par e-mail</h1>
${args.notice ? `<p>${escapeHtml(args.notice)}</p>` : ''}
<form method="post">
<input type="hidden" name="token" value="${escapeHtml(args.token)}">
<p><label><input type="checkbox" name="consent" value="on"> ${escapeHtml(buildMarketingConsentLabel('EMAIL', args.restaurantName))}</label></p>
<button type="submit">Valider</button>
</form>`,
  );
}

export function renderConsentDonePage(
  outcome: 'RECORDED' | 'ALREADY_GRANTED' | 'NOT_RECORDED',
): string {
  if (outcome === 'NOT_RECORDED') {
    return page(
      'Rien n’a été enregistré',
      `<h1>Rien n’a été enregistré</h1>
<p>Votre accord n’a pas pu être pris en compte. Votre réservation n’est pas concernée.</p>`,
    );
  }
  return page(
    'Accord enregistré',
    `<h1>${outcome === 'RECORDED' ? 'Merci' : 'Vous êtes déjà inscrit'}</h1>
<p>Vous recevrez les offres et actualités de ce restaurant par e-mail. Vous pouvez vous désinscrire à tout moment depuis le lien présent dans chaque message. Votre réservation n’est pas concernée.</p>`,
  );
}

/** Confirmation d'une inscription aux nouvelles : l'ouverture du lien n'enregistre rien. */
export function renderNewsConfirmPage(args: { token: string; house: House }): string {
  return page(
    'Confirmer votre inscription',
    `<h1>Confirmer votre inscription ?</h1>
<p>${escapeHtml(newsSignupConsentLabel(args.house.name))} ${escapeHtml(NEWS_SIGNUP_PROMISE)}</p>
<form method="post">
<input type="hidden" name="token" value="${escapeHtml(args.token)}">
<button type="submit">Confirmer</button>
</form>`,
    args.house,
  );
}

export function renderNewsDonePage(house: House): string {
  return page(
    'Inscription confirmée',
    `<h1>C’est noté</h1>
<p>Nous vous écrirons quand il y aura du nouveau. Chaque e-mail contient un lien pour arrêter.</p>`,
    house,
  );
}

export function renderNewsLinkExpiredPage(): string {
  return page(
    'Lien expiré',
    `<h1>Ce lien n’est plus valable</h1>
<p>Inscrivez-vous à nouveau depuis le lien ou le code du restaurant.</p>`,
  );
}

export function renderNewsRetryPage(): string {
  return page(
    'Inscription non terminée',
    `<h1>Votre inscription n’a pas pu être terminée</h1>
<p>Un incident technique est survenu. Réessayez dans quelques instants avec le même lien.</p>`,
  );
}
