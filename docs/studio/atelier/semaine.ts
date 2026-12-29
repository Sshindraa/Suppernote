/**
 * La semaine fictive de l'atelier, créée par les routes du produit. Les états qu'on ne peut pas
 * produire sans attendre (envois passés, interruption, brouillon ancien) sont écrits en base.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import * as m from '../recette-pilote/monde';

const DAY = 86_400_000;
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
/** Étude synthétique du dépôt, utilisée seulement pour le plat qu'elle représente. */
const TAGLIOLINI = `data:image/jpeg;base64,${readFileSync(
  new URL('../integrated-experience/photos-demo/tagliolini-synthetique.jpg', import.meta.url),
).toString('base64')}`;

const iso = (date: Date) => date.toISOString().slice(0, 10);
const jourDe = (day: string) => JOURS[new Date(`${day}T12:00:00Z`).getUTCDay()]!;
/** Dans `days` jours au moins, un jour d'ouverture (mardi à samedi), à l'heure de Paris. */
function envoi(days: number, time = '10:00') {
  let at = new Date(Date.now() + days * DAY);
  while ([0, 1].includes(at.getUTCDay())) at = new Date(at.getTime() + DAY);
  return m.paris(iso(at), time);
}
/** Le premier `jour` qui suit `apres`. */
function prochain(jour: string, apres: Date) {
  let at = new Date(apres.getTime() + DAY);
  while (JOURS[at.getUTCDay()] !== jour) at = new Date(at.getTime() + DAY);
  return iso(at);
}

const CLIENTS =
  `Camille Louise Hugo Inès Gabriel Manon Arthur Chloé Jules Léa Adam Sarah Louis Jade Raphaël Zoé
  Nathan Alice Paul Romane Victor Emma Théo Anna Maxime Juliette Antoine Clara Simon Lucie Martin
  Nina Oscar Eva Marius Rose Félix Agathe Basile Margot`.split(/\s+/);

/** Une couleur par annonce, comme sur les maquettes. Le produit, lui, n'en a qu'une par maison. */
const TEINTES = {
  bleu: { paper: '#c1d9f6', accent: '#152f66' },
  jaune: { paper: '#ffdf80', accent: '#552216' },
  rose: { paper: '#f6b6ab', accent: '#701e29' },
  vert: { paper: '#c5e1b4', accent: '#164333' },
  sable: { paper: '#f0d7ae', accent: '#532210' },
  lilas: { paper: '#e0d1ee', accent: '#4c2854' },
};

