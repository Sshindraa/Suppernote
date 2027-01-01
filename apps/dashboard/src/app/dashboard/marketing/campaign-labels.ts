/** Explication lisible d'un incident de campagne : le code interne ne dit rien au restaurateur. */
export function campaignErrorLabel(code: string): string {
  const labels: Record<string, string> = {
    MARKETING_QUEUE_ENQUEUE_UNKNOWN: 'Envoi non démarré, vous pouvez réessayer',
    STALE_CLAIM_MANUAL_REVIEW: 'Vérification manuelle en cours',
    LEASE_EXPIRED: 'Envoi interrompu, reprise automatique',
    WORKER_INTERRUPTED: 'Envoi interrompu, reprise automatique',
    AUTOMATION_ALREADY_DISPATCHED: 'Campagne déjà envoyée pour cette règle',
    NO_CONTACT_OR_UNAVAILABLE: 'Aucun destinataire consentant joignable',
    LEGACY_REACTIVATION_AUDIENCE_EMPTY: 'Aucun destinataire consentant joignable',
    PHOTO_RIGHTS: 'Photo non autorisée : ajoutez-la à nouveau, ou envoyez sans elle',
    CARD_CHANGED: 'Votre carte a changé : relisez l’annonce, puis programmez-la à nouveau',
    TARGET_SERVICE_FULL: 'Votre service est complet : les messages restants ne sont pas partis',
    CAMPAIGN_OUTSIDE_HOURS: 'Les campagnes partent entre 8 h et 20 h : relancez dans ce créneau',
    MARKETING_EMAIL_FROM_MISSING: 'L’envoi d’e-mails n’est pas encore ouvert sur votre compte',
    MARKETING_DAILY_BUDGET_EXCEEDED: 'Budget d’e-mails du jour atteint : reprogrammez l’envoi',
    LIEN_HORS_LIGNE: 'Votre page de réservation n’est pas en ligne : remettez-la en ligne',
    REPLY_ADDRESS_UNVERIFIED: 'Confirmez l’adresse de réponse de vos annonces dans les réglages',
  };
  return labels[code] ?? 'Un incident est survenu';
}
