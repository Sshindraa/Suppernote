import { describe, expect, it } from 'vitest';
import { assertEmailDocument } from '../../../shared/email/__tests__/assert-email-document';
import { computeOnboardingState, type OnboardingTask } from '../onboarding.service';
import {
  buildReminderEmail,
  buildWelcomeEmail,
  formatFrenchPhoneNumber,
  resolveReminderAction,
  type ReminderAction,
} from '../onboarding-reminder';

const ROOM: OnboardingTask[] = ['restaurant', 'hours', 'floor'];
const PHONE: OnboardingTask[] = ['knowledge', 'phone'];
const ONLINE: OnboardingTask[] = ['connect-identity', 'connect-activation'];

function stateWith(completed: OnboardingTask[], phoneNumber = '+33451221999') {
  const onboardingTasks = Object.fromEntries(
    completed.map((key) => [key, { status: 'completed' as const }]),
  );
  return {
    phoneNumber,
    state: computeOnboardingState({
      name: 'Chez Suppernote',
      phoneNumber,
      onboardingTasks,
    }),
  };
}

const URL_BASE = 'https://suppernote.com';

/** Aucun lien nu : chaque `<a>` porte une couleur explicite, jamais le bleu par défaut du client. */
function expectNoUnstyledLinks(html: string): void {
  const anchors = [...html.matchAll(/<a\b[^>]*>/g)].map((match) => match[0]);
  expect(anchors.length).toBeGreaterThan(0);
  for (const anchor of anchors) expect(anchor).toMatch(/\bcolor\s*:/);
}

describe('resolveReminderAction', () => {
  it('pointe la première étape de la salle qui manque', () => {
    const { state, phoneNumber } = stateWith(['restaurant']);
    expect(resolveReminderAction(state, phoneNumber)).toEqual({ kind: 'room', step: 'hours' });
  });

  it('sans numéro et page en ligne faite, pas de relance : il ne lui reste rien à faire', () => {
    const { state, phoneNumber } = stateWith([...ROOM, ...ONLINE], '+000chez-sokar');
    expect(resolveReminderAction(state, phoneNumber)).toEqual({ kind: 'waiting-number' });
  });

  it('une salle prête sans numéro est relancée sur la seule page en ligne', () => {
    const { state, phoneNumber } = stateWith([...ROOM, ...ONLINE.slice(0, 1)], '+000chez-sokar');
    expect(resolveReminderAction(state, phoneNumber)).toMatchObject({
      kind: 'channels',
      remaining: ['online'],
    });
  });

  it('salle prête et numéro attribué : les deux canaux restent à activer', () => {
    // Le numéro attribué complète tout seul l'étape « phone » mais pas « knowledge ».
    const { state, phoneNumber } = stateWith([...ROOM]);
    expect(resolveReminderAction(state, phoneNumber)).toEqual({
      kind: 'channels',
      remaining: ['phone', 'online'],
      step: null,
    });
  });

  it('un seul canal restant : l’étape à rouvrir est la première non terminée', () => {
    const phoneOnly = stateWith([...ROOM, ...ONLINE]);
    expect(resolveReminderAction(phoneOnly.state, phoneOnly.phoneNumber)).toEqual({
      kind: 'channels',
      remaining: ['phone'],
      step: 'knowledge',
    });
    const onlineOnly = stateWith([...ROOM, ...PHONE, 'connect-identity']);
    expect(resolveReminderAction(onlineOnly.state, onlineOnly.phoneNumber)).toEqual({
      kind: 'channels',
      remaining: ['online'],
      step: 'connect-activation',
    });
  });

  it('les sept tâches terminées : rien à relancer', () => {
    const { state, phoneNumber } = stateWith([...ROOM, ...PHONE, ...ONLINE]);
    expect(resolveReminderAction(state, phoneNumber)).toEqual({ kind: 'complete' });
  });

  it('une étape reportée ne compte pas comme terminée', () => {
    const { state, phoneNumber } = stateWith([...ROOM, ...ONLINE]);
    state.steps.find((step) => step.key === 'knowledge')!.status = 'skipped';
    expect(resolveReminderAction(state, phoneNumber)).toMatchObject({
      kind: 'channels',
      remaining: ['phone'],
    });
  });
});

