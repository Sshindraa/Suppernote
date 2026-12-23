/**
 * Arbitre expérimental : faut-il solliciter le gérant, attendre, ou vérifier la réservation ?
 * Fonction pure. Elle ne lit ni le nom d'une maison ni une date de scénario, et n'écrit rien.
 */
import {
  SERVICE_BOOK_COMPARISON_MAX_OCCURRENCES,
  SERVICE_BOOK_MIN_COMPARABLES_FOR_COMPARISON,
  SERVICE_BOOK_MIN_COMPARABLES_FOR_DESCRIPTIVE,
} from '../service-book-memory/service-book-memory.constants';
import { computeServiceBookMedian } from '../service-book-memory/service-book-memory.read';
import { LATE_HABIT_MIN } from './constants';
import type {
  BookingProbe,
  Category,
  Choice,
  Comparable,
  Count,
  Decision,
  HouseInput,
  Link,
  ServiceInput,
} from './types';

const WEEK_MS = 7 * 24 * 3600_000;

type Draft = Pick<
  Decision,
  | 'facts'
  | 'unknowns'
  | 'hypothesis'
  | 'fragile'
  | 'question'
  | 'link'
  | 'publicCible'
  | 'observation'
  | 'condition'
>;

const DISCARDED: Record<string, [string, string]> = {
  AUTRE_ETABLISSEMENT: ['Arbitrer quand même', 'un fait vient d’un autre établissement'],
  ANNONCE_A_RETIRER: ['Laisser partir', 'l’offre annoncée n’existe plus'],
  LECTURE_RESERVATION: ['Conclure à un service libre', 'la disponibilité n’a pas pu être lue'],
  SERVICE_FERME: ['Signaler un service vide', 'le service n’est pas ouvert'],
  SERVICE_COMPLET: ['Inviter', 'aucune table ne reste pour la taille testée'],
  RESTRICTION_VOLONTAIRE: ['Demander un changement de réglage', 'la restriction est voulue'],
  DELAI_A_CONFIRMER: ['Inviter', 'un client habituel serait refusé au moment où il réserve'],
  DELAI_BLOQUE_LE_LIEN: ['Envoyer avec le lien', 'le lien refuserait la réservation'],
  INFORMATION_SANS_LIEN: ['Envoyer avec le lien', 'le lien refuserait la réservation'],
  LIEN_INVERIFIABLE: ['Envoyer avec le lien', 'rien ne montre que le lien fonctionne'],
  LIEN_BLOQUE: ['Inviter', 'le lien refuserait la réservation à la réception'],
  HABITUDE_EN_LIGNE_INCONNUE: ['Inviter ou interroger', 'trop peu de services observés'],
  HABITUDE_EN_LIGNE_NON_OBSERVEE: [
    'Inviter ou interroger',
    'aucune habitude de réservation tardive sur le web n’est observée',
  ],
  CANAL_INDETERMINE: ['Inviter ou interroger', 'le canal des réservations tardives manque'],
  HEURE_D_ENVOI_ABSENTE: ['Supposer une heure', 'le lien et le chevauchement en dépendent'],
  TROP_TARD_POUR_CE_SERVICE: ['Attendre', 'la réservation en ligne fermera avant'],
  AFFINITE_INCONNUE: ['Inviter tous les autorisés', 'rien ne dit à qui ce créneau convient'],
  AUCUN_HABITUE_LIBRE: ['Inviter les autres', 'aucun habitué du créneau parmi les libres'],
  RYTHME_A_REMESURER: ['Inviter', 'les références comptaient des réservations désormais refusées'],
  REFUS_GERANT: ['Relancer', 'le gérant a écarté ce service'],
  OFFRE_A_CONFIRMER: ['Préparer sans confirmation', 'rien n’atteste l’offre pour ce service'],
  DEMANDE_DU_GERANT: ['Attendre un historique', 'une demande explicite n’en a pas besoin'],
  PUBLIC_DEJA_SOLLICITE: [
    'Envoyer tout de suite',
    'tout le public est à moins de 168 h d’un envoi',
  ],
  OBJECTIF_AUTRE: ['Proposer de remplir', 'l’objectif actuel est ailleurs'],
  LECTURE_CARNET: ['Compter zéro couvert', 'le carnet n’a pas pu être lu'],
  RELEVE_ABSENT: ['Comparer le carnet en direct', 'aucun relevé à la même échéance'],
  LECTURE_COMPARABLES: ['Comparer à une liste vide', 'les références n’ont pas pu être lues'],
  MOINS_DE_QUATRE_COMPARABLES: ['Signaler un soir calme', 'moins de quatre références'],
  CONSTAT_DESCRIPTIF: ['Inviter', 'moins de huit références'],
  PASSE_RECONSTITUE: ['Inviter', 'un passé reconstruit ne déclenche rien'],
  DANS_LE_RYTHME: ['Inviter', 'le relevé n’est pas sous le minimum observé'],
  EN_ATTENTE_DE_CONFIRMATION: ['Inviter', 'les demandes en attente couvrent l’écart'],
  PROGRESSION_HABITUELLE: ['Inviter maintenant', 'la fin habituelle rejoint le minimum à H−2'],
  LECTURE_PUBLIC: ['Supposer le public libre', 'les campagnes n’ont pas pu être lues'],
  CHEVAUCHEMENT_INCERTAIN: ['Inviter les contacts restants', 'le public ne peut pas être dit sûr'],
  PERSONNE_A_SOLLICITER: ['Inviter', 'aucun contact n’est libre et autorisé'],
  SOUS_LE_RYTHME: ['Attendre', 'rien d’observé n’indique que l’écart se comblera'],
};

