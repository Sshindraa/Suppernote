import { describe, expect, it, vi } from 'vitest';
import { replyAddressProblem } from '../reply-address';

const mx = (...exchanges: string[]) =>
  vi.fn().mockResolvedValue(exchanges.map((exchange) => ({ exchange, priority: 0 })));
const dnsError = (code: string) =>
  vi.fn().mockRejectedValue(Object.assign(new Error(code), { code }));

describe('replyAddressProblem', () => {
  it.each(['', 'pas une adresse', 'chef@', null])(
    'refuse une adresse invalide : %s',
    async (to) => {
      expect(await replyAddressProblem(to, mx('mx.test'))).toBe('INVALID');
    },
  );

  it.each([
    'gerant@example.com',
    'gerant@cantine.example.org',
    'gerant@cantine.test',
    'gerant@recette.localhost',
  ])('refuse une adresse fictive sans interroger le DNS : %s', async (to) => {
    const lookup = mx('mx.test');
    expect(await replyAddressProblem(to, lookup)).toBe('FICTITIOUS');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('refuse un domaine qui n’existe pas ou qui refuse tout courrier', async () => {
    expect(await replyAddressProblem('chef@cantine.fr', dnsError('ENOTFOUND'))).toBe(
      'NO_MAIL_SERVER',
    );
    expect(await replyAddressProblem('chef@cantine.fr', mx(''))).toBe('NO_MAIL_SERVER');
    expect(await replyAddressProblem('chef@cantine.fr', mx('.'))).toBe('NO_MAIL_SERVER');
  });

  it('laisse partir quand le domaine reçoit, ou quand le DNS ne permet pas de conclure', async () => {
    const lookup = mx('mx.cantine.fr');
    expect(await replyAddressProblem(' Chef@Cantine.FR ', lookup)).toBeNull();
    expect(lookup).toHaveBeenCalledWith('cantine.fr');
    // Sans MX, le courrier va à l’adresse du domaine (RFC 5321) : on ne sait pas, donc on laisse.
    for (const code of ['ENODATA', 'ETIMEOUT', 'ESERVFAIL']) {
      expect(await replyAddressProblem('chef@cantine.fr', dnsError(code))).toBeNull();
    }
  });
});
