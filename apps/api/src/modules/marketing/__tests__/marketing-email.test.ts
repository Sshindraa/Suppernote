import { describe, expect, it } from 'vitest';
import { composeAnnouncement, composeHouseMail, readConnectDesign } from '@suppernote/shared';
import { buildHouse } from '../house/house-profile';
import { composeMarketingEmail } from '../marketing-email';

const UNSUBSCRIBE = 'https://api.suppernote.example/desabonnement?token=abc';
const RESERVATION = 'https://suppernote.example/reserver?a=1&b=2';
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const common = {
  body: `Bonjour Camille,\n\n${RESERVATION}\n\n${UNSUBSCRIBE}`,
  restaurant: { name: 'Chez <Léa> & Co', formattedAddress: '12 rue des Essais, 69002 Lyon' },
  reservationUrl: RESERVATION,
  unsubscribeUrl: UNSUBSCRIBE,
};

function versionedHouse() {
  const { profile } = buildHouse({
    restaurantId: '7d0c2a4e-1f7b-4a52-9c1e-0b6f3a2d5e11',
    name: common.restaurant.name,
    timezone: 'Europe/Paris',
    formattedAddress: common.restaurant.formattedAddress,
    hasBookingPage: true,
    sentBodies: [],
    memory: { decisions: [] },
    design: readConnectDesign({
      title: 'Chez Léa',
      font: 'Classique',
      accent: '#7a1f2b',
      paper: '#f8f1e4',
      hidden: [],
      menu: [{ name: 'Plats', dishes: [{ name: 'Quenelle', description: 'Sauce Nantua.' }] }],
    })!,
  });
  const draft = composeAnnouncement(profile, {
    dish: 'Joue de porc confite',
    description: 'Cuite longuement.',
    date: '2027-01-07',
    meal: 'soir',
    price: 19,
    photo: true,
  });
  if (!draft.ok) throw new Error(draft.problems.join(', '));
  return draft.snapshot;
}

const classicHouse = {
  name: 'Chez Léa',
  shape: 'feuille',
  accent: '#623529',
  paper: '#fff8ee',
  signature: 'Cuisine du marché',
  headline: 'Lentilles',
  day: 'Vendredi',
};

const FORMATS = [
  ['maison versionnée', versionedHouse()],
  ['maison classique', classicHouse],
  ['sans maison', null],
] as const;

describe('composeMarketingEmail : document envoyé', () => {
  it.each(FORMATS)('%s : une page HTML complète, liens et photo gardés', (_, house) => {
    const mail = composeMarketingEmail({
      ...common,
      visual: { photoDataUrl: PHOTO, house },
    });

    expect(mail.html.startsWith('<!DOCTYPE html>\n<html lang="fr">')).toBe(true);
    expect(mail.html.endsWith('</body>\n</html>')).toBe(true);
    for (const tag of [
      '<head>',
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1">',
      '<meta name="color-scheme" content="light">',
      '<title>Chez &lt;Léa&gt; &amp; Co</title>',
      '<body style="margin:0;padding:0">',
    ]) {
      expect(mail.html.split(tag)).toHaveLength(2);
    }
    expect(mail.html).toContain('src="cid:photo"');
    expect(mail.html).toContain('href="https://suppernote.example/reserver?a=1&amp;b=2"');
    expect(mail.html).toContain(`href="${UNSUBSCRIBE}"`);
    expect(mail.attachments?.map((file) => file.contentId)).toContain('photo');
    // Gmail coupe un message dont le HTML dépasse 102 Ko.
    expect(Buffer.byteLength(mail.html)).toBeLessThan(102_000);
  });

  it('garde le rendu de la maison à l’identique dans la page, styles dans l’en-tête', () => {
    const house = versionedHouse();
    const raw = composeHouseMail({
      ...common,
      house,
      photoDataUrl: PHOTO,
      purpose: 'preview',
    });
    const style = /^<style>[\s\S]*?<\/style>/.exec(raw.html)![0];
    const mail = composeMarketingEmail({ ...common, visual: { photoDataUrl: PHOTO, house } });

    const [head, body] = mail.html.split('<body style="margin:0;padding:0">');
    expect(head).toContain(style);
    expect(body).toBe(`\n${raw.html.slice(style.length)}\n</body>\n</html>`);
    expect(mail.text).toBe(raw.text);
    expect(mail.attachments).toEqual(raw.attachments);
  });
});
