import { expect, test, type Locator } from '@playwright/test';

for (const [width, height] of [
  [1440, 900],
  [1180, 820],
  [820, 1180],
  [390, 844],
] as const) {
  test.describe('Fiche CRM ' + width + '×' + height, () => {
    const touch = width < 1440;
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    test('création, correction, restriction et historique', async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop-1440', 'Les quatre dimensions sont définies ici.');
      const press = (control: Locator) => (touch ? control.tap() : control.click());
      const shot = async (name: string) => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        if (process.env.CRM_SHOTS_DIR)
          await page.screenshot({
            path: process.env.CRM_SHOTS_DIR + '/' + width + '-' + name + '.png',
            animations: 'disabled',
          });
      };
      const customer: Record<string, unknown> = {
        id: 'profile',
        crmAccess: 'basic',
        identities: [],
        preferences: [],
        timeline: [],
        canWriteNotes: true,
        updatedAt: '2026-01-01T10:00:00Z',
        timezone: 'Europe/Paris',
        reservations: [
          {
            id: 'meal',
            reservedAt: '2026-12-01T18:30:00Z',
            createdAt: '2026-11-25T10:00:00Z',
            state: 'SEATED',
            status: 'SEATED',
            channel: 'ADMIN',
            partySize: 2,
            tableName: '12',
            specialRequests: 'Près de la fenêtre',
          },
        ],
      };
      await page.route('**/api/proxy/**', async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname.replace('/api/proxy/', '');
        const reply = (json: unknown) => route.fulfill({ json });
        if (path === 'restaurants/sites')
          return reply({
            sites: [
              {
                id: 'demo',
                name: 'Restaurant test',
                siteStatus: 'ACTIVE',
                isPrimary: true,
                role: 'OWNER',
              },
            ],
          });
        if (path.startsWith('companion/'))
          return route.fulfill({ status: 503, json: { error: 'indisponible' } });
        if (path === 'entitlements') return reply({ capabilities: { 'customers.basic': true } });
        if (path === 'customers')
          return reply({ data: customer.name ? [customer] : [], canWriteNotes: true });
        if (path === 'crm/customers' && req.method() === 'POST') {
          const data = req.postDataJSON();
          expect(data).toMatchObject({
            name: 'Lina Test',
            phone: '+33639980001',
            birthDay: 29,
            birthMonth: 2,
            notes: 'Salle',
          });
          expect(data).not.toHaveProperty('marketingOptIn');
          Object.assign(customer, data);
          return reply({ data: { id: 'profile' } });
        }
        if (path === 'crm/customers/profile') {
          if (req.method() === 'PATCH') {
            const data = req.postDataJSON();
            expect(data).toEqual({
              updatedAt: customer.updatedAt,
              name: 'Lina Exemple',
              email: 'lina@example.test',
            });
            Object.assign(customer, { name: data.name, emailNormalized: data.email });
          }
          return reply({ data: customer });
        }
        if (path === 'crm/customers/profile/preferences/dietary_restrictions') {
          const data = { ...req.postDataJSON(), id: 'diet', key: 'dietary_restrictions' };
          customer.preferences = [data];
          return reply({ data });
        }
        return reply({ data: [], items: [], total: 0 });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.goto('/dashboard/customers');
      await press(button('Ajouter un client'));
      const dialog = page.getByRole('dialog');
      const field = (name: string) => dialog.getByLabel(name, { exact: true });
      await field('Prénom').fill('Lina');
      await field('Nom').fill('Test');
      await field('Téléphone').fill('06 39 98 00 01');
      await field('Anniversaire · jour').fill('29');
      await field('Anniversaire · mois').fill('2');
      await field('Notes internes').fill('Salle');
      await shot('creation');
      await press(button('Enregistrer'));
      await expect(page.getByRole('heading', { name: 'Lina Test' })).toBeVisible();
      await press(button('Modifier'));
      await field('Nom').fill('Exemple');
      await field('E-mail').fill('lina@example.test');
      await shot('modification');
      await press(button('Enregistrer'));
      await expect(page.getByRole('heading', { name: 'Lina Exemple' })).toBeVisible();
      await press(page.getByRole('tab', { name: 'Préférences' }));
      await press(button('Ajouter'));
      await press(page.getByLabel('Type de préférence'));
      await press(page.getByRole('option', { name: 'Allergies et régimes alimentaires' }));
      await page.getByLabel('Valeur de la préférence').fill('Végétarien, Allergie au sésame');
      await press(button('Enregistrer'));
      await expect(page.getByText('Alimentation ·')).toBeVisible();
      await press(page.getByRole('tab', { name: 'Activité' }));
      await expect(page.getByRole('link', { name: /Repas du .*19:30/ })).toHaveAttribute(
        'href',
        '/dashboard/reservations?date=2026-12-01&reservation=meal',
      );
      await expect(page.getByText('2 couverts · Table 12 · Équipe')).toBeVisible();
      await expect(page.getByText(/Végétarien, Allergie au sésame/)).toBeVisible();
      await shot('fiche');
    });
  });
}
