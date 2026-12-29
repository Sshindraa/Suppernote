/** Une maison fictive, servie par l'application réelle jusqu'à l'arrêt. Aucun envoi réel. */
import { readFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import * as m from '../recette-pilote/monde';

/** Image de synthèse du dépôt, sur le seul plat qu'elle représente. */
const TAGLIOLINI = `data:image/jpeg;base64,${readFileSync(
  new URL('../integrated-experience/photos-demo/tagliolini-synthetique.jpg', import.meta.url),
).toString('base64')}`;

const plat = (name: string, price: string, description: string, image = '') => ({
  name,
  price,
  description,
  image,
});

it('maison d’essai', async () => {
  vi.useRealTimers();
  const restaurant = await m.creerRestaurant({ nom: 'La Cantine du Coin' });
  await m.db.$executeRaw`UPDATE restaurants SET id = 'atelier-demo' WHERE id = ${restaurant.id}`;
  await m.invites({ ...restaurant, id: 'atelier-demo' }, 12);
  const published = {
    title: 'La Cantine du Coin',
    signature: 'Cuisine de marché depuis 2011',
    story: 'Une petite maison de quartier où l’on partage le plat du jour en famille.',
    font: 'Classique',
    theme: 'Maison',
    accent: '#7a1f2b',
    paper: '#f8f1e4',
    hidden: [],
    menu: [
      {
        name: 'Plats',
        image: '',
        dishes: [
          plat('Joue de porc au cidre', '19', 'Cuite longuement, purée de céleri.'),
          plat('Blanquette de veau', '17', 'La recette de la maison, riz pilaf.'),
          plat('Tagliolini à la truffe', '24', 'Pâtes fraîches, truffe d’hiver.', TAGLIOLINI),
        ],
      },
    ],
  };
  await m.db.connectSite.create({ data: { restaurantId: 'atelier-demo', published } });
  process.env.DEMO_RESTAURANT_ID = 'atelier-demo';
  process.env.NODE_ENV = 'development';
  await m.app.listen({ port: 4998, host: '127.0.0.1' });
  console.info('MAISON D’ESSAI PRÊTE');
  await new Promise(() => {});
});
