import { afterAll, describe, expect, it } from 'vitest';
import { closeApp, getApp } from '../../../test/helpers';
import { isAllowedWithoutSubscription, WITHOUT_SUBSCRIPTION_RULES } from '../subscription-access';

describe('écritures permises sans abonnement', () => {
  afterAll(async () => {
    await closeApp();
  });

  it('chaque règle vise une route qui existe encore', async () => {
    const app = await getApp();
    // Un préfixe « en dessous » n'est pas toujours une route à lui seul : on teste une route réelle.
    const representative: Record<string, string> = {
      '/billing': '/billing/trial',
      '/restaurant/line': '/restaurant/line/verify',
      '/api/rgpd': '/api/rgpd/erase',
      '/restaurants/:id/floor-plan/reservations':
        '/restaurants/:id/floor-plan/reservations/:reservationId/state',
      '/restaurants/:id/gift-cards/:giftCardId/operations':
        '/restaurants/:id/gift-cards/:giftCardId/operations/resend',
    };
    const missing: string[] = [];
    for (const rule of WITHOUT_SUBSCRIPTION_RULES) {
      const url = representative[rule.path] ?? rule.path;
      const methods = (rule.methods ?? ['POST', 'PATCH', 'PUT', 'DELETE', 'GET']) as Array<'GET'>;
      // Les alias `/api/...` de la mise en route n'existent pas tous.
      const candidates = [url, url.replace(/^\/api(?=\/restaurant)/, '')];
      if (!candidates.some((u) => methods.some((method) => app.hasRoute({ method, url: u })))) {
        missing.push(`${methods.join('|')} ${url}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('ferme par défaut toute écriture qui n’est pas listée', () => {
    for (const route of [
      '/reservations',
      '/reservations/staff',
      '/companion/chat',
      '/marketing/campaigns/:id/send',
      '/restaurants/sites',
      '/restaurants/:id/floor-plan/walk-ins',
      '/restaurants/:id/gift-cards',
      '/team/invitations',
      '/une/route/future',
      undefined,
    ]) {
      expect(isAllowedWithoutSubscription('POST', route), String(route)).toBe(false);
    }
    expect(isAllowedWithoutSubscription('GET', '/reservations')).toBe(true);
  });
});