describe('buildReminderEmail', () => {
  const build = (
    kind: 'stalled' | 'inactive',
    action: Parameters<typeof buildReminderEmail>[0]['action'],
    extra: { restaurantName?: string; assistantPhoneNumber?: string | null } = {},
  ) =>
    buildReminderEmail({
      kind,
      action,
      restaurantName: extra.restaurantName ?? 'Chez Suppernote',
      assistantPhoneNumber: extra.assistantPhoneNumber,
      dashboardUrl: URL_BASE,
    });

  /** Les sept variantes que le worker peut réellement produire. */
  const VARIANTS: Array<{
    label: string;
    kind: 'stalled' | 'inactive';
    action: ReminderAction;
    badge: string;
  }> = [
    {
      label: 'salle · restaurant',
      kind: 'stalled',
      action: { kind: 'room', step: 'restaurant' },
      badge: 'Configuration',
    },
    {
      label: 'salle · horaires',
      kind: 'stalled',
      action: { kind: 'room', step: 'hours' },
      badge: 'Configuration',
    },
    {
      label: 'salle · plan',
      kind: 'stalled',
      action: { kind: 'room', step: 'floor' },
      badge: 'Configuration',
    },
    {
      label: 'deux canaux',
      kind: 'stalled',
      action: { kind: 'channels', remaining: ['phone', 'online'], step: null },
      badge: 'Configuration',
    },
    {
      label: 'canal téléphone',
      kind: 'stalled',
      action: { kind: 'channels', remaining: ['phone'], step: 'knowledge' },
      badge: 'Configuration',
    },
    {
      label: 'canal en ligne',
      kind: 'stalled',
      action: { kind: 'channels', remaining: ['online'], step: 'connect-identity' },
      badge: 'Configuration',
    },
    {
      label: 'assistant inactif',
      kind: 'inactive',
      action: { kind: 'complete' },
      badge: 'Votre espace',
    },
  ];

  it('les sept variantes suivent le document partagé, avec héros, bouton et pied de compte', () => {
    expect(VARIANTS).toHaveLength(7);
    for (const variant of VARIANTS) {
      const email = build(variant.kind, variant.action);
      expect(email, variant.label).not.toBeNull();
      assertEmailDocument(email!.html, variant.label);
      expect(email!.html).toContain(`>${variant.badge}</span>`);
      expect(email!.html).toContain('>Chez Suppernote</p>');
      expect(email!.html).toMatch(
        /<a href="https:\/\/suppernote\.com\/(?:onboarding|dashboard)[^"]*"[^>]*border-radius:999px/,
      );
      expect(email!.html).toContain(
        'Vous recevez cet e-mail parce que vous avez un compte Suppernote',
      );
      expect(email!.html).toContain('Mon espace');
      expectNoUnstyledLinks(email!.html);
    }
  });

  it('relance de la salle : étape suivante et lien vers la reprise', () => {
    const email = build('stalled', { kind: 'room', step: 'hours' })!;
    expect(email.subject).toBe('Chez Suppernote : terminez la configuration de votre salle');
    expect(email.html).toContain('vos horaires de réservation');
    expect(email.html).toContain('href="https://suppernote.com/onboarding"');
    assertEmailDocument(email.html, 'relance salle');
  });

  it('deux canaux restants : renvoie vers l’écran des canaux', () => {
    const email = build('stalled', {
      kind: 'channels',
      remaining: ['phone', 'online'],
      step: null,
    })!;
    expect(email.subject).toBe('Chez Suppernote : il vous reste deux canaux à activer');
    expect(email.html).toContain('le téléphone et la réservation en ligne');
    expect(email.html).toContain('href="https://suppernote.com/onboarding?step=canaux"');
    assertEmailDocument(email.html, 'relance deux canaux');
  });

  it('un canal restant : renvoie vers son étape', () => {
    const email = build('stalled', {
      kind: 'channels',
      remaining: ['online'],
      step: 'connect-identity',
    })!;
    expect(email.subject).toBe('Chez Suppernote : il vous reste un canal à activer');
    expect(email.html).toContain('href="https://suppernote.com/onboarding?step=connect-identity"');
    expect(email.html).not.toContain('le téléphone');
    assertEmailDocument(email.html, 'relance un canal en ligne');
  });

  it('n’envoie rien tant que le restaurateur attend son numéro', () => {
    expect(build('stalled', { kind: 'waiting-number' })).toBeNull();
    expect(build('inactive', { kind: 'waiting-number' })).toBeNull();
  });

  it('parcours terminé : seule la relance « inactive » part, avec le numéro Suppernote', () => {
    expect(build('stalled', { kind: 'complete' })).toBeNull();
    const email = build(
      'inactive',
      { kind: 'complete' },
      { assistantPhoneNumber: '+33451221999' },
    )!;
    expect(email.subject).toBe('Chez Suppernote : entendez votre assistant');
    expect(email.html).toContain('04 51 22 19 99');
    expect(email.html).toContain('href="https://suppernote.com/dashboard"');
    assertEmailDocument(email.html, 'relance assistant inactif');
  });

  it('ne promet plus d’appel, ne cite plus Google Agenda ni « 5 étapes »', () => {
    const emails = [
      build('stalled', { kind: 'room', step: 'floor' }),
      build('stalled', { kind: 'channels', remaining: ['phone'], step: 'knowledge' }),
      build('inactive', { kind: 'complete' }, { assistantPhoneNumber: '+33451221999' }),
    ].map((email) => `${email!.subject} ${email!.html}`);
    for (const text of emails) {
      expect(text).not.toMatch(/dans la minute|on vous appelle|agenda|sur 5|\b5 étapes/i);
      expect(text).not.toMatch(/\btu\b|\btoi\b|\bton\b|\bta\b/i);
    }
  });

  it('échappe le nom du restaurant dans le corps HTML', () => {
    const email = build(
      'stalled',
      { kind: 'room', step: 'restaurant' },
      { restaurantName: '<img src=x onerror=alert(1)> & Fils' },
    )!;
    // Le seul <img> du document est le logo du gabarit : le nom injecté reste du texte échappé.
    expect(email.html).not.toContain('<img src=x');
    expect(email.html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; Fils');
    assertEmailDocument(email.html, 'relance nom échappé');
  });
});

