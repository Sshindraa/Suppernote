// Régressions E.8 bis, dans un vrai navigateur. Usage : node prototypes/tests/regressions.e2e.cjs
// Demande Playwright (variable PLAYWRIGHT pour indiquer son chemin si besoin).
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');

const PORT = 8131,
  BASE = `http://127.0.0.1:${PORT}`;
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });

/** Assiette de synthèse avec du grain, pour que la netteté soit mesurable. */
const fakePhoto = (page, width, height) =>
  page.evaluate(
    ([w, h]) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const x = c.getContext('2d');
      x.fillStyle = '#7a553a';
      x.fillRect(0, 0, w, h);
      x.fillStyle = '#e4e0d6';
      x.beginPath();
      x.ellipse(w / 2, h / 2, w * 0.42, Math.min(h * 0.4, w * 0.42), 0, 0, 7);
      x.fill();
      let s = 7;
      const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
      const colours = ['#d6be8c', '#c47828', '#5a7832', '#a06e46'];
      for (let i = 0; i < 2600; i++) {
        x.fillStyle = colours[i % 4];
        x.beginPath();
        x.arc(
          w * (0.3 + rnd() * 0.4),
          h / 2 + (rnd() - 0.5) * Math.min(h, w) * 0.4,
          4 + rnd() * w * 0.01,
          0,
          7,
        );
        x.fill();
      }
      return c.toDataURL('image/jpeg', 0.92).split(',')[1];
    },
    [width, height],
  );

async function give(page, width, height) {
  const data = await fakePhoto(page, width, height);
  await page.setInputFiles('#library', {
    name: 'plat.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(data, 'base64'),
  });
  await page.locator('#rights').waitFor({ timeout: 15000 });
}

(async () => {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'parcours', 'serveur.mjs')], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  try {
    const open = async () => {
      const page = await (
        await browser.newContext({ viewport: { width: 390, height: 844 } })
      ).newPage();
      await page.goto(`${BASE}/prototypes/parcours/index.html`);
      await page.locator('h1').waitFor();
      return page;
    };
    const chosen = (page) =>
      page.evaluate(() => {
        for (const key of Object.keys(localStorage)) {
          const asset = JSON.parse(localStorage.getItem(key)).assets?.at(-1);
          if (asset) return asset.choice;
        }
        return null;
      });

    // 1. La version gardée est celle affichée à l'instant du toucher.
    let page = await open();
    await give(page, 2400, 1800);
    await page.getByRole('button', { name: 'Voir l’originale' }).click();
    await page.check('#rights');
    await page.getByRole('button', { name: 'Garder cette photo' }).click();
    await page.locator('.invite img').waitFor();
    check(
      '1. originale affichée puis gardée → originale',
      (await chosen(page)) === 'originale',
      `gardée : ${await chosen(page)}`,
    );

    page = await open();
    await give(page, 2400, 1800);
    await page.getByRole('button', { name: 'Voir l’originale' }).click();
    await page.getByRole('button', { name: 'Voir la version ajustée' }).click();
    await page.check('#rights');
    await page.getByRole('button', { name: 'Garder cette photo' }).click();
    await page.locator('.invite img').waitFor();
    check(
      '1. retour à la version ajustée puis gardée → ajustée',
      (await chosen(page)) === 'corrigee',
      `gardée : ${await chosen(page)}`,
    );

    // 2. Une photo verticale assez grande reste utilisable en story.
    for (const [w, h] of [
      [2160, 3840],
      [3024, 4032],
    ]) {
      page = await open();
      await give(page, w, h);
      await page.check('#rights');
      await page.getByRole('button', { name: 'Garder cette photo' }).click();
      await page.getByRole('button', { name: 'Story', exact: true }).click();
      await page.getByRole('button', { name: /J’ai le droit/ }).click();
      const images = await page.locator('.invite img').count();
      const note = (await page.locator('.note').allInnerTexts()).join(' ');
      check(`2. verticale ${w}×${h} affichée en story`, images === 1, note);
      if (images === 1) {
        const shown = await page.locator('.invite img').evaluate(async (i) => {
          await i.decode();
          return [i.naturalWidth, i.naturalHeight];
        });
        check(
          `2. résolution gardée pour la story (${w}×${h})`,
          Math.max(...shown) >= 1920,
          shown.join('×'),
        );
      }
    }

    // 3. Chaque fait une seule fois dans l'invitation.
    page = await open();
    await page.getByRole('button', { name: 'Continuer sans photo' }).click();
    const body = await page.evaluate(() => {
      const n = document.querySelector('.invite').cloneNode(true);
      n.querySelector('.subject')?.remove();
      return [...n.querySelectorAll('p')].map((p) => p.textContent).join(' | ');
    });
    const count = (re) => (body.match(re) || []).length;
    check(
      '3. jour et service dits une fois',
      count(/jeudi/gi) === 1 && count(/midi/gi) === 1,
      body,
    );
    check('3. plat dit une fois', count(/blanquette/gi) === 1, body);
    check('3. horaires présents, une fois', count(/12 h/g) === 1, body);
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
