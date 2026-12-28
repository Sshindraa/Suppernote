import { describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { ApiError } from '@/lib/api-error';
import { offerPresenceCorrection } from './presence-conflict';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

describe('absence refusée après un « Venu »', () => {
  it('rien ne repart sans le geste explicite', () => {
    const retry = vi.fn();
    const refused = new ApiError('refus', 409, 'PRESENCE_ATTESTED');
    expect(offerPresenceCorrection(refused, 'Alice', retry)).toBe(true);
    expect(retry).not.toHaveBeenCalled();
    const [, options] = vi.mocked(toast.error).mock.calls[0];
    (options!.action as unknown as { onClick: () => void }).onClick();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('les autres conflits gardent leur message', () => {
    const other = new ApiError('refus', 409, 'RESERVATION_CHANGED');
    expect(offerPresenceCorrection(other, 'Alice', vi.fn())).toBe(false);
  });
});
