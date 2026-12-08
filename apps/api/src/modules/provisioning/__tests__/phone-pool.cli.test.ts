import { describe, expect, it, vi } from 'vitest';
import {
  assertWriteTarget,
  executePoolCommand,
  parsePoolArgs,
  type PoolDb,
  type PoolDependencies,
} from '../phone-pool-ops';

describe('phone-pool CLI arguments', () => {
  it('accepts the pnpm argument separator before the command', () => {
    expect(parsePoolArgs(['--', 'status'])).toEqual({ command: 'status', check: false });
  });

  it('parse status with the optional integrity check', () => {
    expect(parsePoolArgs(['status', '--check'])).toEqual({ command: 'status', check: true });
  });

  it('parse add with one or more E.164 numbers and the explicit confirmation flag', () => {
    expect(parsePoolArgs(['add', '+33999000020', '+33999000021', '--confirm-production'])).toEqual({
      command: 'add',
      phoneNumbers: ['+33999000020', '+33999000021'],
      confirmProduction: true,
    });
  });

  it('rejects malformed E.164 numbers and unknown options', () => {
    expect(() => parsePoolArgs(['add', '33999000020'])).toThrow('E.164');
    expect(() => parsePoolArgs(['release', '+33999000020', '--check'])).toThrow('Option inconnue');
  });
});

describe('phone-pool write target guard', () => {
  it('allows writes only to localhost without an override', () => {
    expect(() =>
      assertWriteTarget('postgresql://localhost:5432/sokar_phone_pool', false),
    ).not.toThrow();
    expect(() =>
      assertWriteTarget('postgresql://127.0.0.1:5432/sokar_phone_pool', false),
    ).not.toThrow();
  });

  it('requires explicit confirmation for every non-local database host', () => {
    expect(() => assertWriteTarget('postgresql://db.example:5432/suppernote', false)).toThrow(
      '--confirm-production',
    );
    expect(() => assertWriteTarget('postgresql://db.example:5432/suppernote', true)).not.toThrow();
    expect(() => assertWriteTarget(undefined, true)).toThrow('DATABASE_URL');
  });

  it('refuse add sans TELNYX_CONNECTION_ID avant tout appel à Telnyx', async () => {
    const findTelnyxNumber = vi.fn(async () => null);
    const dependencies: PoolDependencies = {
      db: {} as unknown as PoolDb,
      databaseUrl: 'postgresql://localhost:5432/sokar_phone_pool',
      connectionId: undefined,
      findTelnyxNumber,
      linkTelnyxNumber: vi.fn(async () => undefined),
      checkLine: vi.fn(async () => ({ ok: true })),
      write: () => undefined,
    };

    await expect(
      executePoolCommand(parsePoolArgs(['add', '+33999000020']), dependencies),
    ).rejects.toThrow('TELNYX_CONNECTION_ID est absent');
    expect(findTelnyxNumber).not.toHaveBeenCalled();
  });
});