export async function semer() {
  const restaurant = await m.creerRestaurant({ nom: 'La Cantine du Coin' });
  await m.db.$executeRaw`UPDATE restaurants SET id = 'atelier-demo' WHERE id = ${restaurant.id}`;
  restaurant.id = 'atelier-demo';
  const clients = await m.invites(restaurant, 40);
  for (const [i, client] of clients.entries()) {
    await m.db.customer.update({ where: { id: client.id }, data: { name: CLIENTS[i] } });
  }

  const carte = (prix: string) => ({
    // Sans la liste des rubriques masquées, la carte est tenue pour masquée.
    hidden: [],
    menu: [
      {
        name: 'Plats',
        image: '',
        dishes: [
          { name: 'Blanquette de veau', price: '17', description: '', image: '' },
          { name: 'Parmentier de canard', price: prix, description: '', image: '' },
          { name: 'Pot-au-feu', price: '18', description: '', image: '' },
          { name: 'Tagliolini à la truffe', price: '24', description: '', image: '' },
        ],
      },
    ],
  });
  const avant = { design: carte('18'), at: new Date(Date.now() - 60 * DAY).toISOString() };
  const publiee = { published: carte('19'), history: [avant] };
  await m.db.connectSite.upsert({
    where: { restaurantId: restaurant.id },
    create: { restaurantId: restaurant.id, ...publiee },
    update: publiee,
  });

  async function annonce(options: {
    nom: string;
    titre: string;
    objet: string;
    phrase: string;
    teinte: keyof typeof TEINTES;
    groupe: [number, number];
    service?: { date: string; service: 'midi' | 'soir' };
    photo?: string;
  }) {
    const segment = await m.gerant(restaurant, 'POST', '/marketing/segments', {
      name: `Habitués ${randomUUID().slice(0, 8)}`,
      definition: {
        version: 1,
        operator: 'AND',
        conditions: [{ field: 'isVip', op: 'EQ', value: true }],
      },
    });
    const reponse = await m.gerant(restaurant, 'POST', '/marketing/campaigns', {
      name: options.nom,
      objective: 'Annoncer un plat',
      channel: 'EMAIL',
      segmentId: segment.corps.data.id,
      subject: options.objet,
      // La composition par défaut du composeur.
      bodyTemplate: `Bonjour {{customer.firstName}},\n\n${options.phrase}\n\n{{reservationLink}}\n\nÀ bientôt,\n{{restaurant.name}}\n\n{{unsubscribeUrl}}`,
      photo: options.photo,
      house: {
        shape: 'feuille',
        ...TEINTES[options.teinte],
        name: 'La Cantine du Coin',
        signature: 'Cuisine de marché',
        headline: options.titre,
        day: options.service ? jourDe(options.service.date) : '',
      },
      ...(options.service ? { targetService: options.service } : {}),
    });
    expect(reponse.statut, JSON.stringify(reponse.corps)).toBe(201);
    const id = reponse.corps.data.id as string;
    // Chaque annonce a son public : on retire les autres de la liste capturée à la création.
    const garder = clients.slice(...options.groupe).map((c) => c.id);
    await m.db.campaignAudienceMember.deleteMany({
      where: { campaignId: id, customerId: { notIn: garder } },
    });
    await m.db.marketingCampaign.update({ where: { id }, data: { audienceCount: garder.length } });
    return id;
  }
  const programmer = async (id: string, quand: Date) => {
    const reponse = await m.programmer(restaurant, id, quand);
    expect(reponse.statut, JSON.stringify(reponse.corps)).toBe(200);
  };

  const departs = { blanquette: envoi(1), carte: envoi(2), samedi: envoi(9) };
  const blanquette = await annonce({
    nom: 'La blanquette du jeudi',
    titre: 'Blanquette de veau',
    objet: 'La blanquette revient, 17 €',
    phrase: 'La blanquette de veau est de retour, à 17 €.',
    teinte: 'bleu',
    groupe: [0, 14],
    service: { date: prochain('jeudi', departs.blanquette), service: 'midi' },
  });
  await programmer(blanquette, departs.blanquette);
  const nouvelleCarte = await annonce({
    nom: 'La carte d’hiver',
    titre: 'La carte d’hiver',
    objet: 'La carte d’hiver arrive',
    phrase: 'La carte d’hiver est prête, venez la découvrir.',
    teinte: 'jaune',
    groupe: [2, 12],
  });
  await programmer(nouvelleCarte, departs.carte);
  const samedi = await annonce({
    nom: 'Le parmentier du samedi soir',
    titre: 'Parmentier de canard',
    objet: 'Parmentier de canard, 18 €',
    phrase: 'Le parmentier de canard vous attend, à 18 €.',
    teinte: 'sable',
    groupe: [14, 22],
    service: { date: prochain('samedi', departs.samedi), service: 'soir' },
  });
  await programmer(samedi, departs.samedi);
  const midi = await annonce({
    nom: 'Le parmentier du midi',
    titre: 'Parmentier de canard',
    objet: 'Au déjeuner, le parmentier à 18 €',
    phrase: 'Au déjeuner, le parmentier de canard est à 18 €.',
    teinte: 'vert',
    groupe: [22, 28],
  });

  const desserts = await annonce({
    nom: 'Les desserts d’automne',
    titre: 'Tarte aux poires',
    objet: 'Les desserts d’automne',
    phrase: 'La tarte aux poires est revenue.',
    teinte: 'lilas',
    groupe: [28, 32],
  });
  const vieux = new Date(Date.now() - 40 * DAY);
  await m.db.marketingCampaign.update({
    where: { id: desserts },
    data: { createdAt: vieux, updatedAt: vieux },
  });

  const vignerons = await annonce({
    nom: 'La soirée des vignerons',
    titre: 'Soirée vignerons',
    objet: 'La soirée des vignerons',
    phrase: 'Les vignerons passent à table avec nous.',
    teinte: 'rose',
    groupe: [28, 40],
    service: { date: prochain('vendredi', envoi(14)), service: 'soir' },
  });
  expect(
    (await m.gerant(restaurant, 'POST', `/marketing/campaigns/${vignerons}/prepare`)).statut,
  ).toBe(200);
  const lignes = await m.db.campaignMessage.findMany({ where: { campaignId: vignerons } });
  for (const { id } of lignes.slice(0, 5)) {
    await m.db.campaignMessage.update({
      where: { id },
      data: { status: 'ACCEPTED', acceptedAt: new Date(Date.now() - 9 * DAY) },
    });
  }
  await m.db.marketingCampaign.update({
    where: { id: vignerons },
    data: { status: 'PAUSED', lastErrorCode: 'CAMPAIGN_OUTSIDE_HOURS', acceptedCount: 5 },
  });

  for (const [nom, titre, teinte, jours, photo] of [
    ['Le retour du pot-au-feu', 'Pot-au-feu', 'sable', 10, undefined],
    ['Les tagliolini à la truffe', 'Tagliolini à la truffe', 'vert', 22, TAGLIOLINI],
  ] as const) {
    const id = await annonce({
      nom,
      titre,
      objet: nom,
      phrase: 'Nous vous attendons.',
      teinte,
      groupe: [0, 20],
      photo,
    });
    expect((await m.gerant(restaurant, 'POST', `/marketing/campaigns/${id}/prepare`)).statut).toBe(
      200,
    );
    const quand = m.paris(iso(new Date(Date.now() - jours * DAY)), '10:00');
    const messages = await m.db.campaignMessage.findMany({ where: { campaignId: id } });
    for (const [i, message] of messages.entries()) {
      await m.db.campaignMessage.update({
        where: { id: message.id },
        data: { status: i < 16 ? 'DELIVERED' : 'ACCEPTED', acceptedAt: quand },
      });
    }
    await m.db.marketingCampaign.update({
      where: { id },
      data: { status: 'SENT', completedAt: quand, acceptedCount: messages.length },
    });
    const reservation = await m.db.reservation.create({
      data: {
        restaurantId: restaurant.id,
        customerId: clients[1]!.id,
        customerName: 'Fictif',
        customerPhone: clients[1]!.telephone,
        partySize: 4,
        reservedAt: new Date(quand.getTime() + 2 * DAY),
        status: 'CONFIRMED',
        state: 'CONFIRMED',
      },
    });
    await m.db.marketingConversion.create({
      data: {
        campaignId: id,
        customerId: clients[1]!.id,
        reservationId: reservation.id,
        conversionType: 'RESERVATION_CREATED',
        conversionKey: `atelier-${jours}`,
        attributedAt: quand,
      },
    });
  }

  return {
    restaurant,
    ids: { blanquette, nouvelleCarte, samedi, midi, desserts, vignerons },
  };
}
