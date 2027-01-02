/**
 * Suppernote Connect — client des routes RGPD publiques (« Gérer mes données »).
 * Opposition : lien e-mail ou code SMS. Effacement : code SMS seulement.
 */

// L'effacement peut attendre 10 s puis tourner 30 s côté API : couper avant afficherait un faux échec.
const TIMEOUT_MS = 45_000;

function apiUrl(path: string): string {
  const base = process.env.NEXT_PUBLIC_API_URL ?? process.env.API_URL ?? 'http://localhost:3001';
  return `${base.replace(/\/+$/, '')}${path}`;
}

/** Erreur API avec son code (`EXPIRED`, `RATE_LIMITED`…), affichée par l'écran. */
export class RgpdApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string | undefined,
  ) {
    super(code ?? `HTTP ${status}`);
  }
}

export async function post<T>(path: string, body: unknown, identityToken?: string): Promise<T> {
  const res = await fetch(apiUrl(path), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(identityToken ? { 'X-Identity-Token': identityToken } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => ({}))) as { code?: string };
  if (!res.ok) throw new RgpdApiError(res.status, data.code);
  return data as T;
}

export function requestOppositionLink(
  subject: string,
  email: string,
  captchaToken?: string,
): Promise<unknown> {
  return post('/api/rgpd/request-verification', {
    subject,
    email,
    intent: 'withdraw_marketing',
    captchaToken,
  });
}

export function confirmOppositionLink(
  token: string,
): Promise<{ verificationToken: string; subject: string }> {
  return post('/api/rgpd/confirm-verification', { intent: 'withdraw_marketing', token });
}

export function requestErasureCode(subject: string, captchaToken?: string): Promise<unknown> {
  return post('/api/rgpd/request-verification', { subject, intent: 'erase', captchaToken });
}

export function confirmErasureCode(
  subject: string,
  code: string,
): Promise<{ verificationToken: string }> {
  return post('/api/rgpd/confirm-verification', { subject, intent: 'erase', code });
}

export function withdrawMarketing(subject: string, identityToken: string): Promise<unknown> {
  return post('/api/rgpd/withdraw-marketing', { subject }, identityToken);
}

export function requestSubscriberLink(email: string, captchaToken?: string): Promise<unknown> {
  return post('/public/subscriber-data/link', { email, captchaToken });
}

export type Subscription = { restaurant: string; since: string; subscribed: boolean };

export function viewSubscriptions(token: string): Promise<{ subscriptions: Subscription[] }> {
  return post('/public/subscriber-data/view', { token });
}

export function exportSubscriptions(token: string): Promise<unknown> {
  return post('/public/subscriber-data/export', { token });
}

export function unsubscribeSubscriptions(token: string): Promise<unknown> {
  return post('/public/subscriber-data/unsubscribe', { token });
}

export function eraseSubscriptions(token: string): Promise<unknown> {
  return post('/public/subscriber-data/erase', { token });
}

export function eraseData(subject: string, identityToken: string): Promise<unknown> {
  return post('/api/rgpd/erase', { subject }, identityToken);
}
