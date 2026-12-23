// La mémoire commune aux deux parcours. Rien n'est écrit « en place » : les faits du monde (semaine
// simulée) et les gestes du restaurateur (journal) sont rejoués jusqu'à l'instant demandé.
// Chaque information garde sa provenance, sa portée et sa validité.
import { HOUSES } from './maisons.mjs';
import { WORLD } from './semaine.mjs';

export const toDate = (at) => new Date(`${at}:00+01:00`); // heure d'hiver à Paris
export const weekday = (date) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
export const addDays = (date, n) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

const upTo = (list, at) =>
  list
    .filter((e) => e.at <= at)
    .map((e, i) => [e, i])
    .sort(([a, i], [b, j]) => a.at.localeCompare(b.at) || i - j)
    .map(([e]) => e);

/** Réglages du banc : mode d'affichage des propositions, et contenu du relevé à l'heure d'envoi. */
export const REGLAGES = { mode: 'pilote', releve: 'retard' };

export function remember(houseKey, at, journal = [], reglages = REGLAGES, world = WORLD) {
  const house = HOUSES[houseKey];
  const facts = {
    releves: [],
    dish: {},
    price: null,
    carnet: {},
    full: {},
    closed: {},
    link: { state: 'ok', source: 'vérification du lien', at: null },
    pastSends: [],
  };
  const photos = new Map();
  const drafts = new Map();
  const validations = new Map(); // clé « occasion|support »
  const cancelled = new Set();
  const refusals = new Map();
  const preferences = {};
  const events = upTo(
    [...world.filter((e) => e.house === houseKey), ...journal.filter((e) => e.house === houseKey)],
    at,
  );

  for (const e of events) {
    const stamp = { source: e.source ?? 'vous', at: e.at };
    const photo = e.photoId && photos.get(e.photoId);
    switch (e.type) {
      case 'carte':
        facts.dish[e.date] = { dishId: e.dish, status: 'confirme', ...stamp };
        break;
      case 'prix':
        facts.price = { value: e.value, status: 'confirme', ...stamp };
        break;
      case 'carnet':
        facts.carnet[e.date] = { confirmed: e.confirmed, pending: e.pending, ...stamp };
        break;
      case 'releve_envoi':
        if (reglages.releve !== 'absent')
          facts.releves.push({
            date: e.date,
            confirmed: reglages.releve === 'rythme' ? e.rythme : e.retard,
            pending: 0,
            ...stamp,
          });
        break;
      case 'complet':
        facts.full[e.date] = stamp;
        break;
      case 'fermeture':
        facts.closed[e.date] = stamp;
        break;
      case 'lien':
        facts.link = { state: e.state, ...stamp };
        break;
      case 'envoi_passe':
        facts.pastSends.push({ sendAt: e.sendAt, contacts: range(e.contacts), ...stamp });
        break;
      case 'droit_retire':
        for (const p of photos.values())
          if (p.dishId === e.dish) Object.assign(p, { withdrawn: { ...stamp } });
        break;
      case 'photo':
        photos.set(e.photoId, {
          id: e.photoId,
          houseId: houseKey,
          takenAt: e.at,
          provenance: e.provenance,
          version: e.version,
          hasCorrected: e.hasCorrected,
          quality: e.quality,
          demo: e.demo,
          dishId: null,
          dishSource: null,
          rights: {},
          deleted: false,
          withdrawn: null,
        });
        break;
      case 'photo_dish':
        // Une déduction ne remplace jamais une confirmation.
        if (photo && !(photo.dishSource === 'confirme' && e.certainty === 'deduit'))
          Object.assign(photo, { dishId: e.dishId, dishSource: e.certainty });
        break;
      case 'photo_version':
        if (photo) photo.version = e.version;
        break;
      case 'photo_right':
        if (photo) photo.rights[e.support] = { state: 'allowed', ...stamp };
        break;
      case 'photo_withdrawn':
        if (photo) photo.withdrawn = stamp;
        break;
      case 'photo_deleted':
        if (photo) photo.deleted = true;
        break;
      case 'draft':
        drafts.set(e.key, { ...drafts.get(e.key), ...e.draft, key: e.key, savedAt: e.at });
        break;
      case 'draft_deleted':
        drafts.delete(e.key);
        break;
      case 'validation':
        validations.set(`${e.key}|${e.support}`, {
          ...e.validation,
          id: e.id,
          key: e.key,
          support: e.support,
          validatedAt: e.at,
        });
        cancelled.delete(e.id);
        refusals.delete(e.key);
        drafts.delete(e.key);
        break;
      case 'cancel':
        cancelled.add(e.validationId);
        break;
      case 'refusal':
        refusals.set(e.key, stamp);
        drafts.delete(e.key);
        break;
      case 'preference':
        preferences[e.name] = { value: e.value, ...stamp, source: 'vous', scope: house.name };
        break;
      case 'fact':
        if (e.name === 'prix')
          facts.price = { value: e.value, status: 'confirme', source: 'vous', at: e.at };
        if (e.name === 'plat')
          facts.dish[e.date] = { dishId: e.dishId, status: 'confirme', source: 'vous', at: e.at };
        break;
    }
  }
  return {
    houseKey,
    house,
    at,
    facts,
    reglages: { ...REGLAGES, ...reglages },
    photos: [...photos.values()].filter((p) => !p.deleted),
    drafts,
    refusals,
    preferences,
    validations: [...validations.values()].filter((v) => !cancelled.has(v.id)),
  };
}

