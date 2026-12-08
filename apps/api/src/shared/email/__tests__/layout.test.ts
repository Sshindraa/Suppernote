import { describe, expect, it, vi } from 'vitest';
import { BRAND_SLOGAN, BRAND_TITLE } from '@suppernote/shared';
import {
  EMAIL_COLORS,
  EMAIL_FONT,
  emailButton,
  emailHero,
  emailKeyValueTable,
  emailLayout,
  emailMutedParagraph,
  emailNote,
  emailParagraph,
  emailSectionLabel,
  emailStatPanel,
  escapeHtml,
} from '../layout';
import { assertEmailDocument } from './assert-email-document';

const logoUrl = 'https://suppernote.com/apple-touch-icon.png';
const validEmailDocument = `<!doctype html>
<html lang="fr">
<!-- suppernote-email-layout:v1 -->
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>Fixture</title></head>
<body><table width="100%" style="max-width:560px"><tr><td style="font-size:0;line-height:0"></td></tr></table><img src="logo.png" alt=""></body>
</html>`;

function baseLayout(footer: Parameters<typeof emailLayout>[0]['footer']) {
  return emailLayout({
    title: 'Titre de test',
    preheader: 'Aperçu de test',
    hero: emailHero({
      logoUrl,
      badge: 'Réservation confirmée',
      eyebrow: 'Chez Suppernote',
      title: 'Votre table est confirmée',
      lead: 'Votre réservation est confirmée.',
    }),
    body: emailParagraph('Le contenu du message.'),
    footer,
    logoUrl,
  });
}

describe('assertEmailDocument', () => {
  it('accepts fluid widths, an allowed max-width, and a spacer cell', () => {
    expect(() => assertEmailDocument(validEmailDocument, 'valid fixture')).not.toThrow();
  });

  it('rejects missing document metadata and a misplaced inheritance marker', () => {
    expect(() =>
      assertEmailDocument(
        validEmailDocument.replace('<meta charset="utf-8">', ''),
        'missing charset',
      ),
    ).toThrow('charset');
    expect(() =>
      assertEmailDocument(
        validEmailDocument.replace('<title>Fixture</title>', ''),
        'missing title',
      ),
    ).toThrow('title');
    const misplacedMarker = validEmailDocument
      .replace('<html lang="fr">\n<!-- suppernote-email-layout:v1 -->', '<html lang="fr">')
      .replace('</head>', '<!-- suppernote-email-layout:v1 --></head>');
    expect(() => assertEmailDocument(misplacedMarker, 'misplaced marker')).toThrow('immediately');
    expect(() =>
      assertEmailDocument(
        validEmailDocument.replace(
          'name="color-scheme" content="light"',
          'name="color-scheme" content="dark"',
        ),
        'bad meta',
      ),
    ).toThrow('color-scheme light');
    expect(() =>
      assertEmailDocument(
        validEmailDocument.replace('suppernote-email-layout:v1', 'legacy'),
        'legacy',
      ),
    ).toThrow('suppernote-email-layout:v1');
  });

  it('rejects fixed widths above 480px and min-width', () => {
    expect(() =>
      assertEmailDocument(validEmailDocument.replace('width="100%"', 'width="600"'), 'wide attr'),
    ).toThrow('fixed width attribute 600');
    expect(() =>
      assertEmailDocument(validEmailDocument.replace('max-width:560px', 'width:600px'), 'wide css'),
    ).toThrow('fixed CSS width 600px');
    expect(() =>
      assertEmailDocument(
        validEmailDocument.replace('max-width:560px', 'min-width:560px'),
        'min width',
      ),
    ).toThrow('min-width');
  });

  it('rejects small fonts and images without alt text', () => {
    expect(() =>
      assertEmailDocument(
        validEmailDocument.replace('font-size:0', 'font-size:12px'),
        'small font',
      ),
    ).toThrow('below 14px');
    expect(() =>
      assertEmailDocument(validEmailDocument.replace('alt=""', ''), 'missing alt'),
    ).toThrow('alt attribute');
  });
});

