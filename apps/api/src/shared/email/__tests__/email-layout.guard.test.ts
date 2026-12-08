/**
 * Garde-fou anti-régression du gabarit e-mail Suppernote (v1).
 *
 * Objectif : un nouvel e-mail écrit hors du gabarit partagé
 * (`apps/api/src/shared/email/layout.ts`) fait échouer la CI normale.
 *
 * Ce que ce garde-fou vérifie (analyse statique du source, pas du rendu) :
 *  1. aucun marqueur de rendu legacy (`max-width: 600px`, `max-width: 480px`,
 *     `<div style="font-family: sans-serif`) dans un fichier qui produit ou envoie
 *     du HTML d'e-mail ;
 *  2. un fichier qui construit un document (`const html = \`…\``) et appelle `sendEmail(`
 *     doit importer `emailLayout` — sinon c'est un e-mail hors gabarit ;
 *  3. aucune balise `<img>` sans attribut `alt` dans ces mêmes fichiers.
 *
 * Ce qu'il NE couvre PAS (à assumer explicitement) :
 *  - il ne lit pas le rendu réel : ni `docs/emails/*.html`, ni le rendu produit par
 *    `emailHero`, `emailButton`… ; un e-mail peut donc passer le garde-fou et mal se
 *    comporter à 390 px (le contrôle de rendu reste `render-emails.test.ts` + mesures) ;
 *  - il ne détecte que les motifs legacy connus à ce jour ; un nouveau motif
 *    d'e-mail hors gabarit (autre largeur fixe, autre police en dur) passera tant que
 *    le motif n'est pas ajouté ici ;
 *  - il ne vérifie ni `<!doctype>`, ni le viewport, ni `color-scheme`, ni le nombre de
 *    boutons pilule : ces contrôles sont faits par `assertEmailDocument` dans les tests
 *    de chaque e-mail ;
 *  - les pages HTML servies (désinscription marketing, page de réputation, page de
 *    consentement, réponse RGPD) ne sont pas des e-mails : elles sont hors périmètre,
 *    même si elles contiennent des motifs proches ;
 *  - `modules/analytics/report.service.ts` est exempté à hauteur de deux occurrences
 *    (détail ci-dessous) ; toute occurrence supplémentaire échoue.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { emailLayout } from '../layout';

/** Racine `apps/api/src` (ce fichier vit dans `src/shared/email/__tests__`). */
const API_SRC = resolve(__dirname, '../../..');

const SKIPPED_DIRS = new Set(['__tests__', '__mocks__', 'dist', 'node_modules']);
const SKIPPED_FILE_SUFFIXES = ['.test.ts', '.spec.ts', '.d.ts'];