const range = ([from, to]) => Array.from({ length: to - from }, (_, i) => `c${from + i}`);

/** La mémoire dite à plat, pour le banc : ce qui est su, d'où, pour quoi et jusqu'à quand. */
export function inventory(m) {
  const { house, facts } = m;
  const dish = (id) => house.dishes[id]?.name ?? id;
  const today = m.at.slice(0, 10);
  const rows = [];
  const row = (kind, what, source, scope, until = 'jusqu’à correction') =>
    rows.push({ kind, what, source, scope, until });
  for (const [date, f] of Object.entries(facts.dish))
    if (date >= today)
      row(
        'Fait confirmé',
        `Plat : ${dish(f.dishId)}`,
        f.source,
        `service du ${date}`,
        `fin du service du ${date}`,
      );
  if (facts.price)
    row(
      'Fait confirmé',
      `Formule à ${facts.price.value / 100} €`,
      facts.price.source,
      house.name,
      house.priceLabel ? 'jusqu’au prochain changement' : 'non affiché',
    );
  for (const [date, f] of Object.entries(facts.carnet))
    if (date >= today)
      row(
        'Fait confirmé',
        `${f.confirmed} couverts réservés`,
        f.source,
        `service du ${date}`,
        'jusqu’au prochain relevé',
      );
  for (const r of facts.releves)
    if (r.date >= today)
      row(
        'Fait confirmé',
        `${r.confirmed} couverts à l’heure d’envoi`,
        r.source,
        `service du ${r.date}`,
        `lu le ${r.at.slice(0, 10)} à ${r.at.slice(11)}, valable 5 minutes`,
      );
  for (const [date, f] of Object.entries(facts.full))
    if (date >= today)
      row('Fait confirmé', 'Service complet', f.source, `service du ${date}`, date);
  for (const [date, f] of Object.entries(facts.closed))
    if (date >= today) row('Fait confirmé', 'Fermeture', f.source, `service du ${date}`, date);
  row(
    'Fait confirmé',
    facts.link.state === 'ok' ? 'Réservation en ligne disponible' : 'Réservation en ligne en panne',
    facts.link.source,
    house.name,
    'prochaine vérification',
  );
  for (const p of m.photos) {
    row(
      p.dishSource === 'confirme' ? 'Fait confirmé' : 'Information déduite',
      `Photo du ${p.takenAt.slice(0, 10)} : ${p.dishId ? dish(p.dishId) : 'sujet inconnu'}${p.demo ? ' (démonstration)' : ''}`,
      p.dishSource === 'confirme' ? 'vous' : 'reconnaissance simulée',
      'cette photo',
    );
    for (const [support, r] of Object.entries(p.rights))
      row(
        'Autorisation',
        `Photo utilisable : ${support}`,
        r.source,
        'cette photo, ce support',
        'jusqu’au retrait',
      );
    if (p.withdrawn)
      row(
        'Autorisation',
        'Droit retiré',
        p.withdrawn.source,
        'cette photo, tous supports',
        'définitif',
      );
  }
  for (const d of Object.values(house.dishes))
    row(
      'Version de plat',
      `${d.name}, version ${d.version}`,
      'carte',
      house.name,
      'jusqu’à un changement de recette',
    );
  for (const s of facts.pastSends)
    row(
      'Communication précédente',
      `${s.contacts.length} clients invités`,
      s.source,
      `le ${s.sendAt.slice(0, 10)}`,
      '168 heures pour la fréquence',
    );
  for (const v of m.validations)
    row(
      'Communication précédente',
      `${v.support} validé pour ${v.key}`,
      'vous',
      v.key,
      v.sendAt ?? 'à publier par vous',
    );
  for (const [key, d] of m.drafts)
    row('Brouillon', `${key} (${d.support})`, 'vous', key, 'jusqu’à validation ou abandon');
  for (const [key] of m.refusals)
    row('Décision', `Écarté : ${key}`, 'vous', key, 'cette occasion seulement');
  if (m.preferences.mot)
    row(
      'Préférence éditoriale',
      m.preferences.mot.value ? `Phrase : « ${m.preferences.mot.value} »` : 'Pas de phrase ajoutée',
      'vous',
      house.name,
    );
  row(
    'Identité artistique',
    house.identityName,
    'direction approuvée',
    house.name,
    'jusqu’à nouvelle direction',
  );
  return rows;
}