describe('shared email layout', () => {
  it('renders a complete light-only document with a fixed inheritance marker', () => {
    const html = baseLayout({ type: 'none' });

    expect(html).toMatch(/^<!doctype html>\n<html lang="fr">\n<!-- suppernote-email-layout:v1 -->/);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<meta name="viewport" content="width=device-width,initial-scale=1">');
    expect(html).toContain('<meta name="color-scheme" content="light">');
    expect(html).toContain('<meta name="supported-color-schemes" content="light">');
    expect(html).toContain('<title>Titre de test</title>');
    expect(html).toContain(
      `display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;font-family:${EMAIL_FONT};font-size:16px`,
    );
    expect(html).not.toContain('light dark');
    assertEmailDocument(html, 'shared layout');
  });

  it('escapes the document title and dynamic hero text', () => {
    const html = emailLayout({
      title: '<script>alert("x")</script>',
      hero: emailHero({ badge: '<badge>', eyebrow: 'A & B', title: '<h1>', lead: 'Rien' }),
      body: '',
      footer: { type: 'none' },
    });

    expect(html).toContain('<title>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</title>');
    expect(html).toContain('&lt;badge&gt;');
    expect(html).toContain('A &amp; B');
    expect(html).toContain('&lt;h1&gt;');
  });

  it('renders the account footer with brand copy, restaurant context and dashboard links', () => {
    vi.stubEnv('DASHBOARD_URL', 'https://dashboard.suppernote.test/');
    const html = baseLayout({ type: 'account', restaurantName: 'Le Bistrot' });
    vi.unstubAllEnvs();

    expect(html).toContain('alt="" role="presentation"');
    expect(html).toContain(`Suppernote, ${BRAND_TITLE.toLowerCase()}`);
    expect(html).toContain(BRAND_SLOGAN);
    expect(html).toContain(
      'Vous recevez cet e-mail parce que vous avez un compte Suppernote pour Le Bistrot.',
    );
    expect(html).toContain('href="https://dashboard.suppernote.test/dashboard"');
    expect(html).toContain('Mon espace');
    expect(html).toContain('Gérer mon abonnement');
    expect(html).toContain('font-size:14px');
  });

  it('renders the customer footer without dashboard links and with optional unsubscribe copy', () => {
    const html = baseLayout({
      type: 'customer',
      restaurantName: 'Chez <Suppernote>',
      unsubscribeUrl: 'https://api.suppernote.test/unsubscribe?token=a&b',
      unsubscribeLabel: 'Ne plus recevoir ces e-mails',
    });

    expect(html).toContain(
      'Cet e-mail vous a été envoyé par Chez &lt;Suppernote&gt; via Suppernote.',
    );
    expect(html).toContain('href="https://api.suppernote.test/unsubscribe?token=a&amp;b"');
    expect(html).toContain('Ne plus recevoir ces e-mails');
    expect(html).not.toContain('Mon espace');
    expect(html).not.toContain('Gérer mon abonnement');
    expect(html).toContain('text-decoration:underline');
    expect(html).toContain('alt="" role="presentation"');
  });

  it('omits the footer for the none variant', () => {
    const html = baseLayout({ type: 'none' });
    expect(html).not.toContain('Cet e-mail vous a été envoyé');
    expect(html).not.toContain('Vous recevez cet e-mail parce que vous avez un compte');
    expect(html).not.toContain('alt="" role="presentation"');
  });

  it('renders a full-width primary pill button with optional reassurance', () => {
    const html = emailButton({
      label: 'Ouvrir ma réservation',
      href: 'https://suppernote.com/r?a=1&b=2',
      reassurance: 'Vous pourrez modifier votre réservation.',
    });

    expect(html).toContain('display:block');
    expect(html).toContain('padding:17px 24px');
    expect(html).toContain('border-radius:999px');
    expect(html).toContain('font-size:16px');
    expect(html).toContain('font-weight:700');
    expect(html).toContain(`background:${EMAIL_COLORS.INK}`);
    expect(html).toContain(`color:${EMAIL_COLORS.CARD}`);
    expect(html).toContain('text-align:center');
    expect(html).toContain('href="https://suppernote.com/r?a=1&amp;b=2"');
    expect(html).toContain('Vous pourrez modifier votre réservation.');
    expect(html).toContain('font-size:14px');
  });

  it('keeps hero and helper typography at or above 14px with the shared font', () => {
    const html = [
      emailHero({ badge: 'Badge', eyebrow: 'Chez Suppernote', title: 'Titre', lead: 'Chapeau' }),
      emailSectionLabel('Détail'),
      emailNote({ title: 'Info', text: 'Contenu' }),
      emailStatPanel([{ value: 18, label: 'Réservations' }]),
      emailKeyValueTable([{ label: 'Heure', value: '19:30' }]),
      emailParagraph('Texte principal'),
      emailMutedParagraph('Texte secondaire'),
    ].join('');

    expect(html).toContain(EMAIL_FONT);
    expect(html).toContain('font-size:16px');
    expect(html).not.toMatch(/font-size\s*:\s*(?:[1-9]|1[0-3])(?:\.\d+)?px/i);
    expect(Object.keys(EMAIL_COLORS)).toHaveLength(11);
    expect(html.match(/<table\b[^>]*>/gi)?.every((table) => /\bwidth="100%"/i.test(table))).toBe(
      true,
    );
    assertEmailDocument(baseLayout({ type: 'account', restaurantName: 'Le Bistrot' }), 'helpers');
  });

  it('rejects unsafe link protocols and accepts tel links', () => {
    expect(() => emailButton({ label: 'Ouvrir', href: 'javascript:alert(1)' })).toThrow(
      'Unsupported email URL protocol',
    );
    expect(emailButton({ label: 'Appeler', href: 'tel:+33123456789' })).toContain(
      'href="tel:+33123456789"',
    );
    expect(() =>
      emailHero({
        badge: 'Test',
        eyebrow: 'Test',
        title: 'Test',
        logoUrl: 'javascript:alert(1)',
      }),
    ).toThrow('Unsupported email URL protocol');
    expect(() =>
      baseLayout({
        type: 'customer',
        restaurantName: 'Le Bistrot',
        unsubscribeUrl: 'javascript:alert(1)',
        unsubscribeLabel: 'Se désabonner',
      }),
    ).toThrow('Unsupported email URL protocol');
  });

  it('escapes all HTML-significant characters', () => {
    expect(escapeHtml(`'"<&>`)).toBe('&#39;&quot;&lt;&amp;&gt;');
  });
});
