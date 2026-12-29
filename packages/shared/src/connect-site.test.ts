import { describe, expect, it } from 'vitest';
import { readConnectDesign } from './connect-site';

describe('readConnectDesign', () => {
  it('ne publie pas une carte dont la visibilité est inconnue', () => {
    const design = readConnectDesign({ title: 'Chez nous', menu: [{ name: 'Plats' }] })!;
    expect(design.hidden).toEqual(['carte']);
    expect(design.menu).toEqual([{ name: 'Plats', image: '', dishes: [] }]);
    expect(design.signature).toBe('');
    expect(design.cover).toEqual([]);
  });

  it('garde les choix publiés et complète un plat partiel', () => {
    const design = readConnectDesign({
      hidden: ['photos'],
      menu: [{ name: 'Plats', dishes: [{ name: 'Tarte' }, null] }],
    })!;
    expect(design.hidden).toEqual(['photos']);
    expect(design.menu[0]!.dishes[0]).toEqual({
      name: 'Tarte',
      description: '',
      price: '',
      image: '',
    });
  });

  it('rend null sans version publiée', () => {
    expect(readConnectDesign(null)).toBeNull();
    expect(readConnectDesign({})).toBeNull();
  });
});
