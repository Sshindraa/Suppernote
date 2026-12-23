// Toutes les décisions, réévaluées à chaque affichage et quelle que soit la porte d'entrée.
// Les règles commerciales viennent de l'arbitre du dépôt (lot B), les photos du moteur E.8.
import {
  decideService,
  contactPressure,
  SERVICE_BOOK_CAPTURE_TOLERANCE_SECONDS as TOLERANCE,
  SERVICE_BOOK_MIN_COMPARABLES_FOR_COMPARISON as REFERENCES,
} from '../moteurs/arbitre.bundle.mjs';
import { refusal, framing } from '../../photography/experiments/decision/decide.mjs';
import { SUPPORTS } from './maisons.mjs';
import { COMPARABLES, COMPARABLES_VEILLE, WORLD } from './semaine.mjs';
import { remember, toDate, weekday, addDays } from './memoire.mjs';
import { occasion, clock } from './textes.mjs';

const range = (from, to) => Array.from({ length: to - from }, (_, i) => `c${from + i}`);
const dayName = (date) =>
  new Intl.DateTimeFormat('fr-FR', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`),
  );
export const sameDay = (m, date) => date === m.at.slice(0, 10);

/** « ce midi », « demain », « jeudi », « mardi 12 » : ce qu'on dirait à voix haute. */
export function when(m, date) {
  const gap = Math.round((Date.parse(date) - Date.parse(m.at.slice(0, 10))) / 864e5);
  if (gap === 0) return `ce ${m.house.period}`;
  if (gap === 1) return 'demain';
  return gap > 0 && gap < 7 ? dayName(date) : `${dayName(date)} ${Number(date.slice(8))}`;
}
export const Cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** La condition d'une invitation conditionnelle, nommée comme le service : « jeudi », « ce midi ». */
export const condition = (m, date) =>
  `${sameDay(m, date) ? when(m, date) : dayName(date)} reste en dessous de son rythme habituel`;
/** « jeudi midi » : un moment passé se nomme sans « ce » ni « demain ». */
const serviceName = (m, date) => `${dayName(date)} ${m.house.period}`;

export const over = (m, date) => m.at >= `${date}T${m.house.end}`;

export function openDates(m, count = 4) {
  const found = [];
  for (
    let date = m.at.slice(0, 10), i = 0;
    found.length < count && i < 15;
    date = addDays(date, 1), i++
  ) {
    if (m.house.openDays.includes(weekday(date)) && !over(m, date)) found.push(date);
  }
  return found;
}

/** La veille à l'heure habituelle de la maison, sinon le jour même à cette heure, sinon dans une heure. */
export function sendAt(m, date) {
  for (const usual of [`${addDays(date, -1)}T${m.house.sendHour}`, `${date}T${m.house.sendHour}`])
    if (usual > m.at) return usual;
  const later = new Date(toDate(m.at).getTime() + 3600_000 * 2); // +1 h locale (le décalage fixe est +1)
  return later.toISOString().slice(0, 16);
}

const regulars = (house, date) =>
  range(...(house.regulars[weekday(date)] ?? house.regulars.default));

/** Les contacts déjà pris : envois passés et e-mails validés qui partent vraiment. */
function contacts(m, journal, exceptId) {
  const sent = m.facts.pastSends.flatMap((s) =>
    s.contacts.map((id) => ({ customerId: id, at: toDate(s.sendAt), kind: 'ENVOYE' })),
  );
  for (const v of m.validations) {
    if (v.support !== 'email' || v.id === exceptId || !v.audience || !v.key.startsWith('service:'))
      continue;
    if (suspension(m, journal, v, { pressure: false })) continue; // retenu : personne ne l'a reçu
    sent.push(
      ...v.audience.map((id) => ({
        customerId: id,
        at: toDate(v.sendAt),
        kind: v.sendAt <= m.at ? 'ENVOYE' : 'PROGRAMME',
      })),
    );
  }
  return sent;
}

export function audience(m, journal, date, at, exceptId) {
  const eligibleIds = range(0, m.house.contacts);
  const p = contactPressure({
    eligibleIds,
    contacts: contacts(m, journal, exceptId),
    sendAt: toDate(at),
  });
  const usual = new Set(regulars(m.house, date));
  const free = new Set(p.free);
  return {
    ids: p.free,
    summary: {
      eligible: eligibleIds.length,
      free: p.free.length,
      protected: p.protected,
      uncertain: p.uncertain,
      slotRegulars: p.free.filter((id) => usual.has(id)).length,
      freeAgainAt: p.freeAgainAt,
      freeSince: p.freeSince,
      history: {
        attested: usual.size,
        bookedOnly: 0,
        none: eligibleIds.length - usual.size,
        protectedAttested: [...usual].filter((id) => !free.has(id)).length,
      },
    },
  };
}

const ok = (m, value) => ({ ok: true, restaurantId: m.houseKey, value });

/** L'arbitre du lot B, nourri par la mémoire. */
export function arbitrate(m, journal, date, { request = false } = {}) {
  const { house, facts } = m;
  const state = facts.closed[date]
    ? 'FERME'
    : facts.full[date]
      ? 'COMPLET'
      : facts.link.state === 'panne'
        ? 'INCERTAIN'
        : 'RESERVABLE';
  const probe = {
    state,
    minLeadTimeMinutes: house.leadMinutes,
    habitual: false,
    at: toDate(m.at),
    date,
    partySize: 2,
    slots: `${house.start} à ${house.end}`,
    closesAt: new Date(toDate(`${date}T${house.end}`).getTime() - house.leadMinutes * 60_000),
    late: {
      services: 0,
      web: { services: 0, reservations: 0 },
      other: { services: 0, reservations: 0 },
      unknown: { services: 0, reservations: 0 },
      overlap: 0,
      webOrUnknown: 0,
    },
  };
  const send = sendAt(m, date);
  const reading = facts.carnet[date];
  const past = COMPARABLES[m.houseKey][weekday(date)] ?? [];
  return decideService(
    { restaurantId: m.houseKey, now: toDate(m.at), bookingIntent: 'VOULU' },
    {
      key: `${date}:${house.period}`,
      nextCheckpoint: toDate(`${addDays(date, -1)}T${house.sendHour}`),
      booking: ok(m, probe),
      reception: ok(m, probe),
      send: { at: toDate(send), basis: 'DECLAREE' },
      target: ok(m, reading ? { confirmed: reading.confirmed, pending: reading.pending } : null),
      comparables: ok(
        m,
        past.map(([confirmed, h2], i) => ({
          date: addDays(date, -7 * (past.length - i)),
          confirmed,
          h2,
          origin: 'RELEVE',
        })),
      ),
      audience: ok(m, audience(m, journal, date, send).summary),
      offerConfirmed: Boolean(facts.dish[date]),
      request: request ? { offerConfirmed: Boolean(facts.dish[date]) } : undefined,
      declined: m.refusals.has(`service:${date}`),
    },
  );
}

/** Pourquoi ce qui est préparé ne doit pas partir tel quel. */
export function blockers(m, item, journal = [], { pressure = true } = {}) {
  const [kind, date] = item.key.split(':');
  const found = [];
  const add = (code, text) => found.push({ code, text });
  const day = Cap(when(m, date));
  if (kind === 'service') {
    if (m.facts.closed[date]) add('fermeture', `${day}, la maison est fermée.`);
    else if (m.facts.full[date]) add('complet', `${day} est complet : inutile d’inviter.`);
    if (over(m, date)) add('passe', 'Ce service est passé.');
    if (item.support === 'email' && m.facts.link.state === 'panne')
      add('lien', 'La réservation en ligne ne répond pas : le bouton mènerait à une erreur.');
    const now = occasion(m, item.key);
    const saved = item.snapshot;
    if (saved?.dishId && now.dishId !== saved.dishId) add('plat', 'Le plat annoncé a changé.');
    if (saved && m.house.priceLabel && now.priceCents !== saved.priceCents) {
      add(
        'prix',
        `La formule est passée de ${saved.priceCents / 100} € à ${now.priceCents / 100} €.`,
      );
    }
  }
  if (item.photoId) {
    const photo = m.photos.find((p) => p.id === item.photoId);
    if (!photo || photo.withdrawn) add('photo', 'La photo n’est plus autorisée.');
    else if (item.snapshot && photo.rights[item.support]?.state !== 'allowed')
      add('photo', 'La photo n’est pas autorisée sur ce format.');
  }
  if (pressure && kind === 'service' && item.support === 'email' && item.audience) {
    const free = new Set(audience(m, journal, date, item.sendAt, item.id).ids);
    // La liste validée part entière ou pas du tout : on ne l'ampute pas en silence.
    if (!item.audience.some((id) => free.has(id)))
      add('recente', 'Vos clients ont déjà reçu une invitation cette semaine.');
    else if (!item.audience.every((id) => free.has(id)))
      add(
        'recente',
        'Des destinataires ont reçu une invitation entre-temps : la liste validée ne peut plus partir.',
      );
  }
  return found;
}

/**
 * Le retard est-il encore établi à l'heure d'envoi ? La règle est celle de l'arbitre, nourrie par le relevé pris à
 * cette heure et des références lues à la même échéance. Sans les deux, on ne conclut rien.
 */
export function rhythmAt(m, date, at) {
  const reading = m.facts.releves
    .filter(
      (r) =>
        r.date === date &&
        toDate(at) - toDate(r.at) >= 0 &&
        toDate(at) - toDate(r.at) <= TOLERANCE * 1000,
    )
    .at(-1);
  if (!reading) return { state: 'inconnu', missing: 'releve' };
  const past =
    at.slice(0, 10) === date
      ? (COMPARABLES[m.houseKey][weekday(date)] ?? []).map(([, h2]) => [h2, h2])
      : (COMPARABLES_VEILLE[m.houseKey][weekday(date)] ?? []);
  if (past.length < REFERENCES) return { state: 'inconnu', missing: 'historique', reading };
  const probe = {
    state: 'RESERVABLE',
    minLeadTimeMinutes: m.house.leadMinutes,
    habitual: false,
    at: toDate(at),
    date,
    partySize: 2,
    slots: `${m.house.start} à ${m.house.end}`,
    closesAt: new Date(toDate(`${date}T${m.house.end}`).getTime() - m.house.leadMinutes * 60_000),
    late: {
      services: 0,
      web: { services: 0, reservations: 0 },
      other: { services: 0, reservations: 0 },
      unknown: { services: 0, reservations: 0 },
      overlap: 0,
      webOrUnknown: 0,
    },
  };
  // Le public, le lien et le complet sont contrôlés à part : ici, seul le remplissage est interrogé.
  const somebody = {
    eligible: 1,
    free: 1,
    protected: 0,
    uncertain: 0,
    slotRegulars: 1,
    freeAgainAt: null,
    freeSince: null,
    history: { attested: 1, bookedOnly: 0, none: 0, protectedAttested: 0 },
  };
  const d = decideService(
    { restaurantId: m.houseKey, now: toDate(at), bookingIntent: 'VOULU' },
    {
      key: `${date}:${m.house.period}`,
      nextCheckpoint: toDate(at),
      booking: ok(m, probe),
      reception: ok(m, probe),
      send: { at: toDate(at), basis: 'DECLAREE' },
      target: ok(m, { confirmed: reading.confirmed, pending: reading.pending }),
      comparables: ok(
        m,
        past.map(([confirmed, h2], i) => ({
          date: addDays(date, -7 * (past.length - i)),
          confirmed,
          h2,
          origin: 'RELEVE',
        })),
      ),
      audience: ok(m, somebody),
      offerConfirmed: true,
    },
  );
  const state =
    d.reason === 'SOUS_LE_RYTHME'
      ? 'retard'
      : ['DANS_LE_RYTHME', 'EN_ATTENTE_DE_CONFIRMATION', 'PROGRESSION_HABITUELLE'].includes(
            d.reason,
          )
        ? 'rattrape'
        : 'inconnu';
  return { state, reading, low: Math.min(...past.map(([c]) => c)) };
}

const CAUSE = {
  prix: 'après le changement de prix',
  plat: 'après le changement de plat',
  photo: 'après le retrait du droit sur la photo',
  lien: 'parce que la réservation en ligne ne répondait pas',
  complet: 'parce que le service était complet',
  fermeture: 'à cause de la fermeture',
  recente: 'parce que vos clients venaient d’être invités',
  rythme: 'parce que le service avait retrouvé son rythme habituel',
  comparaison: 'faute de relevé à jour',
};

/**
 * Le premier moment, entre la validation et l'envoi, où quelque chose s'y est opposé. Un envoi retenu le reste :
 * rien ne repart seul quand le fait redevient comme avant.
 */
export function suspension(m, journal, v, { pressure = true } = {}) {
  if (!v.sendAt) return null;
  const reached = v.sendAt <= m.at;
  const until = reached ? v.sendAt : m.at;
  const times = [
    ...new Set(
      [...WORLD, ...journal]
        .filter((e) => e.house === m.houseKey && e.at > v.validatedAt && e.at <= until)
        .map((e) => e.at)
        .concat(until),
    ),
  ].sort();
  for (const at of times) {
    const t = at === m.at ? m : remember(m.houseKey, at, journal, m.reglages);
    const reasons = blockers(t, v, journal, { pressure: pressure && at === v.sendAt }).filter(
      (r) => r.code !== 'passe' || at === v.sendAt,
    );
    if (reasons.length) return { at, reasons };
  }
  if (!reached || v.intent !== 'rythme') return null;
  const [, date] = v.key.split(':');
  const check = rhythmAt(
    v.sendAt === m.at ? m : remember(m.houseKey, v.sendAt, journal, m.reglages),
    date,
    v.sendAt,
  );
  if (check.state === 'retard') return null;
  const day = serviceName(m, date);
  const text =
    check.state === 'rattrape'
      ? `${Cap(day)} a retrouvé son rythme habituel.`
      : check.missing === 'historique'
        ? `Pas assez de références à cette heure : impossible de savoir si ${day} a rattrapé son rythme.`
        : `Il manque le relevé de ${dayName(v.sendAt.slice(0, 10))} à ${clock(v.sendAt.slice(11))} : impossible de savoir si ${day} a rattrapé son rythme.`;
  return {
    at: v.sendAt,
    reasons: [{ code: check.state === 'rattrape' ? 'rythme' : 'comparaison', text }],
  };
}

/** Où en est ce qui a été validé. Rien ne part si les faits ont changé. */
export function follow(m, journal, v) {
  if (!v.sendAt) {
    const reasons = blockers(m, v, journal);
    return { ...v, state: reasons.length ? 'a_revoir' : 'prete', reasons };
  }
  const reached = v.sendAt <= m.at;
  const held = suspension(m, journal, v);
  const state = held ? (reached ? 'non_partie' : 'a_revoir') : reached ? 'envoyee' : 'programmee';
  const history =
    held &&
    `Envoi suspendu${reached ? ` ${dayName(v.sendAt.slice(0, 10))}` : ''} ${CAUSE[held.reasons[0].code]}.`;
  return { ...v, state, reasons: held?.reasons ?? [], history: held ? history : null };
}

/** Ce qu'on peut dire d'une photo, sans présumer qu'il faut communiquer. */
export function assessPhoto(m, journal, photo) {
  if (!photo.dishId) return { outcome: 'rien', reason: 'salle' };
  const date = Object.entries(m.facts.dish)
    .filter(([d, f]) => f.dishId === photo.dishId && d >= m.at.slice(0, 10) && !over(m, d))
    .map(([d]) => d)
    .sort()[0];
  if (!date) return { outcome: 'rien', reason: 'carte' };
  const key = `service:${date}`;
  if (m.facts.closed[date]) return { outcome: 'rien', reason: 'SERVICE_FERME', date, key };
  if (m.facts.full[date]) return { outcome: 'rien', reason: 'SERVICE_COMPLET', date, key };
  if (m.validations.some((v) => v.key === key))
    return { outcome: 'rien', reason: 'prevu', date, key, override: true };
  const d = arbitrate(m, journal, date);
  const spontaneous = m.reglages.mode === 'experimental';
  if (d.choice === 'SOLLICITER' && (spontaneous || !d.observation))
    return { outcome: 'inviter', reason: d.reason, date, key, decision: d };
  // Une photo se montre sans solliciter personne ; l'annonce à la demande n'est offerte que si rien ne s'y oppose.
  const free = audience(m, journal, date, sendAt(m, date)).ids.length > 0;
  const factual = [
    'REFUS_GERANT',
    'LIEN_INVERIFIABLE',
    'LECTURE_RESERVATION',
    'LIEN_BLOQUE',
    'PUBLIC_DEJA_SOLLICITE',
    'PERSONNE_A_SOLLICITER',
  ];
  return {
    outcome: 'rien',
    reason: spontaneous || factual.includes(d.reason) ? d.reason : 'neutre',
    date,
    key,
    decision: d,
    override: free && m.facts.link.state === 'ok',
  };
}

export function reason(m, journal, date, d) {
  const day = when(m, date);
  const D = Cap(day);
  const reading = m.facts.carnet[date];
  const past = COMPARABLES[m.houseKey][weekday(date)] ?? [];
  const low = past.length ? Math.min(...past.map(([c]) => c)) : null;
  switch (d) {
    case 'SOUS_LE_RYTHME':
    case 'OFFRE_A_CONFIRMER':
      return `${D} démarre doucement : ${reading.confirmed} couverts réservés, d’habitude au moins ${low} à ce stade.`;
    case 'DANS_LE_RYTHME':
      return `${D} se remplit comme d’habitude.`;
    case 'PROGRESSION_HABITUELLE':
    case 'EN_ATTENTE_DE_CONFIRMATION':
      return `${D} suit sa progression habituelle.`;
    case 'SERVICE_COMPLET':
      return `${D} est complet.`;
    case 'SERVICE_FERME':
      return `Fermé ${day}.`;
    case 'RELEVE_ABSENT':
      return `Trop tôt pour juger ${day}.`;
    case 'MOINS_DE_QUATRE_COMPARABLES':
    case 'CONSTAT_DESCRIPTIF':
      return `Pas assez d’historique pour juger ${day}. Rien n’est proposé au hasard.`;
    case 'PUBLIC_DEJA_SOLLICITE':
    case 'TROP_TARD_POUR_CE_SERVICE':
    case 'PERSONNE_A_SOLLICITER':
      return `Vos clients ont déjà reçu une invitation cette semaine : pas de nouvel e-mail pour ${day}.`;
    case 'AUCUN_HABITUE_LIBRE':
      return `Les habitués du ${dayName(date)} ont déjà été sollicités : trop peu de monde à prévenir.`;
    case 'LIEN_INVERIFIABLE':
    case 'LECTURE_RESERVATION':
    case 'LIEN_BLOQUE':
      return 'La réservation en ligne ne répond pas : rien ne part.';
    case 'REFUS_GERANT':
      return `Vous avez écarté ${day}.`;
    case 'prevu':
      return `Une invitation est déjà prévue pour ${day}.`;
    case 'neutre':
      return '';
    case 'carte':
      return 'Ce plat n’est pas à la carte dans les prochains jours.';
    case 'salle':
      return 'Une photo de la maison n’annonce rien à elle seule.';
    default:
      return `Rien à envoyer pour ${day}.`;
  }
}

/** « Pourquoi » en trois faits au plus. */
export function facts(m, journal, date) {
  const reading = m.facts.carnet[date];
  const past = COMPARABLES[m.houseKey][weekday(date)] ?? [];
  const list = [];
  if (reading && past.length)
    list.push(
      `${reading.confirmed} couverts réservés ; les ${past.length} mêmes jours précédents : de ${Math.min(...past.map(([c]) => c))} à ${Math.max(...past.map(([c]) => c))}.`,
    );
  const a = audience(m, journal, date, sendAt(m, date)).summary;
  list.push(
    `${a.free} clients peuvent recevoir un e-mail, dont ${a.slotRegulars} habitués du ${dayName(date)}.`,
  );
  list.push(
    m.facts.link.state === 'ok'
      ? 'Réservation en ligne vérifiée.'
      : 'Réservation en ligne en panne.',
  );
  return list;
}

const SEND = (m, at) =>
  `${when(m, at.slice(0, 10)) === `ce ${m.house.period}` ? 'aujourd’hui' : when(m, at.slice(0, 10))} à ${clock(at.slice(11))}`;
export { SEND as sendLabel, serviceName };

const nameOf = (key, m) => {
  const [kind, date] = key.split(':');
  return kind === 'fermeture' ? `fermeture de ${when(m, date)}` : `invitation de ${when(m, date)}`;
};

/**
 * L'accueil : une seule chose à décider en avant, le reste en lignes. « Pris en charge » ne liste que ce que
 * Studio a programmé, envoyé, préparé ou retenu. Ses silences et ses observations vont au banc (silent, observed).
 */
export function today(houseKey, at, journal, reglages) {
  const m = { ...remember(houseKey, at, journal, reglages), journal };
  const decide = [],
    later = [],
    handled = [],
    silent = [],
    observed = [];
  const followed = m.validations.map((v) => follow(m, journal, v));
  const settled = new Set(followed.map((v) => v.key));
  const yesterday = addDays(at.slice(0, 10), -1);

  for (const v of followed) {
    const [kind, date] = v.key.split(':');
    const label = Cap(nameOf(v.key, m));
    const item = { key: v.key, id: v.id, support: v.support };
    if (v.state === 'a_revoir' || v.state === 'non_partie') {
      if (date < yesterday) continue;
      // Ce qui rend la relecture inutile aujourd'hui, quelle qu'ait été la raison de la retenue.
      const moot = over(m, date)
        ? `Le service de ${serviceName(m, date)} est passé.`
        : kind === 'service' && m.facts.closed[date]
          ? `${Cap(serviceName(m, date))} : la maison est fermée.`
          : kind === 'service' && m.facts.full[date]
            ? `${Cap(serviceName(m, date))} est complet.`
            : v.reasons[0].code === 'rythme'
              ? v.reasons[0].text
              : null;
      if (moot) {
        const outcome =
          v.support !== 'email'
            ? 'Ne la publiez pas.'
            : v.state === 'non_partie'
              ? 'L’invitation n’est pas partie.'
              : 'L’invitation ne partira pas.';
        handled.push({
          type: 'retenu',
          ...item,
          text: `${moot} ${kind === 'fermeture' ? 'L’annonce n’est pas partie.' : outcome}`,
        });
      } else {
        // La raison de la retenue reste celle du moment, même si le fait est depuis redevenu comme avant.
        const still =
          v.reasons[0].code === 'comparaison' ||
          blockers(m, v, journal).some((r) => r.code === v.reasons[0].code);
        const why = !v.sendAt
          ? `${v.reasons[0].text} À ne pas publier telle quelle.`
          : !still
            ? `${v.history} Ce n’est plus le cas : relisez avant de reprogrammer.`
            : v.reasons[0].code === 'comparaison'
              ? `${v.history.split(' faute')[0]}. ${v.reasons[0].text}`
              : v.state === 'non_partie'
                ? `${v.history} ${v.reasons[0].text}`
                : `${v.reasons[0].text} L’envoi est suspendu tant que vous n’avez pas relu.`;
        decide.push({
          type: 'revoir',
          date,
          ...item,
          title: `${label} : à revoir`,
          why,
          action: kind === 'fermeture' ? 'Relire l’annonce' : 'Relire l’invitation',
        });
      }
    } else if (over(m, date)) continue;
    else if (v.state === 'programmee') {
      const only = v.intent === 'rythme' ? `, seulement si ${condition(m, date)}` : '';
      handled.push({
        type: 'programme',
        ...item,
        text: `${label} : programmée pour ${SEND(m, v.sendAt)}${only} (simulation).`,
      });
    } else if (v.state === 'envoyee')
      handled.push({
        type: 'envoye',
        ...item,
        text: `${label} : envoyée ${SEND(m, v.sendAt)} (simulation).`,
      });
    else
      handled.push({
        type: 'prete',
        ...item,
        text: `${Cap(SUPPORTS[v.support][0].toLowerCase())} de ${when(m, date)} : prête à publier par vous.`,
      });
  }

  if (m.facts.link.state === 'panne') {
    decide.push({
      type: 'lien',
      key: 'lien',
      title: 'La réservation en ligne ne répond plus',
      why: 'Vos clients ne peuvent pas réserver en ligne. Aucune invitation ne part tant que c’est le cas.',
      action: 'Vérifier à nouveau',
    });
  }
  for (const [date] of Object.entries(m.facts.closed)) {
    const key = `fermeture:${date}`;
    if (
      date >= at.slice(0, 10) &&
      !settled.has(key) &&
      !m.refusals.has(key) &&
      !m.drafts.has(key)
    ) {
      decide.push({
        type: 'fermeture',
        key,
        date,
        title: `Fermé ${when(m, date)} : prévenir vos clients`,
        why: 'La fermeture est inscrite dans vos réglages. Rien n’a encore été annoncé.',
        action: 'Préparer l’annonce',
      });
    }
  }
  for (const date of openDates(m)) {
    const key = `service:${date}`;
    if (settled.has(key) || m.drafts.has(key)) continue;
    const d = arbitrate(m, journal, date);
    const why = reason(m, journal, date, d.reason);
    if (d.choice !== 'SOLLICITER') silent.push({ key, date, code: d.reason, text: why });
    else if (d.observation && m.reglages.mode !== 'experimental')
      observed.push({ key, date, code: d.reason, text: why });
    else
      decide.push({
        type: 'inviter',
        key,
        date,
        title: `Une invitation pour ${when(m, date)}`,
        why,
        action: 'Préparer l’invitation',
        facts: facts(m, journal, date),
      });
  }
  for (const [key, draft] of m.drafts) {
    const [, date] = key.split(':');
    if (over(m, date)) continue;
    const stop = blockers(m, draft, journal, { pressure: false }).filter((r) =>
      ['complet', 'fermeture'].includes(r.code),
    );
    // Un brouillon que la situation rend inutile reste gardé, sans demander qu'on s'en occupe.
    if (!stop.length)
      later.push({ type: 'brouillon', key, text: `Brouillon : ${nameOf(key, m)}.` });
  }
  // Ce qui expire le plus tôt passe devant : la panne, puis ce qui devait partir, puis la date.
  const rank = (i) => (i.type === 'lien' ? '0' : i.type === 'revoir' ? '1' : `2${i.date}`);
  const [primary, ...others] = decide.sort((a, b) => rank(a).localeCompare(rank(b)));
  later.unshift(...others.map((item) => ({ ...item, text: item.title })));
  return {
    m,
    primary: primary ?? null,
    later,
    handled: handled.slice(0, 5),
    silent,
    observed,
    followed,
  };
}

/** Format possible pour cette photo, sinon la raison. */
export function photoFits(photo, support) {
  if (!photo || photo.withdrawn) return false;
  return Boolean(framing({ quality: photo.quality }, { support, aspect: SUPPORTS[support][1] }));
}
export { refusal };
