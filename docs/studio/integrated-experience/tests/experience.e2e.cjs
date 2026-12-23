// La semaine vécue dans un navigateur. node docs/studio/integrated-experience/tests/experience.e2e.cjs
// (demande Playwright). CAPTURES=1 enregistre les écrans dans captures/.
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const ROOT = join(__dirname, '..');
const PORT = 8142;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.CAPTURES ? join(ROOT, 'captures') : null;

let passed = 0,
  failed = 0;
// eslint-disable-next-line no-console
const check = (ok, label, detail = '') => {
  if (ok) passed++;
  else {
    failed++;
    // eslint-disable-next-line no-console
    console.log(`ÉCHEC  ${label} ${detail}`);
  }
};

(async () => {
  const server = spawn(process.execPath, [join(ROOT, 'serveur.mjs')], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const problems = [];
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });

  const open = async (width, height, scale = 1) => {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: scale,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    context.on('request', (r) => {
      if (
        r.method() !== 'GET' ||
        !(r.url().startsWith(BASE) || r.url().startsWith('blob:') || r.url().startsWith('data:'))
      )
        problems.push(`requête ${r.method()} ${r.url()}`);
    });
    context.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
    await page.goto(`${BASE}/`);
    return page;
  };
  const settle = (page) => page.waitForTimeout(450);
  // Les parcours de proposition se jouent en mode expérimental ; le mode pilote a son propre scénario.
  const at = async (page, house, time, fresh = false, reglages = null) => {
    await page.evaluate(
      ([house, time, fresh, reglages]) => {
        if (fresh) localStorage.clear();
        if (fresh || reglages)
          localStorage.setItem(
            'lotf:reglages',
            JSON.stringify({ mode: 'experimental', releve: 'retard', ...reglages }),
          );
        localStorage.setItem('lotf:clock', JSON.stringify({ house, at: time }));
      },
      [house, time, fresh, reglages],
    );
    await page.reload();
    await settle(page);
  };
  const press = async (page, name, exact = true) => {
    await page.getByRole('button', { name, exact }).first().click();
    await settle(page);
  };
  const h1 = (page) => page.locator('#app h1').innerText();
  const text = (page) => page.locator('#app').innerText();
  const journal = (page) =>
    page.evaluate(() => JSON.parse(localStorage.getItem('lotf:journal') ?? '[]'));
  const photograph = async (page) => {
    await page.evaluate(async () => {
      const { demoPhoto } = await import('/integrated-experience/demo.mjs');
      const data = new DataTransfer();
      data.items.add(new File([await demoPhoto()], 'photo.jpg', { type: 'image/jpeg' }));
      const input = document.querySelector('#camera');
      input.files = data.files;
      input.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(
      () =>
        !document.querySelector('#app h1') ||
        document.querySelector('#app h1').textContent !== 'Un instant',
    );
    await page.waitForTimeout(700);
  };
  const shot = async (page, name) => {
    if (SHOTS) {
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, `${name}.png`) });
    }
  };

  /** Les règles de l'interface, sur l'écran affiché (les créations sont des images du restaurant). */
  const rules = async (page, label) => {
    const r = await page.evaluate(() => {
      const visible = (n) => n.checkVisibility() && !n.closest('.piece');
      const all = [...document.querySelectorAll('main *, dialog[open] *')].filter(visible);
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        h1: all.filter((n) => n.tagName === 'H1').length,
        small: all
          .filter(
            (n) =>
              [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) &&
              parseFloat(getComputedStyle(n).fontSize) < 12,
          )
          .map((n) => n.textContent.slice(0, 30)),
        targets: all
          .filter(
            (n) =>
              ['BUTTON', 'SELECT', 'SUMMARY'].includes(n.tagName) ||
              (n.tagName === 'INPUT' && n.type !== 'checkbox' && n.type !== 'file') ||
              (n.tagName === 'LABEL' && n.querySelector('input')),
          )
          .filter((n) => n.getBoundingClientRect().height < 43.5)
          .map((n) => n.textContent.slice(0, 30)),
        primary: all.filter((n) => n.matches('button.primary') && !n.closest('dialog')).length,
      };
    });
    check(r.overflow <= 0, `${label} : pas de défilement horizontal`, r.overflow);
    check(r.h1 <= 1, `${label} : un seul titre`, r.h1);
    check(r.small.length === 0, `${label} : texte d’au moins 12 px`, r.small);
    check(r.targets.length === 0, `${label} : cibles d’au moins 44 px`, r.targets);
    check(r.primary <= 1, `${label} : une seule action principale`, r.primary);
  };

  const scenario = async (label, run) => {
    try {
      await run();
    } catch (e) {
      check(false, label, e.message.split('\n').slice(0, 6).join(' '));
    }
  };

  const page = await open(390, 844, SHOTS ? 2 : 1);

  await scenario('mardi : préparer, valider, retrouver, prix qui change', async () => {
    await at(page, 'cantine', '2027-01-05T10:00', true);
    check((await h1(page)) === 'Une invitation pour jeudi', 'mardi : la proposition de jeudi');
    await rules(page, 'accueil');
    await shot(page, 'mobile-01-accueil');
    await press(page, 'Préparer l’invitation');
    check(
      (await page.locator('#app .piece img').count()) === 0,
      'sans photo, l’invitation reste complète',
    );
    check(
      (await page.locator('#app .piece').innerText()).includes('16 €'),
      'le prix du moment figure dans la création',
    );
    check(
      (await page.locator('#app .subject').innerText()).includes('Lentilles'.toLowerCase()),
      'l’objet de l’e-mail se lit avant de valider',
    );
    await rules(page, 'relecture');
    await shot(page, 'mobile-02-relecture-cantine');
    await press(page, 'Programmer pour demain à 10 h');
    check(
      (await text(page)).includes('Simulation : rien ne partira.'),
      'validation annoncée comme simulée',
    );
    await page.reload();
    await settle(page);
    check(
      (await text(page)).includes(
        'programmée pour demain à 10 h, seulement si jeudi reste en dessous de son rythme habituel (simulation)',
      ),
      'après fermeture, le travail est là',
      await text(page),
    );
    await at(page, 'cantine', '2027-01-05T16:00');
    check(
      (await h1(page)).endsWith('à revoir') && (await text(page)).includes('17 €'),
      'le changement de prix remonte',
    );
    await rules(page, 'à revoir');
    await shot(page, 'mobile-03-prix-change');
    await press(page, 'Relire l’invitation');
    check(
      (await page.locator('#app .piece').innerText()).includes('17 €'),
      'la composition suit le nouveau prix',
    );
    await press(page, 'Programmer pour demain à 10 h');
    check(
      (await h1(page)) === 'Rien à décider',
      'une fois relue, plus rien à décider',
      await h1(page),
    );
  });

  await scenario('revenir en arrière et changer une décision', async () => {
    await at(page, 'cantine', '2027-01-05T10:00');
    check(
      (await text(page)).includes('programmée pour demain à 10 h'),
      'retour au matin : la première validation est là',
    );
    await page.locator('button.row', { hasText: 'programmée pour demain' }).click();
    await settle(page);
    await press(page, 'Refuser');
    check((await text(page)).includes('Écarté'), 'refus annoncé');
    check(!(await text(page)).includes('programmée pour'), 'la programmation disparaît');
    await at(page, 'cantine', '2027-01-07T11:00');
    check(!(await text(page)).includes('envoyée'), 'plus tard dans la semaine, rien n’est parti');
    await at(page, 'cantine', '2027-01-05T10:00');
    check((await h1(page)) === 'Rien à décider', 'le refus tient');
  });

  await scenario('texte écrit à la main', async () => {
    await at(page, 'cantine', '2027-01-05T10:00', true);
    await press(page, 'Préparer l’invitation');
    await press(page, 'Modifier');
    await rules(page, 'feuille Modifier');
    await shot(page, 'mobile-04-modifier');
    await page.fill('#subject', 'Jeudi, lentilles à 16 €');
    await press(page, 'Enregistrer');
    await press(page, 'Plus tard');
    check((await text(page)).includes('Brouillon gardé'), 'brouillon gardé');
    await at(page, 'cantine', '2027-01-05T16:00');
    await page.locator('button.row', { hasText: 'Brouillon' }).click();
    await settle(page);
    check(
      (await page.getByRole('button', { name: 'Corriger mon texte' }).count()) === 1,
      'le prix périmé bloque la programmation',
    );
    await shot(page, 'mobile-05-texte-perime');
    await press(page, 'Corriger mon texte');
    check(
      (await page.inputValue('#subject')) === 'Jeudi, lentilles à 16 €',
      'le texte du gérant n’est pas réécrit',
    );
    await page.fill('#subject', 'Jeudi, les lentilles');
    await press(page, 'Enregistrer');
    check(
      (await page.getByRole('button', { name: /^Programmer/ }).count()) === 1,
      'corrigé, on peut programmer',
    );
  });

  await scenario('brouillon abandonné et phrase retenue', async () => {
    await at(page, 'carmelo', '2027-01-06T10:00', true);
    await press(page, 'Préparer l’invitation');
    await shot(page, 'mobile-06-carmelo-sans-photo');
    await press(page, 'Modifier');
    await page.fill('#mot', 'La truffe est arrivée.');
    await page.check('#memorise');
    await press(page, 'Enregistrer');
    await page.reload();
    await settle(page);
    check(
      (await page.locator('#app .piece').innerText()).includes('La truffe est arrivée.'),
      'l’écran reprend où il était',
    );
    await press(page, 'Modifier');
    await press(page, 'Abandonner le brouillon');
    check((await text(page)).includes('Brouillon abandonné'), 'abandon annoncé');
    check(
      (await journal(page)).some((e) => e.type === 'preference'),
      'la phrase reste retenue',
    );
    await press(page, 'Préparer l’invitation');
    check(
      (await page.locator('#app .piece').innerText()).includes('La truffe est arrivée.'),
      'et revient dans la proposition suivante',
    );
  });

  await scenario('photo sans intention, puis plat qui revient', async () => {
    await at(page, 'cantine', '2027-01-04T12:40', true);
    await photograph(page);
    check((await h1(page)) === 'Photo gardée', 'aucune communication suggérée', await h1(page));
    await rules(page, 'rien à envoyer');
    await shot(page, 'mobile-07-photo-sans-suite');
    await press(page, 'Terminé');
    await at(page, 'cantine', '2027-01-09T09:00');
    await press(page, 'Photos (1)');
    await rules(page, 'photos');
    await page.locator('.grid button').click();
    await settle(page);
    await rules(page, 'détail photo');
    check((await text(page)).includes('Reconnu, à vérifier.'), 'le plat reste déduit');
    await press(page, 'Préparer une annonce');
    check(
      (await h1(page)) === 'Votre invitation de mercredi' &&
        (await page.locator('#app .piece').innerText()).includes('13 janvier'),
      'la photo ressert pour le 13',
      await h1(page),
    );
    await shot(page, 'mobile-08-plat-qui-revient');
    check((await page.locator('#app .piece img').count()) === 1, 'la photo est dans la création');
    await page.getByRole('button', { name: /^Programmer/ }).click();
    await settle(page);
    check(
      (await page.locator('[role=alert]:visible').count()) === 1,
      'pas de programmation sans confirmer la photo',
    );
    check(!(await journal(page)).some((e) => e.type === 'validation'), 'rien n’est validé');
    await page.check('#rights');
    await page.getByRole('button', { name: /^Programmer/ }).click();
    await settle(page);
    check(
      (await journal(page)).some((e) => e.type === 'photo_dish' && e.certainty === 'confirme'),
      'la case cochée vaut confirmation',
    );
  });

  await scenario('reconnaissance incertaine', async () => {
    await at(page, 'cantine', '2027-01-06T11:45', true);
    await photograph(page);
    check((await h1(page)) === 'Quel plat est-ce ?', 'Studio demande', await h1(page));
    await rules(page, 'question');
    await shot(page, 'mobile-09-question');
    await press(page, 'Soupe de légumes');
    check(
      (await journal(page)).some((e) => e.type === 'photo_dish' && e.certainty === 'confirme'),
      'réponse enregistrée comme confirmée',
    );
  });

  await scenario('droit retiré', async () => {
    await at(page, 'carmelo', '2027-01-05T15:00', true);
    await photograph(page);
    await press(page, 'Terminé').catch(() => {});
    await at(page, 'carmelo', '2027-01-06T10:00');
    await press(page, 'Préparer l’invitation');
    check((await page.locator('#app .piece img').count()) === 1, 'Carmelo avec la photo');
    await shot(page, 'mobile-10-carmelo-photo');
    await page.check('#rights');
    await page.getByRole('button', { name: /^Programmer/ }).click();
    await settle(page);
    await at(page, 'carmelo', '2027-01-06T15:00');
    check(
      (await h1(page)).endsWith('à revoir') && (await text(page)).includes('photo'),
      'le retrait remonte',
    );
    await press(page, 'Relire l’invitation');
    check(
      (await page.locator('#app .piece img').count()) === 0,
      'la photo a disparu de la création',
    );
    check((await text(page)).includes('plus autorisée'), 'et c’est dit');
    await shot(page, 'mobile-11-droit-retire');
  });

  await scenario('lien en panne', async () => {
    await at(page, 'cantine', '2027-01-06T18:00', true);
    check((await h1(page)) === 'La réservation en ligne ne répond plus', 'la panne passe devant');
    check(!(await text(page)).includes('rien ne part'), 'la panne n’est dite qu’une fois');
    await shot(page, 'mobile-12-lien-panne');
    await press(page, 'Préparer une annonce');
    await rules(page, 'préparer une annonce');
    await page.locator('button.row', { hasText: 'Lentilles' }).first().click();
    await settle(page);
    check(
      (await page.getByRole('button', { name: /^Programmer/ }).count()) === 0,
      'aucun e-mail programmable',
    );
    await press(page, 'Voir en publication');
    check(
      (await page.getByRole('button', { name: 'Marquer prête à publier' }).count()) === 1,
      'la publication reste possible',
    );
  });

  await scenario('complet, communication récente, fermeture', async () => {
    await at(page, 'cantine', '2027-01-07T11:00', true);
    await photograph(page);
    check(
      (await text(page)).includes('complet'),
      'jeudi complet, dit simplement',
      await text(page),
    );
    check(
      (await page.getByRole('button', { name: 'Préparer une annonce' }).count()) === 0,
      'pas de forçage sur un service complet',
    );
    await at(page, 'cantine', '2027-01-08T09:00');
    const fermer = page.getByRole('button', { name: /Préparer l’annonce|Fermé mardi/ }).first();
    await fermer.click();
    await settle(page);
    check((await h1(page)) === 'Fermé mardi', 'annonce de fermeture', await h1(page));
    await shot(page, 'mobile-13-fermeture');
    await press(page, 'Story');
    await rules(page, 'story');
    await shot(page, 'mobile-14-story-fermeture');
  });

  const row = (page, part) => page.locator('button.row', { hasText: part }).first();
  const program = async (page) => {
    await page.getByRole('button', { name: /^Programmer/ }).click();
    await settle(page);
  };

  await scenario('jeudi complet : plus de décision, la raison reste', async () => {
    await at(page, 'cantine', '2027-01-05T10:00', true);
    await press(page, 'Préparer l’invitation');
    const terms = await page.locator('.terms').innerText();
    check(
      terms.includes('28 clients') &&
        terms.includes('Envoi seulement si jeudi reste en dessous de son rythme habituel.'),
      'avant de programmer : pour qui et à quelle condition',
      terms,
    );
    await shot(page, 'f1-01-conditions');
    await program(page);
    await at(page, 'cantine', '2027-01-07T11:00');
    check(
      (await page.getByRole('button', { name: 'Relire l’invitation' }).count()) === 0,
      'plus rien à relire',
    );
    check(
      (await text(page)).includes('Jeudi midi est complet. L’invitation n’est pas partie.'),
      'une ligne suffit',
      await text(page),
    );
    await shot(page, 'f1-02-jeudi-complet');
    await row(page, 'Jeudi midi est complet').click();
    await settle(page);
    check(
      (await text(page)).includes('Envoi suspendu mercredi après le changement de prix.'),
      'la raison de mercredi est conservée',
    );
    await rules(page, 'détail d’un envoi retenu');
    await shot(page, 'f1-03-detail');
    await page.reload();
    await settle(page);
    check((await text(page)).includes('Envoi suspendu mercredi'), 'réouverture : même écran');
    await at(page, 'cantine', '2027-01-05T10:00');
    check(
      (await text(page)).includes('programmée pour demain à 10 h'),
      'retour arrière : de nouveau programmée',
    );
    await at(page, 'cantine', '2027-01-07T11:00');
    check(
      (await text(page)).includes('Jeudi midi est complet. L’invitation n’est pas partie.'),
      'et retour à jeudi : même résultat',
    );
  });

  await scenario('même service, deux buts', async () => {
    // Proposition pour combler un retard.
    await at(page, 'cantine', '2027-01-05T16:00', true);
    await press(page, 'Préparer l’invitation');
    await program(page);
    await at(page, 'cantine', '2027-01-06T11:00', false, { releve: 'rythme' });
    check(
      (await text(page)).includes('a retrouvé son rythme habituel. L’invitation n’est pas partie.'),
      'retour au rythme : retenue',
      await text(page),
    );
    await shot(page, 'f1-04-rythme-retrouve');
    await at(page, 'cantine', '2027-01-06T11:00', false, { releve: 'retard' });
    check(
      (await text(page)).includes('envoyée'),
      'retard persistant : partie (simulation)',
      await text(page),
    );
    await at(page, 'cantine', '2027-01-06T11:00', false, { releve: 'absent' });
    check(
      (await text(page)).includes('Il manque le relevé de mercredi à 10 h'),
      'relevé manquant : on dit ce qui manque',
      await text(page),
    );
    check(!(await text(page)).includes('a retrouvé'), 'et on ne conclut pas au rattrapage');
    await shot(page, 'f1-05-releve-manquant');
    // Annonce demandée pour le même jeudi.
    await at(page, 'cantine', '2027-01-05T16:00', true);
    await press(page, 'Préparer une annonce');
    await row(page, 'Lentilles').click();
    await settle(page);
    check(
      !(await page.locator('.terms').innerText()).includes('seulement si'),
      'une annonce demandée n’a pas de condition',
    );
    await program(page);
    await at(page, 'cantine', '2027-01-06T11:00', false, { releve: 'rythme' });
    check(
      (await text(page)).includes('envoyée'),
      'le retour au rythme ne l’annule pas',
      await text(page),
    );
  });

  await scenario('mode pilote', async () => {
    for (const [house, time] of [
      ['cantine', '2027-01-05T10:00'],
      ['carmelo', '2027-01-06T10:00'],
    ]) {
      await at(page, house, time, true, { mode: 'pilote' });
      check(
        (await h1(page)) === 'Rien à décider',
        `${house} pilote : aucune suggestion`,
        await h1(page),
      );
      check(
        (await page.locator('#app select').count()) === 0 &&
          !(await text(page)).match(/invitation pour|observation|pilote/i),
        `${house} pilote : ni « Peut attendre », ni sélecteur`,
        await text(page),
      );
      await rules(page, `${house} accueil pilote`);
      await photograph(page);
      check(
        (await h1(page)) === 'Photo gardée',
        `${house} pilote : la photo ne fait rien apparaître`,
        await h1(page),
      );
      check(
        !(await text(page)).match(/démarre|habitude|invitation est possible/i),
        `${house} pilote : aucun commentaire sur le remplissage`,
        await text(page),
      );
      await press(page, 'Préparer une annonce');
      check(
        (await page.getByRole('button', { name: /^Programmer/ }).count()) === 1,
        `${house} pilote : l’annonce demandée reste possible`,
      );
      check(
        !(await page.locator('.terms').innerText()).includes('seulement si'),
        `${house} pilote : sans condition`,
      );
    }
  });

  for (const [width, height] of [
    [375, 812],
    [390, 844],
  ]) {
    await scenario(`relecture avec photo à ${width}`, async () => {
      const small = await open(width, height, SHOTS ? 2 : 1);
      await at(small, 'carmelo', '2027-01-06T10:00', true, { mode: 'pilote' });
      await photograph(small);
      await press(small, 'Préparer une annonce');
      const box = () =>
        small.evaluate(() => {
          const r = (q) => document.querySelector(q).getBoundingClientRect();
          return {
            dock: r('.dock').top,
            height: r('.dock').height,
            status: r('.source span').bottom,
            check: r('#rights'),
            primaries: document.querySelectorAll('.dock button').length,
          };
        });
      const before = await box();
      check(
        before.status < before.dock,
        `${width} : « à vérifier » se voit avant de valider`,
        JSON.stringify(before),
      );
      check(before.primaries === 1, `${width} : une seule action fixe`, before.primaries);
      check(before.height <= 140, `${width} : la barre fixe reste basse`, before.height);
      await shot(small, `f1-06-relecture-${width}`);
      await small.evaluate(() => scrollTo(0, 2000));
      await small.getByRole('button', { name: /^Programmer/ }).click();
      await small.waitForTimeout(600);
      const after = await box();
      check(
        after.check.top > 0 && after.check.bottom < after.dock,
        `${width} : un oubli ramène à la case`,
        JSON.stringify(after.check),
      );
      check(
        !(await journal(small)).some((e) => e.type === 'validation'),
        `${width} : rien n’est validé sans la case`,
      );
      await small.context().close();
    });
  }

  // Toutes les largeurs : les deux maisons, à l'accueil et en relecture, avec les trois formats.
  for (const [name, width, height] of [
    ['petit', 375, 812],
    ['tablette', 820, 1180],
    ['ordinateur', 1440, 900],
  ]) {
    await scenario(name, async () => {
      const other = await open(width, height, SHOTS ? 2 : 1);
      await at(other, 'cantine', '2027-01-05T10:00', true, { mode: 'pilote' });
      await rules(other, `${name} accueil pilote`);
      await at(other, 'cantine', '2027-01-05T10:00', true);
      await rules(other, `${name} accueil`);
      await shot(other, `${name}-01-accueil`);
      await press(other, 'Préparer l’invitation');
      for (const format of ['Publication', 'Story', 'E-mail']) {
        await press(other, format);
        await rules(other, `${name} ${format}`);
        const fits = await other.evaluate(() => {
          const n = document.querySelector('.piece .native');
          return n.scrollWidth - n.clientWidth <= 1 && n.scrollHeight - n.clientHeight <= 1;
        });
        check(fits, `${name} ${format} : rien de rogné dans la création`);
      }
      await shot(other, `${name}-02-relecture`);
      await at(other, 'carmelo', '2027-01-06T10:00', true);
      await press(other, 'Préparer l’invitation');
      for (const format of ['Publication', 'Story']) {
        await press(other, format);
        const fits = await other.evaluate(() => {
          const n = document.querySelector('.piece .native');
          return n.scrollWidth - n.clientWidth <= 1 && n.scrollHeight - n.clientHeight <= 1;
        });
        check(fits, `${name} Carmelo ${format} : rien de rogné`);
      }
      await shot(other, `${name}-03-carmelo-story`);
      await other.context().close();
    });
  }

  await scenario('banc de simulation', async () => {
    const bench = await open(1440, 900, SHOTS ? 2 : 1);
    await bench.evaluate(() => localStorage.clear());
    await bench.goto(`${BASE}/integrated-experience/banc.html`);
    await settle(bench);
    const phone = bench.frameLocator('#app');
    await bench.getByRole('button', { name: /Mardi matin/ }).click();
    await settle(bench);
    check(
      (await phone.locator('h1').innerText()) === 'Rien à décider',
      'par défaut, le mode pilote ne montre pas la suggestion',
    );
    check(
      (await bench.locator('#unseen').innerText()).includes('en observation'),
      'l’expérimentateur la voit',
    );
    await bench.selectOption('#mode', 'experimental');
    await settle(bench);
    check(
      (await phone.locator('h1').innerText()) === 'Une invitation pour jeudi',
      'le banc règle l’heure de l’écran',
    );
    await phone.getByRole('button', { name: 'Pas pour jeudi' }).click();
    await settle(bench);
    check(
      (await bench.locator('#journal').innerText()).includes('Occasion écartée'),
      'la décision apparaît au banc',
    );
    await bench.locator('#journal button').first().click();
    await settle(bench);
    check(
      (await phone.locator('h1').innerText()) === 'Une invitation pour jeudi',
      'annuler rend la proposition',
    );
    await bench.getByRole('button', { name: /Lundi, pendant le service/ }).click();
    await settle(bench);
    await bench.getByRole('button', { name: /photo de démonstration/ }).click();
    await bench.waitForTimeout(2000);
    check(
      (await phone.locator('h1').innerText()) === 'Photo gardée',
      'photo de démonstration depuis le banc',
    );
    check(
      (await bench.locator('#memory').innerText()).includes('Information déduite'),
      'la mémoire distingue la déduction',
    );
    await bench.evaluate(() => scrollTo(0, 0));
    await shot(bench, 'banc-ordinateur');
    await bench.getByRole('button', { name: 'Tout recommencer' }).click();
    await settle(bench);
    check((await journal(bench)).length === 0, 'tout recommencer vide le journal');
    await bench.context().close();
  });

  await scenario('banc sur un téléphone', async () => {
    const small = await open(375, 812);
    await small.goto(`${BASE}/integrated-experience/banc.html`);
    await settle(small);
    check(
      await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'banc : pas de défilement horizontal à 375',
    );
    await small.context().close();
  });

  check(
    problems.length === 0,
    'aucune erreur, aucune requête externe ni écriture réseau',
    [...new Set(problems)].join(' | '),
  );
  await browser.close();
  server.kill();
  // eslint-disable-next-line no-console
  console.log(`${passed} réussis, ${failed} échoués`);
  process.exit(failed ? 1 : 0);
})();
