/** Banc d'essai de l'atelier : la semaine fictive, servie jusqu'à l'arrêt. */
import { it, vi } from 'vitest';
import * as m from '../recette-pilote/monde';
import { semer } from './semaine';

it('semaine d’essai', async () => {
  vi.useRealTimers();
  const { restaurant } = await semer();
  process.env.DEMO_RESTAURANT_ID = restaurant.id;
  process.env.NODE_ENV = 'development';
  await m.app.listen({ port: 4999, host: '127.0.0.1' });
  console.info('ATELIER PRÊT');
  await new Promise(() => {});
});
