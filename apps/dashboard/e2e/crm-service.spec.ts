import { expect, test } from '@playwright/test';

for (const [width, height] of [
  [1440, 900],
  [1180, 820],
  [820, 1180],
  [390, 844],
] as const) {
  test.describe(`service ${width}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width !== 1440 });
    test('STAFF réserve, consulte une allergie puis modifie le repas', async ({ page }, info) => {
      test.skip(
        info.project.name !== 'desktop-1440',
        'Dimensions et tactile définis dans ce scénario',
      );
      let meal: Record<string, unknown> | undefined;
      const forbidden: string[] = [];
      await page.route('**/api/proxy/**', (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.replace('/api/proxy/', '');
        const send = (json: unknown) => route.fulfill({ json });
        if (path.startsWith('companion/')) return route.fulfill({ status: 403, json: {} });
        if (path === 'restaurants/sites')
          return send({
            activeSiteId: 'demo',
            sites: [
              {
                id: 'demo',
                name: 'Service démo',
                role: 'STAFF',
                siteStatus: 'ACTIVE',
                isPrimary: true,
                timezone: 'Europe/Paris',
              },
            ],
          });
        if (path === 'restaurants/demo')
          return send({ timezone: 'Europe/Paris', name: 'Service démo' });
        if (path === 'reservations/staff-availability')
          return send({ slots: [{ time: '20:15', available: true, past: false }] });
        if (path === 'reservations/staff') {
          const body = request.postDataJSON();
          meal = {
            ...body,
            id: 'r1',
            reservedAt: body.startsAt,
            status: 'CONFIRMED',
            state: 'CONFIRMED',
            channel: 'ADMIN',
            table: { name: 'T1' },
          };
          return send({ reservationId: 'r1' });
        }
        if (path === 'reservations/r1/staff-modification') {
          Object.assign(meal!, request.postDataJSON());
          return send({ reservationId: 'r1', changed: true });
        }
        if (path === 'v2/reservations/day') return send(meal ? [meal] : []);
        if (path === 'customers/service-cards')
          return send({
            data: [
              {
                reservationId: 'r1',
                badges: [{ kind: 'allergy', label: 'Allergie', detail: 'Allergie aux noix' }],
              },
            ],
          });
        if (path === 'customers/suggestions') forbidden.push(path);
        if (path === 'entitlements') return send({ capabilities: {} });
        return send([]);
      });
      await page.goto('/dashboard/reservations');
      const press = async (locator: ReturnType<typeof page.getByText>) =>
        width === 1440 ? locator.click() : locator.tap();
      const capture = async (name: string) => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
      };
      await press(page.getByRole('button', { name: '+ Réservation' }));
      const dialog = page.getByRole('dialog');
      await press(dialog.getByText('20:15'));
      await dialog.getByLabel('Téléphone').fill('0600000001');
      await dialog.getByLabel('Nom', { exact: true }).fill('Service fictif');
      await dialog.locator('textarea').fill('Allergie aux noix');
      await capture('creation');
      await press(dialog.getByRole('button', { name: 'Enregistrer' }));
      await expect(page.getByText('Allergie aux noix', { exact: true }).first()).toBeVisible();
      await capture('carnet');
      await press(page.getByText('Service fictif', { exact: true }).first());
      await expect(dialog.getByText('Allergie', { exact: true })).toBeVisible();
      await capture('detail');
      await press(dialog.getByRole('button', { name: 'Modifier' }));
      await dialog.getByLabel('Couverts').fill('3');
      await press(dialog.getByRole('button', { name: 'Enregistrer' }));
      await expect(dialog).toBeHidden();
      expect(meal).toMatchObject({
        partySize: 3,
        customerName: 'Service fictif',
        specialRequests: 'Allergie aux noix',
      });
      expect(forbidden).toEqual([]);
    });
  });
}