describe('buildWelcomeEmail', () => {
  const welcome = (restaurantName = 'Chez Suppernote') =>
    buildWelcomeEmail({ restaurantName, dashboardUrl: URL_BASE });

  it('annonce l’espace créé avec l’objet et le titre validés', () => {
    const email = welcome();

    expect(email.subject).toBe('Chez Suppernote : bienvenue sur Suppernote');
    expect(email.html).toContain('>Chez Suppernote, votre espace est créé</h1>');
    expect(email.html).toContain(
      'Il reste trois étapes pour que l’assistant réponde à votre place : vos coordonnées, vos horaires, puis votre salle et vos règles de réservation. Comptez une dizaine de minutes.',
    );
    expect(email.html).toContain(
      'Une fois votre salle réglée, votre essai de 14 jours démarre : sans carte bancaire, et vous pouvez l’arrêter quand vous voulez.',
    );
    assertEmailDocument(email.html, 'e-mail de bienvenue');
  });

  it('garde un objet lisible : 70 caractères maximum pour un nom courant', () => {
    const email = welcome('Le Bistrot du Marché');

    expect(email.subject).toBe('Le Bistrot du Marché : bienvenue sur Suppernote');
    expect(email.subject.length).toBeLessThanOrEqual(70);
  });

  it('ne contient qu’un seul bouton, vers la reprise de l’installation', () => {
    const email = welcome();

    const buttons = [...email.html.matchAll(/<a href="([^"]+)"[^>]*border-radius:999px/g)].map(
      (match) => match[1],
    );
    expect(buttons).toEqual(['https://suppernote.com/onboarding']);
    expect(email.html).toContain('Configurer mon restaurant');
  });

  it('n’ajoute ni pixel ni image de tracking, et garde le pied de compte du gabarit', () => {
    const email = welcome();
    const images = [...email.html.matchAll(/<img\b[^>]*>/g)].map((match) => match[0]);

    // Deux logos de marque seulement, jamais une image 1×1 de suivi.
    expect(images).toHaveLength(2);
    for (const image of images) {
      expect(image).toMatch(/\bwidth="(24|36)"/);
      expect(image).toMatch(/\bheight="(24|36)"/);
      expect(image).toMatch(/\balt=/);
    }
    expect(email.html).not.toMatch(
      /\bwidth=["']?1["']?(?![0-9])|\bheight=["']?1["']?(?![0-9])|pixel|track/i,
    );

    // Pied de compte partagé : espace et abonnement, aucun autre appel à l'action.
    expect(email.html).toContain('>Mon espace</a>');
    expect(email.html).toContain('>Gérer mon abonnement</a>');
  });

  it('reste au vouvoiement et n’ajoute aucune autre promesse', () => {
    const email = welcome();
    const text = `${email.subject} ${email.html}`;

    expect(text).toMatch(/\bvous\b/i);
    expect(text).not.toMatch(/\btu\b|\btoi\b|\bton\b|\bta\b/i);
    expect(text).not.toMatch(/gratuit|illimité|meilleur|garanti|sans engagement/i);
    expect(text.match(/carte bancaire/gi)).toHaveLength(1);
  });

  it('échappe le nom du restaurant dans le corps HTML', () => {
    const email = welcome('<img src=x onerror=alert(1)> & Fils');

    // Le seul <img> du document est le logo du gabarit : le nom injecté reste du texte échappé.
    expect(email.html).not.toContain('<img src=x');
    expect(email.html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; Fils');
  });
});

describe('formatFrenchPhoneNumber', () => {
  it('met un numéro français au format national', () => {
    expect(formatFrenchPhoneNumber('+33451221999')).toBe('04 51 22 19 99');
    expect(formatFrenchPhoneNumber('+33102030405')).toBe('01 02 03 04 05');
  });

  it('laisse un autre format tel quel', () => {
    expect(formatFrenchPhoneNumber('+4915112345678')).toBe('+4915112345678');
  });
});