/** Fichiers qui produisent ou envoient du HTML d'e-mail. */
const EMAIL_SCOPE = /sendEmail\(|emailLayout\b/;

/** Motifs de rendu legacy à proscrire dans un e-mail. */
const LEGACY_MARKERS: Array<{ label: string; regex: RegExp }> = [
  { label: 'max-width: 600px', regex: /max-width:\s*600px/i },
  { label: 'max-width: 480px', regex: /max-width:\s*480px/i },
  { label: '<div style="font-family: sans-serif', regex: /<div style="font-family: sans-serif/i },
];

/** `<img>` sans attribut `alt=` (alt="" reste accepté pour une image décorative). */
const IMG_WITHOUT_ALT = /<img(?![^>]*\balt=)[^>]*>/gi;

/** Affectation d'un template HTML dans le fichier. */
const HTML_TEMPLATE_ASSIGNMENT = /const html = `/;

/**
 * Dette legacy assumée : deux builders de `report.service.ts` restent hors gabarit
 * (journée vide et rapport legacy derrière flag). L'exemption est plafonnée et
 * nominative : une nouvelle occurrence dans ce fichier fait échouer le garde-fou.
 */
const LEGACY_ALLOWLIST: Record<string, { allowed: number; reason: string }> = {
  'modules/analytics/report.service.ts': {
    allowed: 2,
    reason:
      'buildEmptyDayNudgeEmail et buildLegacyReportEmail restent des fragments legacy derrière flag (hors périmètre de la migration t_ef2ade7c)',
  },
};

type EmailSourceFile = { path: string; source: string };

function listTypeScriptFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) listTypeScriptFiles(join(dir, entry.name), acc);
      continue;
    }
    if (!entry.name.endsWith('.ts')) continue;
    if (SKIPPED_FILE_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))) continue;
    acc.push(join(dir, entry.name));
  }
  return acc;
}

function readEmailSources(root: string = API_SRC): EmailSourceFile[] {
  return listTypeScriptFiles(root)
    .map((path) => ({ path: relative(root, path), source: readFileSync(path, 'utf8') }))
    .filter((file) => EMAIL_SCOPE.test(file.source));
}

/** Marqueurs legacy présents dans un source (contrôle unitaire réutilisable). */
function findLegacyMarkers(source: string): string[] {
  return LEGACY_MARKERS.filter((marker) => marker.regex.test(source)).map((marker) => marker.label);
}

/** `<img>` sans `alt=` dans un source (contrôle unitaire réutilisable). */
function findImagesWithoutAlt(source: string): string[] {
  return source.match(IMG_WITHOUT_ALT) ?? [];
}

/** Vrai si le source construit un document HTML et envoie un e-mail sans le gabarit. */
function buildsEmailWithoutLayout(source: string): boolean {
  return (
    HTML_TEMPLATE_ASSIGNMENT.test(source) &&
    source.includes('sendEmail(') &&
    !source.includes('emailLayout')
  );
}

describe('garde-fou gabarit e-mail (emailLayout v1)', () => {
  it('ne laisse aucun marqueur de rendu legacy hors exemption documentée', () => {
    const violations: string[] = [];

    for (const file of readEmailSources()) {
      const markers = findLegacyMarkers(file.source);
      if (markers.length === 0) continue;

      const exemption = LEGACY_ALLOWLIST[file.path];
      if (!exemption) {
        violations.push(`${file.path} : marqueur(s) legacy ${markers.join(', ')}`);
        continue;
      }
      if (markers.length > exemption.allowed) {
        violations.push(
          `${file.path} : ${markers.length} marqueurs legacy alors que l'exemption plafonne à ${exemption.allowed}`,
        );
      }
    }

    expect(violations, `E-mails écrits hors gabarit :\n${violations.join('\n')}`).toEqual([]);
  });

  it('n’expédie aucun e-mail construit à la main sans emailLayout', () => {
    const violations = readEmailSources()
      .filter((file) => buildsEmailWithoutLayout(file.source))
      .map((file) => file.path);

    expect(violations, `E-mails hors gabarit :\n${violations.join('\n')}`).toEqual([]);
  });

  it('donne un alt à chaque image des modules e-mail', () => {
    const violations: string[] = [];

    for (const file of readEmailSources()) {
      for (const tag of findImagesWithoutAlt(file.source)) {
        violations.push(`${file.path} : ${tag.trim().slice(0, 80)}`);
      }
    }

    expect(violations, `Images sans alt :\n${violations.join('\n')}`).toEqual([]);
  });

  it('échoue sur un échantillon legacy fourni en dur', () => {
    const legacyHtml = '<div style="font-family: sans-serif; max-width: 600px">';
    expect(findLegacyMarkers(legacyHtml)).toEqual([
      'max-width: 600px',
      '<div style="font-family: sans-serif',
    ]);

    const legacySource = [
      'const html = `<!doctype html><html><body>Bonjour</body></html>`;',
      'await sendEmail({ to, subject, html });',
    ].join('\n');
    expect(buildsEmailWithoutLayout(legacySource)).toBe(true);
    expect(findImagesWithoutAlt('<img src="https://x/logo.png">')).toHaveLength(1);
  });

  it("passe sur le HTML d'un builder migré", () => {
    const html = emailLayout({
      title: 'Contrôle du garde-fou',
      preheader: 'Aucun envoi réel',
      hero: '',
      body: '<p style="margin:0;font-size:16px">Corps du message</p>',
      footer: { type: 'none' },
    });

    expect(findLegacyMarkers(html)).toEqual([]);
    expect(findImagesWithoutAlt(html)).toEqual([]);
    expect(html).toContain('<!-- suppernote-email-layout:v1 -->');
    expect(html.trim().startsWith('<!doctype html>')).toBe(true);
  });
});
