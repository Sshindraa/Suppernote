// Parcours « photo d'abord » dans un vrai navigateur. Usage : node prototypes/tests/photo-d-abord.e2e.cjs
// SHOTS=dossier pour enregistrer des captures.
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');

const PORT = 8132,
  BASE = `http://127.0.0.1:${PORT}`;
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });

const fake = (page, width, height, flat) =>
  page.evaluate(
    ([w, h, plain]) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const x = c.getContext('2d');
      x.fillStyle = '#7a553a';
      x.fillRect(0, 0, w, h);
      if (!plain) {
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
      }
      return c.toDataURL('image/jpeg', 0.92).split(',')[1];
    },
    [width, height, flat],
  );

(async () => {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'parcours', 'serveur.mjs')], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errors = [],
    outside = [],
    writes = [],
    layout = [];
  try {
    for (const width of [375, 390]) {
      const open = async (cas) => {
        const page = await (
          await browser.newContext({ viewport: { width, height: width === 375 ? 667 : 844 } })
        ).newPage();
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
        page.on('request', (r) => {
          if (!r.url().startsWith(BASE) && !/^(blob|data):/.test(r.url())) outside.push(r.url());
          if (!['GET', 'HEAD'].includes(r.method())) writes.push(r.url());
        });
        await page.goto(`${BASE}/prototypes/photo-d-abord/index.html?cas=${cas}`);
        await page.locator('h1').waitFor();
        return page;
      };
      const settle = (page) => page.waitForTimeout(350);
      const look = async (page, name) => {
        await settle(page);
        const bad = await page.evaluate(() => {
          const out = [];
          if (document.documentElement.scrollWidth > innerWidth) out.push('débordement horizontal');
          for (const b of document.querySelectorAll('button, a.btn, label.check')) {
            const r = b.getBoundingClientRect();
            if (r.width && r.height < 43.5)
              out.push(`cible ${Math.round(r.height)} px : ${b.textContent}`);
          }
          for (const n of document.querySelectorAll('p, button, h1, h2, small, span, label')) {
            if (n.offsetParent && parseFloat(getComputedStyle(n).fontSize) < 12)
              out.push(`texte < 12 px : ${n.textContent}`);
          }
          if (document.querySelectorAll('h1').length !== 1) out.push('h1');
          return out;
        });
        layout.push(...bad.map((b) => `${width} ${name} : ${b}`));
        if (process.env.SHOTS && width === 390)
          await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
      };
      const give = async (page, w = 3024, h = 4032, flat = false) => {
        const data = await fake(page, w, h, flat);
        await page.setInputFiles('#library', {
          name: 'plat.jpg',
          mimeType: 'image/jpeg',
          buffer: Buffer.from(data, 'base64'),
        });
        await page.waitForFunction(
          () =>
            !['Un instant', 'Qu’avez-vous à montrer ?'].includes(
              document.querySelector('h1').textContent,
            ),
        );
        await settle(page);
      };
      const press = async (page, name, exact = true) => {
        await page.getByRole('button', { name, exact }).click();
        await settle(page);
      };
      const title = (page) => page.locator('h1').innerText();
      const state = (page) =>
        page.evaluate(() => JSON.parse(localStorage.getItem('e8-photo-d-abord')));
      const tag = `${width} `;

      // Plat reconnu : la proposition arrive directement.
      let page = await open('sur');
      await look(page, '1-accueil');
      await give(page);
      check(
        `${tag}reconnu : proposition immédiate`,
        (await title(page)) === 'À annoncer ce midi',
        await title(page),
      );
      await look(page, '2-proposition');
      const size = await page.locator('.invite img').boundingBox();
      check(
        `${tag}photo réellement visible dans l’invitation`,
        size && size.width > 250 && size.height > 120,
        JSON.stringify(size),
      );
      const unread = await page.evaluate(() =>
        ['when', 'dish', 'hours'].filter(
          (k) =>
            document.querySelector('.invite .' + k).getBoundingClientRect().bottom >
            document.querySelector('.dock').getBoundingClientRect().top,
        ),
      );
      check(`${tag}jour, plat et horaires lisibles sans défiler`, !unread.length, unread.join(' '));
      const text = await page.locator('.invite .words').innerText();
      check(
        `${tag}hiérarchie jour, plat, horaires, précision`,
        /^Ce midi\s+Blanquette de volaille\s+Service de 12 h à 14 h\s+Avec un riz pilaf\.\s+Les Tilleuls$/.test(
          text.trim(),
        ),
        text,
      );
      await press(page, 'C’est prêt');
      check(
        `${tag}droits exigés avant de valider`,
        (await title(page)) === 'À annoncer ce midi' && (await page.getByRole('alert').isVisible()),
      );
      await page.check('#rights');
      await press(page, 'C’est prêt');
      check(
        `${tag}invitation complète à valider`,
        (await title(page)) === 'Invitation prête' &&
          (await page.locator('.invite img').count()) === 1,
      );
      await look(page, '3-prete');

      // Version visible, format, précision redondante, reprise après rechargement.
      page = await open('sur');
      await give(page);
      await press(page, 'Voir l’originale');
      check(
        `${tag}originale visible et retenue`,
        (await state(page)).photos[0].version === 'originale',
      );
      await page.reload();
      await page.locator('.invite img').waitFor();
      await settle(page);
      check(
        `${tag}brouillon et version retrouvés au retour`,
        (await state(page)).photos[0].version === 'originale' &&
          (await page.getByRole('button', { name: 'Voir la version ajustée' }).count()) === 1,
      );
      await press(page, 'Modifier');
      await look(page, '4-modifier');
      await page.fill('#line', 'La blanquette de jeudi');
      await press(page, 'Revenir à l’invitation');
      check(
        `${tag}phrase redondante refusée et expliquée`,
        await page.getByText('Cette phrase répète').isVisible(),
      );
      await page.fill('#line', 'Pain de la boulangerie voisine.');
      await press(page, 'Revenir à l’invitation');
      check(
        `${tag}précision utile ajoutée`,
        (await page.locator('.invite .note-line').innerText()) ===
          'Pain de la boulangerie voisine.',
      );
      await page.check('#rights');
      await press(page, 'C’est prêt');
      await press(page, 'Modifier');
      await press(page, 'Modifier');
      await press(page, 'Story');
      check(
        `${tag}story verticale affichée, droit redemandé`,
        (await page.locator('.invite.story img').count()) === 1 &&
          !(await page.locator('#rights').isChecked()),
      );
      await look(page, '5-story');
      await press(page, 'Modifier');
      await press(page, 'Annoncer sans la photo');
      check(
        `${tag}sans photo : texte complet, plus de case`,
        (await page.locator('.invite img').count()) === 0 &&
          (await page.locator('#rights').count()) === 0,
      );

      // Garder pour plus tard, mémoire, réutilisation, suppression.
      page = await open('sur');
      await give(page);
      await press(page, 'Garder pour plus tard');
      check(
        `${tag}gardée pour plus tard, sans brouillon`,
        (await state(page)).draft === null && (await state(page)).photos.length === 1,
      );
      await press(page, 'Photos de la maison (1)');
      await look(page, '6-memoire');
      await page.locator('.grid button').click();
      await settle(page);
      await press(page, 'Préparer une invitation');
      check(`${tag}photo reprise depuis la mémoire`, (await title(page)) === 'À annoncer ce midi');
      await press(page, 'Garder pour plus tard');
      await press(page, 'Photos de la maison (1)');
      await page.locator('.grid button').click();
      await settle(page);
      await press(page, 'Supprimer cette photo');
      await press(page, 'Confirmer la suppression');
      check(`${tag}suppression confirmée`, (await state(page)).photos.length === 0);

      // Doute, inconnu.
      page = await open('doute');
      await give(page);
      check(`${tag}doute : une seule question`, (await title(page)) === 'Quel plat est-ce ?');
      await look(page, '7-doute');
      await press(page, 'Poule au pot');
      check(
        `${tag}doute levé en un geste`,
        (await title(page)) === 'À annoncer ce midi' &&
          /Poule au pot/.test(await page.locator('.invite .dish').innerText()),
      );
      await press(page, 'Ce n’est pas ça');
      await press(page, 'Blanquette de volaille');
      check(
        `${tag}correction du plat`,
        /Blanquette/.test(await page.locator('.invite .dish').innerText()),
      );
      page = await open('inconnu');
      await give(page);
      check(`${tag}non reconnu : on demande`, (await title(page)) === 'Qu’est-ce que c’est ?');
      await look(page, '8-inconnu');
      await press(page, 'La salle ou la cuisine');
      check(
        `${tag}salle : aucune campagne`,
        (await title(page)) === 'Rien à annoncer aujourd’hui' && (await state(page)).draft === null,
      );

      // Rien à annoncer.
      for (const [cas, expected] of [
        ['complet', 'complet'],
        ['absent', 'à la carte'],
        ['deja', 'déjà'],
      ]) {
        page = await open(cas);
        await give(page);
        const note = await page.locator('.note').innerText();
        const s = await state(page);
        check(
          `${tag}${cas} : photo gardée, aucun brouillon`,
          (await title(page)) === 'Rien à annoncer aujourd’hui' &&
            s.draft === null &&
            s.photos.length === 1 &&
            (await page.locator('.invite').count()) === 0,
          note,
        );
        check(
          `${tag}${cas} : passage outre seulement pour la fréquence`,
          (await page
            .getByRole('button', { name: 'Préparer quand même une invitation' })
            .count()) === (cas === 'deja' ? 1 : 0),
        );
        await look(page, `9-rien-${cas}`);
      }
      page = await open('apres');
      await give(page);
      check(
        `${tag}après le service : annonce pour jeudi`,
        (await title(page)) === 'À annoncer pour jeudi midi',
        await title(page),
      );

      // Photo inutilisable.
      page = await open('sur');
      await give(page, 1600, 1200, true);
      check(
        `${tag}floue : reprise, rien en mémoire`,
        (await title(page)) === 'Il vaut mieux la reprendre' &&
          !(await state(page))?.photos?.length,
      );
    }
  } catch (e) {
    check('exécution', false, e.message.split('\n').slice(0, 4).join(' '));
  } finally {
    await browser.close();
    server.kill();
  }
  check('aucune erreur dans la page', !errors.length, errors.join(' | '));
  check(
    'aucune requête externe ni envoi',
    !outside.length && !writes.length,
    [...outside, ...writes].join(' '),
  );
  check(
    '375 et 390 px : pas de débordement, cibles ≥ 44 px, texte ≥ 12 px',
    !layout.length,
    layout.join('\n'),
  );
  // eslint-disable-next-line no-console
  for (const r of results)
    // eslint-disable-next-line no-console
    console.log(`${r.ok ? 'ok    ' : 'ÉCHEC '} ${r.name}${r.ok ? '' : ` — ${r.detail}`}`);
  // eslint-disable-next-line no-console
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} réussis`);
  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
})();
