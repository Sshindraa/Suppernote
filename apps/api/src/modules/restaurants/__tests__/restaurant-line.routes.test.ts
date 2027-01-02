import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeApp, getApp } from '../../../test/helpers';
import { db } from '../../../shared/db/client';

const AUTH = { authorization: 'Bearer test' };
const SUPPERNOTE_PHONE = '+33639980001';
const PUBLIC_PHONE = '+33199000002';

/**
 * Scénario de recette à garder en tête : Postgres local après migration, numéro Suppernote fictif
 * de la plage 06 39 98 xx xx, ligne publique absente puis de la plage 01 99 00 xx xx.
 */
describe('restaurant line routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Aucune tentative de vérification : compteurs à zéro, statut dérivé des seules dates.
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([]);
  });

  afterAll(async () => {
    await closeApp();
  });

  it.each(['/restaurant/line', '/api/restaurant/line'])(
    'GET %s retourne uniquement la ligne du restaurant courant',
    async (url) => {
      const app = await getApp();
      vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
        id: 'site-in-scope',
        phoneNumber: SUPPERNOTE_PHONE,
        phoneE164: null,
        forwardingConfiguredAt: null,
        forwardingVerifiedAt: null,
        lineType: null,
      } as never);

      const res = await app.inject({
        method: 'GET',
        url,
        headers: { ...AUTH, 'x-test-restaurant-id': 'site-in-scope' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        suppernotePhone: SUPPERNOTE_PHONE,
        publicPhone: null,
        lineType: null,
        forwardingCancelCode: '##21#',
        forwardingStatus: 'non_demande',
        forwardingConfiguredAt: null,
        forwardingVerifiedAt: null,
        verification: {
          status: null,
          attemptsUsed24h: 0,
          maxAttemptsPerDay: 3,
          inProgress: false,
          lastAttemptAt: null,
          // Ajouts 2/3b : diagnostic de la dernière tentative conclue et état du secours gérant.
          diagnostic: null,
          managerCall: {
            suggested: false,
            inProgress: false,
            expiresAt: null,
            lastRequestedAt: null,
          },
        },
      });
      expect(db.restaurant.findUniqueOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'site-in-scope' } }),
      );
    },
  );

  it.each([
    { configuredAt: null, verifiedAt: null, status: 'non_demande' },
    {
      configuredAt: new Date('2026-12-07T10:00:00.000Z'),
      verifiedAt: null,
      status: 'declare',
    },
    {
      configuredAt: new Date('2026-12-07T10:00:00.000Z'),
      verifiedAt: new Date('2026-12-07T11:00:00.000Z'),
      status: 'verifie',
    },
  ])(
    'GET /restaurant/line dérive le statut $status',
    async ({ configuredAt, verifiedAt, status }) => {
      const app = await getApp();
      vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
        phoneNumber: SUPPERNOTE_PHONE,
        phoneE164: PUBLIC_PHONE,
        lineType: null,
        forwardingConfiguredAt: configuredAt,
        forwardingVerifiedAt: verifiedAt,
      } as never);

      const res = await app.inject({ method: 'GET', url: '/restaurant/line', headers: AUTH });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        forwardingStatus: status,
        forwardingConfiguredAt: configuredAt?.toISOString() ?? null,
        forwardingVerifiedAt: verifiedAt?.toISOString() ?? null,
      });
    },
  );

  it('refuse un numéro public qui ne peut pas être normalisé en E.164', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      name: 'Restaurant de test',
      timezone: 'Europe/Paris',
    } as never);
    vi.mocked(db.restaurant.update).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      name: 'Restaurant de test',
      slug: null,
    } as never);
    const res = await app.inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: AUTH,
      payload: { phoneE164: '123' },
    });

    expect(res.statusCode).toBe(400);
    expect(db.restaurant.update).not.toHaveBeenCalled();
  });

  it.each([
    ['01 99 00 00 02', '+33199000002'],
    ['09 99 00 00 02', '+33999000002'],
  ])('normalise et enregistre le numéro public %s', async (input, normalized) => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      name: 'Restaurant de test',
      timezone: 'Europe/Paris',
    } as never);
    vi.mocked(db.restaurant.update).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      name: 'Restaurant de test',
      slug: null,
    } as never);

    const res = await app.inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: AUTH,
      payload: { phoneE164: input },
    });

    expect(res.statusCode).toBe(200);
    expect(db.restaurant.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ phoneE164: normalized }) }),
    );
  });

  it('normalise une ligne publique vide en null', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      name: 'Restaurant de test',
      timezone: 'Europe/Paris',
    } as never);
    vi.mocked(db.restaurant.update).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      name: 'Restaurant de test',
      slug: null,
    } as never);

    const res = await app.inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: AUTH,
      payload: { phoneE164: '' },
    });

    expect(res.statusCode).toBe(200);
    expect(db.restaurant.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ phoneE164: null }) }),
    );
  });

  it('invalide la preuve de renvoi quand le numéro public change réellement', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      phoneE164: PUBLIC_PHONE,
      forwardingVerifiedAt: new Date('2026-12-07T11:00:00.000Z'),
      name: 'Restaurant de test',
      timezone: 'Europe/Paris',
    } as never);
    vi.mocked(db.restaurant.update).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      phoneE164: '+33199000099',
      forwardingVerifiedAt: null,
      name: 'Restaurant de test',
      slug: null,
    } as never);

    const res = await app.inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: AUTH,
      payload: { phoneE164: '+33199000099' },
    });

    expect(res.statusCode).toBe(200);
    const update = vi.mocked(db.restaurant.update).mock.calls[0][0] as {
      data: Record<string, unknown>;
    };
    expect(update.data).toMatchObject({ phoneE164: '+33199000099', forwardingVerifiedAt: null });
  });

  it('conserve la preuve quand le PATCH renvoie le même numéro, même écrit autrement', async () => {
    const app = await getApp();
    // `+33 1 99 00 00 02` écrit en national : même numéro après normalisation E.164.
    const sameNumberNational = PUBLIC_PHONE.replace(/^\+33/, '0');
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      phoneE164: PUBLIC_PHONE,
      forwardingVerifiedAt: new Date('2026-12-07T11:00:00.000Z'),
      name: 'Restaurant de test',
      timezone: 'Europe/Paris',
    } as never);
    vi.mocked(db.restaurant.update).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      phoneE164: PUBLIC_PHONE,
      forwardingVerifiedAt: new Date('2026-12-07T11:00:00.000Z'),
      name: 'Restaurant de test',
      slug: null,
    } as never);

    const res = await app.inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: AUTH,
      payload: { phoneE164: sameNumberNational },
    });

    expect(res.statusCode).toBe(200);
    const update = vi.mocked(db.restaurant.update).mock.calls[0][0] as {
      data: Record<string, unknown>;
    };
    expect(update.data).toMatchObject({ phoneE164: PUBLIC_PHONE });
    expect(update.data).not.toHaveProperty('forwardingVerifiedAt');
  });

  it('invalide la preuve quand le numéro public est effacé', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      phoneE164: PUBLIC_PHONE,
      forwardingVerifiedAt: new Date('2026-12-07T11:00:00.000Z'),
      name: 'Restaurant de test',
      timezone: 'Europe/Paris',
    } as never);
    vi.mocked(db.restaurant.update).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      phoneE164: null,
      forwardingVerifiedAt: null,
      name: 'Restaurant de test',
      slug: null,
    } as never);

    const res = await app.inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: AUTH,
      payload: { phoneE164: '' },
    });

    expect(res.statusCode).toBe(200);
    const update = vi.mocked(db.restaurant.update).mock.calls[0][0] as {
      data: Record<string, unknown>;
    };
    expect(update.data).toMatchObject({ phoneE164: null, forwardingVerifiedAt: null });
  });

  it('accepte les types de ligne validés par le produit', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      name: 'Restaurant de test',
      timezone: 'Europe/Paris',
    } as never);
    vi.mocked(db.restaurant.update).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      name: 'Restaurant de test',
      slug: null,
    } as never);

    const res = await app.inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: AUTH,
      payload: { lineType: 'standard_operateur_ia' },
    });

    expect(res.statusCode).toBe(200);
    expect(db.restaurant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lineType: 'standard_operateur_ia' }),
      }),
    );
  });

  it('refuse un type de ligne inconnu', async () => {
    const app = await getApp();
    const res = await app.inject({
      method: 'PATCH',
      url: '/restaurants/test-rest-1',
      headers: AUTH,
      payload: { lineType: 'standard_futuriste' },
    });

    expect(res.statusCode).toBe(400);
    expect(db.restaurant.update).not.toHaveBeenCalled();
  });

  it('refuse le renvoi si aucun numéro Suppernote utilisable n’est attribué', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: '+000site-test',
      phoneE164: PUBLIC_PHONE,
      forwardingConfiguredAt: null,
    } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/forwarding',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'NO_PHONE_ASSIGNED' });
    expect(db.restaurant.updateMany).not.toHaveBeenCalled();
  });

  it('refuse la déclaration si le numéro public est absent', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: SUPPERNOTE_PHONE,
      phoneE164: null,
      forwardingConfiguredAt: null,
    } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/forwarding',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'PUBLIC_PHONE_REQUIRED' });
    expect(db.restaurant.updateMany).not.toHaveBeenCalled();
  });

  it('déclare en essai, renvoie le statut dérivé et conserve la première date sur les alias', async () => {
    const app = await getApp();
    const configuredAt = new Date('2026-12-07T10:00:00.000Z');
    const unconfigured = {
      phoneNumber: SUPPERNOTE_PHONE,
      phoneE164: PUBLIC_PHONE,
      lineType: 'standard_pro_heberge',
      provisioningStatus: 'PENDING',
      forwardingConfiguredAt: null,
      forwardingVerifiedAt: null,
    };
    const declared = { ...unconfigured, forwardingConfiguredAt: configuredAt };
    vi.mocked(db.restaurant.findUniqueOrThrow)
      .mockResolvedValueOnce(unconfigured as never)
      .mockResolvedValueOnce(declared as never)
      .mockResolvedValueOnce(declared as never)
      .mockResolvedValueOnce(declared as never);
    vi.mocked(db.restaurant.updateMany).mockResolvedValue({ count: 1 } as never);

    const first = await app.inject({
      method: 'POST',
      url: '/restaurant/line/forwarding',
      headers: AUTH,
    });
    const second = await app.inject({
      method: 'POST',
      url: '/api/restaurant/line/forwarding',
      headers: AUTH,
    });

    for (const response of [first, second]) {
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        suppernotePhone: SUPPERNOTE_PHONE,
        publicPhone: PUBLIC_PHONE,
        lineType: 'standard_pro_heberge',
        forwardingStatus: 'declare',
        forwardingConfiguredAt: configuredAt.toISOString(),
        forwardingVerifiedAt: null,
      });
    }
    expect(db.restaurant.updateMany).toHaveBeenCalledTimes(1);
  });

  it.each(['STAFF', 'READ_ONLY'] as const)(
    '%s peut lire la ligne mais ne peut pas déclarer',
    async (role) => {
      const app = await getApp();
      vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
        phoneNumber: SUPPERNOTE_PHONE,
        phoneE164: PUBLIC_PHONE,
        lineType: null,
        forwardingConfiguredAt: null,
        forwardingVerifiedAt: null,
      } as never);
      const headers = {
        ...AUTH,
        'x-test-site-role': role,
        'x-test-enforce-role-policy': '1',
      };

      const line = await app.inject({ method: 'GET', url: '/restaurant/line', headers });
      expect(line.statusCode).toBe(200);

      const declaration = await app.inject({
        method: 'POST',
        url: '/restaurant/line/forwarding',
        headers,
      });
      expect(declaration.statusCode).toBe(403);
      expect(db.restaurant.updateMany).not.toHaveBeenCalled();
    },
  );

  it('sans numéro attribué : ni numéro provisoire affiché, ni appel de vérification', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      id: 'test-rest-1',
      phoneNumber: '+000maison',
      phoneE164: PUBLIC_PHONE,
      forwardingConfiguredAt: null,
      forwardingVerifiedAt: null,
      lineType: null,
    } as never);

    const line = await app.inject({ method: 'GET', url: '/restaurant/line', headers: AUTH });
    const verify = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
      payload: {},
    });

    expect(line.json().suppernotePhone).toBeNull();
    expect(verify.statusCode).toBe(409);
    expect(verify.json().code).toBe('NO_PHONE_ASSIGNED');
    expect(db.forwardingVerificationAttempt.create).not.toHaveBeenCalled();
  });
});