function decision(
  house: HouseInput,
  input: ServiceInput,
  choice: Choice,
  category: Category,
  reason: string,
  draft: Draft,
  nextCheck?: Date | null,
): Decision {
  const [option, why] = DISCARDED[reason] ?? ['', ''];
  const soon = choice === 'ATTENDRE' || choice === 'VERIFIER_PARCOURS';
  let next =
    nextCheck === undefined
      ? soon
        ? input.nextCheckpoint
        : new Date(house.now.getTime() + WEEK_MS)
      : nextCheck;
  // Une vérification après la fermeture de la réservation ne sert plus à rien.
  const closes = input.booking.ok ? input.booking.value.closesAt : null;
  if (soon && next && closes && next >= closes) {
    // shortcut: une heure de marge avant la fermeture, posée à la main.
    const before = new Date(closes.getTime() - 3600_000);
    next = before > house.now ? before : null;
  }
  return {
    ...draft,
    serviceKey: input.key,
    choice,
    category,
    reason,
    discarded: { option, why },
    nextCheck: next,
  };
}

const LINK: Record<BookingProbe['state'], Link> = {
  RESERVABLE: 'UTILISABLE',
  COMPLET: 'BLOQUE',
  FERME: 'BLOQUE',
  REFUS_DELAI: 'BLOQUE',
  RESTRICTION: 'BLOQUE',
  INCERTAIN: 'INVERIFIABLE',
};

const PROBE: Record<BookingProbe['state'], string> = {
  RESERVABLE: 'acceptée',
  COMPLET: 'refusée, complet',
  FERME: 'refusée, fermé',
  REFUS_DELAI: 'refusée par le délai',
  RESTRICTION: 'refusée, restriction en ligne',
  INCERTAIN: 'incertaine, réservations temporaires en cours',
};

