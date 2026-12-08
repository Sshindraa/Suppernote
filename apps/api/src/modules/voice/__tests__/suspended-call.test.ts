import { describe, expect, it, vi } from 'vitest';
import {
  answerSuspendedCall,
  busyCallMessage,
  handleSuspendedCallEvent,
  isSuspendedCall,
  suspendedCallMessage,
  type SuspendedCallActions,
} from '../suspended-call';

function actions() {
  return {
    answer: vi.fn<SuspendedCallActions['answer']>().mockResolvedValue(undefined),
    speak: vi.fn<SuspendedCallActions['speak']>().mockResolvedValue(undefined),
    hangup: vi.fn<SuspendedCallActions['hangup']>().mockResolvedValue(undefined),
    transfer: vi.fn().mockResolvedValue(undefined),
  };
}

describe('appel d’un restaurant suspendu', () => {
  it('annonce le restaurant et demande de rappeler', () => {
    expect(suspendedCallMessage('Le Bistrot')).toBe(
      'Bonjour, vous êtes bien chez Le Bistrot. La prise de réservation par téléphone est momentanément indisponible. Merci de rappeler un peu plus tard. Au revoir.',
    );
    expect(suspendedCallMessage(null)).toBe(
      'Bonjour. La prise de réservation par téléphone est momentanément indisponible. Merci de rappeler un peu plus tard. Au revoir.',
    );
  });

  it('décroche, lit le message puis raccroche', async () => {
    const a = actions();
    await answerSuspendedCall('cc-1', 'Le Bistrot', a);
    const state = a.answer.mock.calls[0][1] as string;
    const decoded = JSON.parse(Buffer.from(state, 'base64').toString('utf8'));
    expect(isSuspendedCall(decoded)).toBe(true);

    expect(await handleSuspendedCallEvent('call.answered', 'cc-1', decoded, a)).toBe('spoken');
    expect(a.speak).toHaveBeenCalledWith(
      'cc-1',
      expect.stringContaining('vous êtes bien chez Le Bistrot'),
      expect.any(String),
    );
    expect(await handleSuspendedCallEvent('call.speak.ended', 'cc-1', decoded, a)).toBe('hung_up');
    expect(a.hangup).toHaveBeenCalledWith('cc-1');
    expect(await handleSuspendedCallEvent('call.hangup', 'cc-1', decoded, a)).toBe('ignored');
  });

  it('annonce avant de transférer et laisse le transfert raccrocher la ligne', async () => {
    const a = actions();
    const state = {
      kind: 'billing_suspended_call',
      name: 'Le Bistrot',
      phase: 'transfer_announcement',
      restaurantId: 'rest-1',
      callId: 'cc-3',
    };

    expect(await handleSuspendedCallEvent('call.answered', 'cc-3', state, a)).toBe('spoken');
    expect(a.speak).toHaveBeenLastCalledWith(
      'cc-3',
      'Un instant, je vous mets en relation avec le restaurant.',
      expect.any(String),
    );

    expect(await handleSuspendedCallEvent('call.speak.ended', 'cc-3', state, a)).toBe(
      'transfer_requested',
    );
    expect(a.transfer).toHaveBeenCalledWith(
      'cc-3',
      expect.objectContaining({ phase: 'transfer_pending', transferredAt: expect.any(Number) }),
    );
    expect(a.hangup).not.toHaveBeenCalled();
  });

  it('lit le repli quand le transfert échoue, puis raccroche après sa lecture', async () => {
    const a = actions();
    const state = {
      kind: 'billing_suspended_call',
      name: 'Le Bistrot',
      phase: 'transfer_announcement',
      restaurantId: 'rest-1',
      callId: 'cc-4',
    };
    a.transfer.mockRejectedValueOnce(new Error('Telnyx transfer failed'));

    expect(await handleSuspendedCallEvent('call.speak.ended', 'cc-4', state, a)).toBe('spoken');
    expect(a.speak).toHaveBeenLastCalledWith(
      'cc-4',
      suspendedCallMessage('Le Bistrot'),
      expect.any(String),
    );
    expect(a.hangup).not.toHaveBeenCalled();
  });

  it('refuse un appel au plafond avec un message d’occupation, puis raccroche', async () => {
    const a = actions();
    await answerSuspendedCall('cc-2', 'Le Bistrot', a, { busy: true });
    const decoded = JSON.parse(
      Buffer.from(a.answer.mock.calls[0][1] as string, 'base64').toString('utf8'),
    );
    expect(isSuspendedCall(decoded)).toBe(true);
    expect(decoded.busy).toBe(true);

    await handleSuspendedCallEvent('call.answered', 'cc-2', decoded, a);
    expect(a.speak).toHaveBeenCalledWith('cc-2', busyCallMessage('Le Bistrot'), expect.any(String));
    expect(busyCallMessage('Le Bistrot')).toContain('lignes sont occupées');
    expect(await handleSuspendedCallEvent('call.speak.ended', 'cc-2', decoded, a)).toBe('hung_up');
  });
});
