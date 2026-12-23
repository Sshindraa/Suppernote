import { expect, test } from '@playwright/test';
import { mockPilotageApi } from './support/pilotage-fixtures';

test('la synthèse du jour tient dans la fenêtre d’un Mac', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1440' || Boolean(process.env.PLAYWRIGHT_BASE_URL));
  await page.setViewportSize({ width: 1440, height: 760 });
  await mockPilotageApi(page, 'pendant-diner');
  await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });

  const today = page.getByRole('region', { name: 'Mon restaurant aujourd’hui' });
  const headline = today.getByText('couverts encore attendus');
  const frise = today.getByRole('heading', { name: 'Arrivées par demi-heure' });
  await expect(headline).toBeVisible();
  await expect(frise).toBeVisible();
  for (const locator of [headline, frise]) {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(760);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});
