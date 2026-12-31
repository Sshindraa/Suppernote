import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeApp, getApp } from '../../../test/helpers';
import { db } from '../../../shared/db/client';
import {
  SelectionRefusedError,
  createRecipientSelectionDraft,
  previewRecipientSelection,
} from '../recipient-selection.service';
import { composeHouseDraft, HouseChangedError } from '../house/house.service';

vi.mock('../house/house.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../house/house.service')>()),
  composeHouseDraft: vi.fn(),
}));

vi.mock('../recipient-selection.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../recipient-selection.service')>()),
  previewRecipientSelection: vi.fn(),
  createRecipientSelectionDraft: vi.fn(),
}));

const AUTH = { authorization: 'Bearer test' };
const draft = {
  goal: 'occasion',
  channel: 'EMAIL',
  recipients: ['c1'],
  name: 'Carte',
  objective: 'Annoncer',
  subject: 'La carte',
  bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
};

describe('routes de sélection des destinataires', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({ plan: 'PRO' } as never);
    vi.mocked(previewRecipientSelection).mockResolvedValue({ count: 0 } as never);
  });
  afterAll(closeApp);

  const post = async (url: string, payload: object, headers: Record<string, string> = AUTH) =>
    (await getApp()).inject({ method: 'POST', url, payload, headers });

  it('refuse l’équipe de service et la lecture seule : les réponses portent des noms', async () => {
    for (const role of ['STAFF', 'READ_ONLY']) {
      for (const path of ['preview', 'people', 'draft']) {
        const response = await post(`/marketing/recipients/${path}`, draft, {
          ...AUTH,
          'x-test-site-role': role,
          'x-test-enforce-role-policy': '1',
        });
        expect(response.statusCode).toBe(403);
      }
    }
    expect(previewRecipientSelection).not.toHaveBeenCalled();
  });

  it('interroge le seul établissement de la session, même si la requête en nomme un autre', async () => {
    await post('/marketing/recipients/preview', {
      goal: 'return',
      channel: 'EMAIL',
      restaurantId: 'autre',
    });
    expect(previewRecipientSelection).toHaveBeenCalledWith(
      expect.objectContaining({ restaurantId: 'test-rest-1' }),
    );
  });

  it('exige la date du service à remplir', async () => {
    const response = await post('/marketing/recipients/preview', {
      goal: 'service',
      channel: 'EMAIL',
    });
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(response.statusCode).toBeLessThan(500);
    expect(previewRecipientSelection).not.toHaveBeenCalled();
  });

  it('explique en clair pourquoi le brouillon est refusé', async () => {
    vi.mocked(createRecipientSelectionDraft).mockRejectedValue(
      new SelectionRefusedError({
        send: false,
        code: 'SERVICE_FULL',
        message: 'Ce service est complet.',
      }),
    );
    const response = await post('/marketing/recipients/draft', draft);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: 'SELECTION_SERVICE_FULL',
      message: 'Ce service est complet.',
    });
  });

  const houseDraft = {
    fingerprint: 'f1',
    dish: 'Joue de porc',
    date: '2027-01-07',
    meal: 'soir',
    price: 19,
  };

  it('habille côté serveur, pour le seul établissement de la session', async () => {
    vi.mocked(composeHouseDraft).mockResolvedValue({ v: 2 } as never);
    vi.mocked(createRecipientSelectionDraft).mockResolvedValue({
      campaign: { id: 'campaign-1' },
      dropped: 0,
    } as never);
    const response = await post('/marketing/recipients/draft', { ...draft, houseDraft });
    expect(response.statusCode).toBeLessThan(300);
    expect(composeHouseDraft).toHaveBeenCalledWith(
      'test-rest-1',
      expect.objectContaining({ fingerprint: 'f1', dish: 'Joue de porc', photo: false }),
    );
    expect(createRecipientSelectionDraft).toHaveBeenCalledWith(
      expect.objectContaining({ house: { v: 2 } }),
    );
  });

  it('refuse d’enregistrer une proposition qui a changé, ou une composition envoyée d’ailleurs', async () => {
    vi.mocked(composeHouseDraft).mockRejectedValue(new HouseChangedError());
    const stale = await post('/marketing/recipients/draft', { ...draft, houseDraft });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toBe('HOUSE_CHANGED');
    const forged = await post('/marketing/recipients/draft', {
      ...draft,
      houseDraft: { ...houseDraft, identity: {} },
    });
    expect(forged.statusCode).toBe(400);
    expect(createRecipientSelectionDraft).not.toHaveBeenCalled();
  });
});
