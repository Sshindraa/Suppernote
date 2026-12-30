import { buildMarketingConsentLabel } from '@suppernote/shared';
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

function page(title: string, body: string, extraStyle = ''): string {
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;padding:48px 16px;background:#f5f7fa;color:#1c2733}
main{overflow-wrap:anywhere;max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:32px;box-shadow:0 1px 3px rgba(0,0,0,.12)}
h1{font-size:20px;margin:0 0 16px}
p{line-height:1.5;margin:0 0 16px}
button{font:inherit;background:#1c2733;color:#fff;border:0;border-radius:8px;padding:12px 20px;cursor:pointer}
${extraStyle}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
}

/** Étape de confirmation : un simple affichage du lien ne désinscrit personne. */
export function renderUnsubscribeConfirmPage(token: string): string {
  return page(
    'Désinscription',
    `<h1>Ne plus recevoir ces messages ?</h1>
<p>Confirmez votre désinscription : vous ne recevrez plus de messages promotionnels de ce restaurant sur ce canal.</p>
<form method="post">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<button type="submit">Me désinscrire</button>
</form>`,
  );
}

export function renderUnsubscribeDonePage(channel: MarketingChannelCode): string {
  return page(
    'Désinscription confirmée',
    `<h1>Vous êtes désinscrit</h1>
<p>Vous ne recevrez plus de messages promotionnels de ce restaurant ${CHANNEL_LABEL[channel]}. Vos confirmations de réservation ne sont pas concernées.</p>`,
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

const DARK_STYLE =
  '@media (prefers-color-scheme:dark){body{background:#12171d;color:#e8ecf1}main{background:#1b222a}button{background:#e8ecf1;color:#12171d}}\n';

/** Confirmation de l'adresse de réponse : seul le bouton écrit quelque chose. */
export function renderReplyAddressPage(
  link:
    | { status: 'PENDING' | 'CONFIRMED'; restaurantName: string; email: string }
    | { status: 'INVALID' },
  token: string,
): string {
  if (link.status === 'INVALID') {
    return page(
      'Lien plus valable',
      `<h1>Ce lien n’est plus valable</h1>
<p>Il a expiré, a été annulé ou remplacé. Demandez un nouveau lien depuis les réglages de Suppernote.</p>`,
      DARK_STYLE,
    );
  }
  const name = escapeHtml(link.restaurantName);
  const email = escapeHtml(link.email);
  return link.status === 'CONFIRMED'
    ? page(
        'Adresse confirmée',
        `<h1>Adresse confirmée</h1>
<p>Les réponses aux annonces de <strong>${name}</strong> arriveront à <strong>${email}</strong>. Vous pouvez fermer cette page.</p>`,
        DARK_STYLE,
      )
    : page(
        'Confirmer votre adresse',
        `<h1>Confirmer cette adresse ?</h1>
<p>Les clients de <strong>${name}</strong> qui répondront à ses annonces écriront à <strong>${email}</strong>.</p>
<form method="post">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<button type="submit">Confirmer</button>
</form>`,
        DARK_STYLE,
      );
}
