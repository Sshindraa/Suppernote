/**
 * Fausse API en mémoire pour la recette « Annoncer un plat » : aucune base, aucun fournisseur,
 * aucun envoi. Tout est fictif. Lancer : node fausse-api.mjs (port 4197).
 *
 * Réglages à chaud, depuis un navigateur :
 *   http://127.0.0.1:4197/essai?maison=cantine|nocturne|comptoir
 *   http://127.0.0.1:4197/essai?prix=18            la joue passe à 18 € sur la carte publiée
 *   http://127.0.0.1:4197/essai?description=Pour 4 convives
 *   http://127.0.0.1:4197/essai?retirer=1          la joue quitte la carte
 *   http://127.0.0.1:4197/essai?envois=1           envois ouverts (toujours simulés)
 *   http://127.0.0.1:4197/essai?panne=1            la carte ne répond plus
 *   http://127.0.0.1:4197/essai?raz=1              retour au départ
 *   http://127.0.0.1:4197/journal                  ce que le dashboard a demandé
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { MAISONS } from './maisons.mjs';

const PORT = Number(process.env.PORT ?? 4197);
const photo =
  'data:image/jpeg;base64,' +
  readFileSync(new URL('../ressources-demo/01-studio.jpg', import.meta.url)).toString('base64');

const plat = (name, price, description = '', image = '') => ({ name, price, description, image });
const depart = () => ({
  maison: 'cantine',
  envois: false,
  panne: false,
  joue: plat('Joue de porc braisée, purée de céleri', '17'),
});
let etat = depart();
let journal = [];

const carte = () => [
  {
    name: 'Entrées',
    image: '',
    dishes: [
      plat('Huîtres', '17', 'Les six'),
      plat('Huîtres', '32', 'Les douze'),
      plat('Poireaux vinaigrette', '9'),
      plat('Terrine de campagne', '11', 'Cornichons, pain de seigle'),
    ],
  },
  {
    name: 'Plats',
    image: '',
    dishes: [
      ...(etat.joue ? [etat.joue] : []),
      plat('Tagliolini à la truffe', '24', '', photo),
      plat('Épaule d’agneau confite', '68', 'Pour 4 convives'),
      plat('Bavette à l’échalote', '19,50', 'Frites maison'),
      plat(
        'Volaille fermière rôtie au foin, jus court à la sarriette, pommes grenaille et oignons nouveaux du marais nantais',
        '26',
        'Élevée en plein air pendant cent vingt jours, rôtie entière puis découpée en salle. Comptez vingt-cinq minutes. Servie avec une salade d’herbes et un verre de jus.',
      ),
    ],
  },
  {
    name: 'Formules',
    image: '',
    dishes: [plat('Le midi en semaine', '22', 'Entrée et plat, ou plat et dessert')],
  },
  { name: 'Desserts', image: '', dishes: [plat('Riz au lait', '8', 'Caramel au beurre salé')] },
];

const design = () => ({
  address: 'maison-d-essai',
  logo: '',
  cover: [],
  action: 'Réserver',
  call: false,
  storyTitle: 'La maison',
  story: '',
  portrait: '',
  menuUrl: '',
  gallery: [],
  groups: '',
  groupUrl: '',
  privateUrl: '',
  groupPhoto: '',
  giftTitle: '',
  access: '',
  instagram: '',
  facebook: '',
  sections: [],
  hidden: [],
  ...MAISONS[etat.maison],
  menu: carte(),
});

const site = () => ({
  id: 'maison-d-essai',
  name: MAISONS[etat.maison].title,
  siteStatus: 'ACTIVE',
  isPrimary: true,
  role: 'OWNER',
  timezone: 'Europe/Paris',
});

const segment = (id, name, systemKey) => ({
  id,
  name,
  systemKey,
  definitionVersion: 1,
  isSystem: true,
});

http
  .createServer((req, res) => {
    let brut = '';
    req.on('data', (morceau) => (brut += morceau));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const chemin = url.pathname;
      const repondre = (statut, json) => {
        res.writeHead(statut, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(json, null, 2));
      };
      if (chemin === '/essai') {
        const q = url.searchParams;
        if (q.has('raz')) {
          etat = depart();
          journal = [];
        }
        if (MAISONS[q.get('maison')]) etat.maison = q.get('maison');
        if (q.has('prix') && etat.joue) etat.joue.price = q.get('prix');
        if (q.has('description') && etat.joue) etat.joue.description = q.get('description');
        if (q.has('retirer')) etat.joue = null;
        if (q.has('envois')) etat.envois = q.get('envois') === '1';
        if (q.has('panne')) etat.panne = q.get('panne') === '1';
        return repondre(200, { ...etat });
      }
      if (chemin === '/journal') return repondre(200, journal);
      const corps = brut ? JSON.parse(brut) : undefined;
      if (req.method !== 'GET') journal.push({ methode: req.method, chemin, corps });

      if (chemin.endsWith('/restaurants/sites'))
        return repondre(200, { activeSiteId: site().id, sites: [site()] });
      if (chemin.endsWith('/entitlements'))
        return repondre(200, { restaurantId: site().id, capabilities: {} });
      if (chemin.endsWith('/connect/site'))
        return etat.panne
          ? repondre(503, { error: 'Indisponible' })
          : repondre(200, { revision: 1, draft: null, published: design(), history: [] });
      if (/\/restaurants\/[^/]+$/.test(chemin))
        return repondre(200, {
          ...site(),
          formattedAddress: '1 rue de l’Exemple, 44000 Nantes',
        });
      if (chemin.endsWith('/marketing/segments'))
        return repondre(200, {
          data: [
            segment('s1', 'Habitués', 'regulars_365d'),
            segment('s2', 'Clients VIP', 'vip_manual'),
            segment('s3', 'Visiteurs récents', 'first_visit_30d'),
          ],
        });
      if (chemin.endsWith('/marketing/campaigns/audience-preview'))
        return repondre(200, {
          candidateCount: 18,
          eligibleCount: 12,
          excludedByReason: {},
          sample: [],
        });
      if (chemin.endsWith('/marketing/fill-service/preview'))
        return repondre(200, { data: { status: 'PLANNED' } });
      if (chemin.endsWith('/marketing/providers/readiness'))
        return repondre(200, { data: { sendsEnabled: etat.envois } });
      if (req.method === 'POST' && chemin.endsWith('/marketing/campaigns'))
        return repondre(201, { data: { id: 'brouillon-d-essai' } });
      if (
        req.method === 'POST' &&
        /\/marketing\/campaigns\/[^/]+\/(prepare|send|schedule)$/.test(chemin)
      )
        return repondre(200, { data: {} });
      return repondre(404, { error: 'Non simulé dans cette recette.' });
    });
  })
  .listen(PORT, '127.0.0.1', () => {
    // eslint-disable-next-line no-console
    console.log(`Fausse API d'essai : http://127.0.0.1:${PORT}`);
  });
