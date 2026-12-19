import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SITE_SECTIONS, connectPath, type ConnectDesign } from '@suppernote/shared';
import { getApp, closeApp } from '../../../test/helpers';
import { db } from '../../../shared/db/client';
import { designSchema, publishIssue } from '../site-editor';

const design: ConnectDesign = {
  address: 'le-bistrot',
  theme: 'Maison',
  font: 'Classique',
  accent: '#262626',
  paper: '#ffffff',
  logo: '',
  title: 'Le bistrot',
  signature: '',
  action: 'Réserver',
  call: false,
  cover: [],
  gallery: [],
  menu: [],
  menuUrl: '',
  storyTitle: '',
  story: '',
  portrait: '',
  groups: '',
  groupUrl: '',
  privateUrl: '',
  groupPhoto: '',
  giftTitle: '',
  access: '',
  facebook: '',
  instagram: '',
  sections: [...SITE_SECTIONS],
  hidden: [],
};
describe('Éditeur Connect', () => {
  beforeEach(() => vi.clearAllMocks());
  afterAll(closeApp);
  async function save(publish = false, id = 'test-rest-1') {
    const app = await getApp();
    return app.inject({
      method: 'PATCH',
      url: '/restaurants/' + id + '/connect/site',
      headers: { authorization: 'Bearer test' },
      payload: { design, publish, revision: 0 },
    });
  }
  it('protège les liens SMS et les adresses historiques', () => {
    expect(connectPath('12345678')).toBe('/r/12345678/accueil');
    expect(connectPath('le-bistrot', 'menu')).toBe('/r/le-bistrot/menu');
    expect(publishIssue({ ...design, address: '12345678' })).toMatch(/SMS/);
    expect(publishIssue(design)).toBeUndefined();
  });
  it('rejette une section répétée, un lien actif dangereux et une photo externe non autorisée', () => {
    for (const delta of [
      { sections: SITE_SECTIONS.map(() => 'carte') },
      { menuUrl: 'javascript:void(0)' },
      { logo: 'https://example.org/a.png' },
    ]) {
      expect(designSchema.safeParse({ ...design, ...delta }).success).toBe(false);
    }
    expect(
      publishIssue({ ...design, menu: [{ name: 'Desserts', image: '', dishes: [] }] }),
    ).toMatch(/plat/);
  });
  it('refuse les écritures inter-établissements', async () => {
    expect((await save(false, 'autre')).statusCode).toBe(403);
    expect(db.connectSite.updateMany).not.toHaveBeenCalled();
  });
  it('sauvegarde exclusivement le brouillon puis refuse une écriture périmée', async () => {
    vi.mocked(db.connectSite.upsert).mockResolvedValue({ revision: 0, history: [] } as never);
    vi.mocked(db.connectSite.updateMany)
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    expect((await save()).json()).toEqual({ revision: 1 });
    expect(db.connectSite.updateMany).toHaveBeenCalledWith({
      where: { restaurantId: 'test-rest-1', revision: 0 },
      data: { revision: { increment: 1 }, draft: design },
    });
    expect(db.connectSite.update).not.toHaveBeenCalled();
    expect(db.restaurantExposureSettings.upsert).not.toHaveBeenCalled();
    expect((await save()).statusCode).toBe(409);
  });
  it('conserve les adresses, la dernière publication et dix versions au maximum', async () => {
    vi.mocked(db.connectSite.upsert).mockResolvedValue({
      revision: 0,
      history: Array(10).fill({ design, at: 'ancien' }),
    } as never);
    vi.mocked(db.connectSite.updateMany).mockResolvedValue({ count: 1 });
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      slug: 'origine',
      siteStatus: 'ACTIVE',
    } as never);
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);
    vi.mocked(db.connectAddress.upsert).mockResolvedValue({
      address: design.address,
      restaurantId: 'test-rest-1',
    });
    const response = await save(true);
    expect(response.statusCode).toBe(200);
    expect(db.connectAddress.upsert).toHaveBeenCalledTimes(2);
    const data = vi.mocked(db.connectSite.update).mock.calls[0][0].data;
    expect(data.published).toEqual(design);
    expect(data.history).toHaveLength(10);
    expect(data.history).toContainEqual({ at: response.json().at, design });
  });
});
