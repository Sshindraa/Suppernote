// Trois défauts du parcours B signalés au lot F. Usage : node prototypes/tests/regressions-b.e2e.cjs
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');

const PORT = 8134,
  BASE = `http://127.0.0.1:${PORT}`;
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });

const fake = (page) =>
  page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 2400;
    c.height = 1800;
    const x = c.getContext('2d');
    x.fillStyle = '#7a553a';
    x.fillRect(0, 0, 2400, 1800);
    x.fillStyle = '#e4e0d6';
    x.beginPath();
    x.arc(1200, 900, 700, 0, 7);
    x.fill();
    let s = 7;
    const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < 2600; i++) {
      x.fillStyle = ['#d6be8c', '#c47828', '#5a7832', '#a06e46'][i % 4];
      x.beginPath();
      x.arc(800 + rnd() * 800, 600 + rnd() * 600, 6 + rnd() * 20, 0, 7);
      x.fill();
    }
    return c.toDataURL('image/jpeg', 0.92).split(',')[1];
  });

(async () => {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'parcours', 'serveur.mjs')], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const open = async (cas) => {
    const page = await (
      await browser.newContext({ viewport: { width: 390, height: 844 } })
    ).newPage();
    await page.goto(`${BASE}/prototypes/photo-d-abord/index.html?cas=${cas}`);
    await page.locator('h1').waitFor();
    await page.setInputFiles('#library', {
      name: 'plat.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(await fake(page), 'base64'),
    });
    await page.waitForFunction(
      () =>
        !['Un instant', 'Qu’avez-vous à montrer ?'].includes(
          document.querySelector('h1').textContent,
        ),
    );
    return page;
  };
  const press = async (page, name) => {
    await page.getByRole('button', { name, exact: true }).click();
    await page.waitForTimeout(350);
  };
  const fromMemory = async (page) => {
    await press(page, 'Photos de la maison (1)');
    await page.locator('.grid button').click();
    await page.waitForTimeout(350);
    await page
      .getByRole('button', { name: /^(Préparer une invitation|Reprendre le brouillon)$/ })
      .click();
    await page.waitForTimeout(350);
  };
  try {
    // 1. La précision modifiée survit à « plus tard » puis à la photothèque.
    let page = await open('sur');
    await press(page, 'Modifier');
    await page.fill('#line', 'Pain de la boulangerie voisine.');
    await press(page, 'Revenir à l’invitation');
    await page.getByRole('button', { name: /plus tard|brouillon/i }).click();
    await page.waitForTimeout(350);
    await fromMemory(page);
    const line = (await page.locator('.invite .note-line').allInnerTexts()).join('');
    check(
      '1. précision modifiée retrouvée',
      line === 'Pain de la boulangerie voisine.',
      `affichée : ${line}`,
    );

    // 2. Un plat reconnu reste « reconnu » tant que personne ne l'a confirmé.
    page = await open('sur');
    await page.getByRole('button', { name: /plus tard/ }).click();
    await page.waitForTimeout(350);
    await fromMemory(page);
    const label = await page.locator('.known small').innerText();
    check('2. aucune confirmation inventée', !/Confirmé/.test(label), label);

    // 3. L'avertissement de sollicitation récente suit la photo, quelle que soit la porte.
    page = await open('deja');
    await press(page, 'Préparer quand même une invitation');
    const warned = () => page.getByText('Une invitation est partie il y a trois jours').count();
    check('3. avertissement après « Préparer quand même »', await warned());
    await press(page, 'Garder pour plus tard');
    await fromMemory(page);
    check('3. avertissement à la reprise depuis la photothèque', await warned());
  } catch (e) {
    check('exécution', false, e.message.split('\n').slice(0, 3).join(' '));
  } finally {
    await browser.close();
    server.kill();
  }
  // eslint-disable-next-line no-console
  for (const r of results)
    // eslint-disable-next-line no-console
    console.log(`${r.ok ? 'ok    ' : 'ÉCHEC '} ${r.name}${r.ok ? '' : ` — ${r.detail}`}`);
  // eslint-disable-next-line no-console
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} réussis`);
  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
})();
