// « node planche.mjs » : le second jet d'origine avant et après, à 390 et 1440 px.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, RACINE } from './tests/aide.mjs';
import { assembler } from './src/assembler.mjs';
import { MAISON, OFFRE } from './src/exemple.mjs';

const nav = await chromium.launch();
const tmp = path.join(RACINE, 'planche', '.piece.html');
async function vue(largeur, modules) {
  const page = await nav.newPage({ viewport: { width: largeur, height: 900 } });
  await page.goto('file://' + path.join(RACINE, 'gabarits', 'second-jet.html'));
  await page.addScriptTag({ content: assembler(modules) });
  const { objet } = await page.evaluate((o) => window.Studio.composer(document, o), {
    offre: OFFRE,
    maison: MAISON,
  });
  await page.evaluate((o) => {
    document.querySelectorAll('body > script').forEach((s) => s.remove());
    const t = document.createElement('div');
    t.style.cssText =
      'max-width:600px;margin:0 auto;padding:12px 14px;background:#fff;color:#111;font:700 15px/1.4 Karla,sans-serif;text-align:left';
    t.textContent = 'Objet : ' + o;
    document.body.prepend(t);
  }, objet);
  await page.evaluate(() => document.fonts.ready);
  const image = await page.screenshot({ fullPage: true });
  await page.close();
  return image.toString('base64');
}
for (const largeur of [390, 1440]) {
  const [avant, apres] = [
    await vue(largeur, ['brouillons.bundle.mjs', 'ancien.mjs']),
    await vue(largeur, ['brouillons.bundle.mjs', 'faits.mjs', 'redaction.mjs', 'composer.mjs']),
  ];
  const l = largeur === 390 ? 390 : 720;
  fs.writeFileSync(
    tmp,
    `<body style="margin:0;padding:14px;background:#777;display:flex;gap:14px;align-items:flex-start;width:max-content;font:700 18px system-ui;color:#fff">
<figure style="margin:0"><figcaption style="padding:0 0 8px">Avant · ${largeur} px</figcaption><img width="${l}" src="data:image/png;base64,${avant}"></figure>
<figure style="margin:0"><figcaption style="padding:0 0 8px">Après · ${largeur} px</figcaption><img width="${l}" src="data:image/png;base64,${apres}"></figure></body>`,
  );
  const page = await nav.newPage({ viewport: { width: 2 * l + 42, height: 400 } });
  await page.goto('file://' + tmp);
  await page.screenshot({
    path: path.join(RACINE, 'planche', `avant-apres-${largeur}.png`),
    fullPage: true,
  });
  await page.close();
}
fs.unlinkSync(tmp);
await nav.close();
// eslint-disable-next-line no-console
console.log('planche/avant-apres-390.png et -1440.png');
