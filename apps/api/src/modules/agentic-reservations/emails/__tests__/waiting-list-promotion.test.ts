import { describe, expect, it } from 'vitest';
import { formatDate } from '@suppernote/shared';
import { assertEmailDocument } from '../../../../shared/email/__tests__/assert-email-document';
import {
  buildWaitingListPromotionEmailHtml,
  buildWaitingListPromotionSms,
} from '../waiting-list-promotion';

const slotStart = new Date('2026-01-14T19:30:00.000Z');
const data = {
  restaurantName: 'Chez Suppernote',
  date: formatDate(slotStart, 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }),
  time: formatDate(slotStart, 'fr-FR', { hour: '2-digit', minute: '2-digit' }),
  partySize: 4,
  restaurantPhone: '+331****6789',
};

describe('waiting-list promotion email', () => {
  it('uses the shared email document with a phone button and customer footer', () => {
    const html = buildWaitingListPromotionEmailHtml(data);

    assertEmailDocument(html, 'waiting-list promotion');
    expect(html).toContain('Table confirmée');
    expect(html).toContain('Votre table chez Chez Suppernote est confirmée');
    expect(html).toContain("Une table s'est libérée chez <strong>Chez Suppernote</strong>.");
    expect(html).toContain('href="tel:+331****6789"');
    expect(html).toContain('Appeler le restaurant');
    expect(html.match(/style="display:block;padding:17px 24px/g)).toHaveLength(1);
    expect(html).toContain('Cet e-mail vous a été envoyé par Chez Suppernote via Suppernote.');
    expect(html).not.toContain('Mon espace');
  });

  it('keeps the existing promotion SMS copy', () => {
    expect(buildWaitingListPromotionSms(data)).toBe(
      `Chez Suppernote : une table s'est libérée, votre réservation est confirmée le ${data.date} à ${data.time} (4 pers.). Modifier ou annuler : +331****6789`,
    );
  });
});
