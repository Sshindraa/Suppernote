import { describe, expect, it, vi } from 'vitest';
import { isFictionalPhone, isReservedEmail } from './fictional-recipient';

describe('destinataires fictifs', () => {
  it('reconnaît la plage ARCEP de fiction et rien d’autre', () => {
    expect(isFictionalPhone('+33639983104')).toBe(true);
    expect(isFictionalPhone('+33 6 39 98 00 00')).toBe(true);
    expect(isFictionalPhone('+33639973104')).toBe(false);
    expect(isFictionalPhone('+33612345678')).toBe(false);
    expect(isFictionalPhone('+336399831041')).toBe(false);
  });

  it('reconnaît les domaines réservés aux exemples', () => {
    expect(isReservedEmail('romain.lambert@example.com')).toBe(true);
    expect(isReservedEmail('a@mail.example.org')).toBe(true);
    expect(isReservedEmail('a@resto.test')).toBe(true);
    expect(isReservedEmail('a@example.fr')).toBe(false);
    expect(isReservedEmail('example.com@gmail.com')).toBe(false);
  });
});

describe('envoi SMS vers un numéro de fiction', () => {
  it('Brevo n’est pas appelé et l’envoi est ignoré, sans relance', async () => {
    const { sendBrevoSms } = await import('../brevo/sms-client');
    const fetchImpl = vi.fn();
    const result = await sendBrevoSms('+33639983104', 'Bonjour', undefined, fetchImpl as never);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result).toMatchObject({ outcome: 'success', reason: 'FICTIONAL_RECIPIENT' });
    expect(result.providerMessageId).toBeUndefined();
  });

  it('sendSms ne joint aucun fournisseur', async () => {
    const { sendSms } = await import('../telnyx/client');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await sendSms('+33639983104', 'Bonjour');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      outcome: 'success',
      channel: 'sms',
      reason: 'FICTIONAL_RECIPIENT',
    });
    fetchSpy.mockRestore();
  });

  it('sendWhatsApp ne joint aucun fournisseur', async () => {
    const { sendWhatsApp } = await import('../telnyx/client');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await sendWhatsApp('+33639983104', 'Bonjour');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      outcome: 'success',
      channel: 'whatsapp',
      reason: 'FICTIONAL_RECIPIENT',
    });
    fetchSpy.mockRestore();
  });
});
