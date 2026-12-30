/** Explication lisible d'un incident de campagne : le code interne ne dit rien au restaurateur. */
export function campaignErrorLabel(code: string | null | undefined, toVerify = 0): string {
  // Ni réussi ni échoué : le fournisseur n'a pas répondu, et rien ne repart seul. Passe avant le code.
  if (toVerify > 1)
    return `${toVerify} messages sont peut-être partis : sans confirmation, ils ne seront pas renvoyés automatiquement.`;
  if (toVerify)
    return '1 message est peut-être parti : sans confirmation, il ne sera pas renvoyé automatiquement.';
  const labels: Record<string, string> = {
    MARKETING_QUEUE_ENQUEUE_UNKNOWN: 'Envoi non démarré, vous pouvez réessayer',
    STALE_CLAIM_MANUAL_REVIEW: 'Envoi sans confirmation : rien n’est renvoyé automatiquement',
    PROVIDER_RESULT_UNKNOWN: 'Envoi sans confirmation : rien n’est renvoyé automatiquement',
    LEASE_EXPIRED: 'Envoi interrompu, reprise automatique',
    WORKER_INTERRUPTED: 'Envoi interrompu, reprise automatique',
    AUTOMATION_ALREADY_DISPATCHED: 'Campagne déjà envoyée pour cette règle',
    NO_CONTACT_OR_UNAVAILABLE: 'Aucun destinataire consentant joignable',
    LEGACY_REACTIVATION_AUDIENCE_EMPTY: 'Aucun destinataire consentant joignable',
    TARGET_SERVICE_FULL: 'Votre service est complet : les messages restants ne sont pas partis',
    CAMPAIGN_OUTSIDE_HOURS: 'Les campagnes partent entre 8 h et 20 h : relancez dans ce créneau',
    MARKETING_EMAIL_FROM_MISSING: 'L’envoi d’e-mails n’est pas encore ouvert sur votre compte',
    MARKETING_DAILY_BUDGET_EXCEEDED: 'Budget d’e-mails du jour atteint : reprogrammez l’envoi',
  };
  return labels[code ?? ''] ?? 'Un incident est survenu';
}