export function decideService(house: HouseInput, input: ServiceInput): Decision {
  const draft: Draft = {
    facts: [],
    unknowns: [],
    link: input.reception.ok ? LINK[input.reception.value.state] : 'INVERIFIABLE',
  };
  const stamp = (date: Date) =>
    new Intl.DateTimeFormat('fr-FR', {
      timeZone: house.timezone ?? 'Europe/Paris',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  const fact = (label: string, value: string | number, origin: string) =>
    draft.facts.push({ label, value: String(value), origin });
  const out = (
    choice: Choice,
    category: Category,
    reason: string,
    nextCheck?: Date | null,
  ): Decision => {
    if (choice === 'SOLLICITER' && !input.request && !input.approvedOfferWithdrawn) {
      draft.observation = true;
    }
    return decision(house, input, choice, category, reason, draft, nextCheck);
  };
  const missing = (reason: string) => out('SILENCE', 'DONNEES_INSUFFISANTES', reason);
  const none = (reason: string) => out('SILENCE', 'PAS_D_OCCASION', reason);

  const reads = [input.booking, input.reception, input.target, input.comparables, input.audience];
  if (reads.some((r) => r.ok && r.restaurantId !== house.restaurantId)) {
    return missing('AUTRE_ETABLISSEMENT');
  }

  if (input.approvedOfferWithdrawn) {
    fact('Annonce approuvée', 'son offre a été retirée', 'campagne et déclaration du gérant');
    return out('SOLLICITER', 'OCCASION', 'ANNONCE_A_RETIRER');
  }

  const audience = input.audience.ok ? input.audience.value : null;
  if (input.send.basis === 'ESTIMEE' && input.send.at) {
    const assumed = `Heure d’envoi supposée (${stamp(input.send.at)})`;
    // L'heure ne compte que si une autre heure encore possible changerait la réponse.
    const bound = audience?.freeSince ?? audience?.freeAgainAt;
    const closes = input.booking.ok ? input.booking.value.closesAt : null;
    if (draft.link === 'BLOQUE' && closes && closes > house.now && input.send.at > closes) {
      draft.condition = `${assumed} : le lien n’est refusé qu’après le ${stamp(closes)}.`;
    } else if (bound && bound > house.now && (!closes || bound < closes)) {
      draft.condition = `${assumed} : une autre heure changerait le public libre, qui bascule le ${stamp(bound)}.`;
    }
  }
  if (!input.booking.ok) {
    draft.link = 'INVERIFIABLE';
    draft.unknowns.push(`Disponibilité illisible (${input.booking.error}) : à vérifier.`);
    return input.request
      ? out('VERIFIER_PARCOURS', 'DONNEES_INSUFFISANTES', 'LIEN_INVERIFIABLE')
      : missing('LECTURE_RESERVATION');
  }
  const booking = input.booking.value;
  if (booking.state === 'FERME') return none('SERVICE_FERME');
  if (booking.state === 'COMPLET') return none('SERVICE_COMPLET');
  if (booking.state === 'RESTRICTION' && !input.request) return none('RESTRICTION_VOLONTAIRE');

  const hours = booking.minLeadTimeMinutes / 60;
  const delay = hours >= 1 ? `${hours} h` : `${booking.minLeadTimeMinutes} min`;
  for (const [label, read] of [
    ['Réservation à la réception du message', input.reception],
    ['Réservation à l’heure habituelle', input.booking],
  ] as const) {
    if (!read.ok) {
      draft.unknowns.push(`${label} : illisible (${read.error}).`);
      continue;
    }
    const p = read.value;
    fact(
      label,
      `${PROBE[p.state]}, simulée le ${stamp(p.at)} pour ${p.partySize} personnes le ${p.date.slice(8)}/${p.date.slice(5, 7)}, créneaux ${p.slots}`,
      'simulation',
    );
  }
  if (draft.link === 'UTILISABLE') {
    const closes = booking.closesAt ? ` Après le ${stamp(booking.closesAt)}, il refuse.` : '';
    draft.unknowns.push(`Une simulation ne réserve rien.${closes}`);
  }
  if (booking.state === 'REFUS_DELAI') {
    fact('Délai de réservation en ligne', delay, 'réglages');
    const { services, web, other, unknown, overlap } = booking.late;
    const count = (label: string, c: Count) =>
      `${label} : ${c.services} services (${c.reservations} réservations)`;
    fact(
      `Réservations tardives sur ${services} services`,
      `${count('lien web', web)}, ${count('autre canal établi', other)}, ${count('canal indéterminé', unknown)}, ${overlap} services dans plusieurs catégories`,
      'réservations',
    );
    if (unknown.services > 0) {
      draft.unknowns.push(
        `${unknown.services} services sur ${services} ont une réservation tardive sans canal établi (${unknown.reservations} réservations).`,
      );
    }
    if (house.bookingIntent === 'INCONNU' && booking.habitual && !input.request) {
      draft.question = `La réservation en ligne demande ${delay} d’avance. Est-ce voulu ?`;
      draft.unknowns.push('L’intention du gérant sur ce délai.');
      return out('VERIFIER_PARCOURS', 'OCCASION', 'DELAI_A_CONFIRMER');
    }
  }

  if (input.declined) return out('SILENCE', 'REFUS_GERANT', 'REFUS_GERANT');

  if (audience) {
    fact(
      'Public autorisé',
      `${audience.free} libres sur ${audience.eligible}, ${audience.protected} protégés, ${audience.uncertain} incertains`,
      'consentements et campagnes',
    );
    fact(
      'Public pertinent',
      audience.slotRegulars === null
        ? 'affinité inconnue'
        : `${audience.slotRegulars} habitués du créneau parmi les libres`,
      'présences établies',
    );
    const { attested, bookedOnly, none: unlinked } = audience.history;
    fact(
      'Historique des contacts autorisés',
      `${attested} avec présence établie, ${bookedOnly} avec réservations seulement, ${unlinked} sans réservation rattachée`,
      'réservations et journal des états',
    );
  }
  // Attendre qu'un contact se libère n'a de sens que si la réservation est encore ouverte.
  const waitForAudience = (freeAgainAt: Date | null) =>
    freeAgainAt && booking.closesAt && freeAgainAt >= booking.closesAt
      ? out('SILENCE', 'PAS_D_OCCASION', 'TROP_TARD_POUR_CE_SERVICE', null)
      : out('ATTENDRE', 'ATTENTE', 'PUBLIC_DEJA_SOLLICITE', freeAgainAt ?? undefined);

  if (input.request) {
    fact('Demande', 'faire connaître une actualité', 'déclaré par le gérant');
    if (!input.request.offerConfirmed) {
      draft.question = 'Qu’est-ce qui est confirmé pour cette date ?';
      return out('SOLLICITER', 'OCCASION', 'OFFRE_A_CONFIRMER');
    }
    if (input.send.basis === 'ABSENTE') {
      draft.question = 'Quand voulez-vous que le message parte ?';
      return out('SOLLICITER', 'OCCASION', 'HEURE_D_ENVOI_ABSENTE');
    }
    if (draft.link === 'INVERIFIABLE') {
      return out('VERIFIER_PARCOURS', 'DONNEES_INSUFFISANTES', 'LIEN_INVERIFIABLE');
    }
    const refusedByDelay = input.reception.ok && input.reception.value.state === 'REFUS_DELAI';
    if (draft.link === 'BLOQUE' && refusedByDelay && house.bookingIntent === 'INCONNU') {
      draft.question = `À l’heure d’envoi, la réservation en ligne sera refusée (${delay} d’avance demandées). Est-ce voulu ?`;
      draft.unknowns.push('L’intention du gérant sur ce délai.');
      return out('VERIFIER_PARCOURS', 'OCCASION', 'DELAI_BLOQUE_LE_LIEN');
    }
    if (!audience) return missing('LECTURE_PUBLIC');
    if (audience.uncertain > 0) {
      draft.unknowns.push(`${audience.uncertain} contacts au chevauchement incertain.`);
    }
    if (audience.free === 0) {
      if (audience.uncertain > 0) return missing('CHEVAUCHEMENT_INCERTAIN');
      return waitForAudience(audience.freeAgainAt);
    }
    return out(
      'SOLLICITER',
      'OCCASION',
      draft.link === 'BLOQUE' ? 'INFORMATION_SANS_LIEN' : 'DEMANDE_DU_GERANT',
    );
  }

  const objective = house.objective;
  if (objective && house.now <= objective.until) {
    fact('Objectif prioritaire', objective.label, 'déclaré par le gérant');
    if (objective.fillSuspended) return none('OBJECTIF_AUTRE');
  }

  if (booking.state === 'REFUS_DELAI') {
    // Les références datent d'avant la restriction : elles comptaient des clients désormais refusés.
    if (booking.habitual) return missing('RYTHME_A_REMESURER');
    if (house.bookingIntent === 'INCONNU') {
      const { services, webOrUnknown } = booking.late;
      if (services < LATE_HABIT_MIN) return missing('HABITUDE_EN_LIGNE_INCONNUE');
      // Les services sans canal suffiraient à établir l'habitude : on ne peut pas trancher.
      if (webOrUnknown >= LATE_HABIT_MIN) return missing('CANAL_INDETERMINE');
      draft.unknowns.push(
        'On ignore depuis quand le délai existe : il peut lui-même empêcher ces réservations web.',
      );
      return none('HABITUDE_EN_LIGNE_NON_OBSERVEE');
    }
  }

  if (!input.target.ok) return missing('LECTURE_CARNET');
  const target = input.target.value;
  if (!target) return missing('RELEVE_ABSENT');
  fact('Confirmés au relevé J−2', target.confirmed, 'relevé');
  if (target.pending > 0) fact('En attente', target.pending, 'relevé');
  if (!input.comparables.ok) return missing('LECTURE_COMPARABLES');

  const all = input.comparables.value;
  const measured = all
    .filter((c) => c.origin === 'RELEVE')
    .slice(-SERVICE_BOOK_COMPARISON_MAX_OCCURRENCES);
  const rebuilt = all.length - all.filter((c) => c.origin === 'RELEVE').length;
  if (rebuilt > 0) draft.unknowns.push(`${rebuilt} valeurs reconstituées, non utilisées.`);
  if (measured.length < SERVICE_BOOK_MIN_COMPARABLES_FOR_DESCRIPTIVE) {
    return missing(
      rebuilt >= SERVICE_BOOK_MIN_COMPARABLES_FOR_DESCRIPTIVE
        ? 'PASSE_RECONSTITUE'
        : 'MOINS_DE_QUATRE_COMPARABLES',
    );
  }
  const values = measured.map((c) => c.confirmed).sort((a, b) => a - b);
  const [min, next] = values as [number, number];
  fact(
    'Comparables à J−2',
    `${values.length}, de ${min} à ${values.at(-1)}, médiane ${computeServiceBookMedian(values)}`,
    'relevés',
  );
  if (measured.length < SERVICE_BOOK_MIN_COMPARABLES_FOR_COMPARISON) {
    return missing('CONSTAT_DESCRIPTIF');
  }

  if (target.confirmed >= min) {
    if (target.confirmed < next) {
      draft.fragile = `La semaine la plus basse (${min}) décide seule : sans elle, ${target.confirmed} serait sous ${next}.`;
    }
    return none('DANS_LE_RYTHME');
  }
  if (target.confirmed + target.pending >= min) {
    return out('ATTENDRE', 'ATTENTE', 'EN_ATTENTE_DE_CONFIRMATION');
  }

  const pairs = measured.filter((c): c is Comparable & { h2: number } => c.h2 !== null);
  if (pairs.length >= SERVICE_BOOK_MIN_COMPARABLES_FOR_COMPARISON) {
    const gain = computeServiceBookMedian(pairs.map((c) => c.h2 - c.confirmed)) as number;
    const ends = pairs.map((c) => c.h2).sort((a, b) => a - b);
    const estimateH2 = target.confirmed + gain;
    const minH2 = ends[0] as number;
    draft.hypothesis = { estimateH2, minH2, pairs: pairs.length };
    fact('Fin estimée à H−2', `${estimateH2}, contre un minimum H−2 de ${minH2}`, 'relevés');
    if (estimateH2 >= minH2) {
      if (estimateH2 === minH2) {
        draft.fragile = `La fin estimée (${estimateH2}) atteint tout juste le minimum observé à H−2 (${minH2}) : un couvert de moins et le verdict change.`;
      } else if (estimateH2 < (ends[1] as number)) {
        draft.fragile = `L’attente tient à la seule fin la plus basse (${minH2}).`;
      }
      return out('ATTENDRE', 'ATTENTE', 'PROGRESSION_HABITUELLE');
    }
    if (estimateH2 >= minH2 - 2) {
      draft.fragile = `La fin estimée (${estimateH2}) manque le minimum H−2 (${minH2}) de ${minH2 - estimateH2}.`;
    }
  } else {
    draft.unknowns.push(`Progression non établie : ${pairs.length} paires complètes sur 8.`);
  }

  if (input.send.basis === 'ABSENTE') return missing('HEURE_D_ENVOI_ABSENTE');
  if (draft.link === 'INVERIFIABLE') return missing('LIEN_INVERIFIABLE');
  if (draft.link === 'BLOQUE') return none('LIEN_BLOQUE');
  if (!audience) return missing('LECTURE_PUBLIC');
  if (audience.uncertain > 0) return missing('CHEVAUCHEMENT_INCERTAIN');
  if (audience.free === 0) {
    return audience.freeAgainAt && booking.closesAt && audience.freeAgainAt < booking.closesAt
      ? waitForAudience(audience.freeAgainAt)
      : none('PERSONNE_A_SOLLICITER');
  }
  if (!audience.slotRegulars) {
    // Des habitués peuvent être parmi les protégés : revérifier s'ils se libèrent à temps.
    const { freeAgainAt, history } = audience;
    if (
      history.protectedAttested > 0 &&
      freeAgainAt &&
      booking.closesAt &&
      freeAgainAt < booking.closesAt
    ) {
      return waitForAudience(freeAgainAt);
    }
    if (audience.slotRegulars === 0) return none('AUCUN_HABITUE_LIBRE');
    draft.unknowns.push(
      history.bookedOnly > 0
        ? `${history.bookedOnly} contacts ont réservé, mais aucune présence n’est établie pour les libres.`
        : 'Aucune présence passée n’est rattachée aux contacts libres.',
    );
    return missing('AFFINITE_INCONNUE');
  }
  draft.publicCible = audience.slotRegulars;
  if (!input.offerConfirmed) {
    draft.question = 'Qu’est-ce qui est confirmé pour ce service ?';
    return out('SOLLICITER', 'OCCASION', 'OFFRE_A_CONFIRMER');
  }
  return out('SOLLICITER', 'OCCASION', 'SOUS_LE_RYTHME');
}

const RANK = [
  'DELAI_A_CONFIRMER',
  'ANNONCE_A_RETIRER',
  'DELAI_BLOQUE_LE_LIEN',
  'LIEN_INVERIFIABLE',
  'INFORMATION_SANS_LIEN',
  'DEMANDE_DU_GERANT',
  'HEURE_D_ENVOI_ABSENTE',
  'OFFRE_A_CONFIRMER',
  'SOUS_LE_RYTHME',
];
function rank(d: Decision): number {
  const index = RANK.indexOf(d.reason);
  if (index >= 0) return index;
  if (d.choice === 'ATTENDRE') return RANK.length;
  return RANK.length + (d.category === 'DONNEES_INSUFFISANTES' ? 1 : 2);
}

/** Une seule intervention pour l'établissement, avec la meilleure alternative écartée. */
export function arbitrate(house: HouseInput, services: ServiceInput[]) {
  const all = services
    .map((service) => decideService(house, service))
    .sort((a, b) => rank(a) - rank(b) || a.serviceKey.localeCompare(b.serviceKey));
  const [priority, second] = all;
  if (!priority) throw new Error('NO_SERVICE');
  return {
    priority,
    discarded: second
      ? {
          serviceKey: second.serviceKey,
          choice: second.choice,
          why: 'une seule intervention par établissement, la plus urgente passe avant',
        }
      : null,
    all,
  };
}
