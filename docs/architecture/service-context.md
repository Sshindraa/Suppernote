# Contexte de service — socle de compréhension opérationnelle

> Lot 1A bis, livré le 2026-12-21 dans la branche locale `wip/connect-19-12` (aucun commit,
> aucun déploiement, aucune migration de schéma). Module API :
> `apps/api/src/modules/service-context/`. Endpoint additif lecture seule :
> `GET /dashboard/service-context`. Aucune interface dashboard, aucun changement des règles de
> réservation, d'allocation, de paiement ni de campagne.

## 1. Définitions métier

| Terme                      | Définition                                                                                                                                                                 | Où c'est calculé                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| **Journée civile**         | Journée locale de minuit à minuit dans le fuseau du restaurant (`Restaurant.timezone`). Les définitions statistiques du Lot 0 (`restaurant-day.ts`) sont conservées.       | `restaurantClockParts`, `restaurantDayRange`       |
| **Journée d'exploitation** | Ensemble des services rattachés à une date d'exploitation (jour de début). Elle peut déborder après minuit : le service du vendredi 18h–02h appartient au vendredi.        | `resolveOperatingDay`, `resolveScheduleForInstant` |
| **Service**                | Période opérationnelle déterminée par les horaires effectifs du restaurant (période configurée, fermetures déduites, partie après minuit fusionnée avec le jour de début). | `service-resolution.ts`                            |
| **Rotation**               | Succession de réservations ou d'occupations sur une table. Elle ne crée jamais de service.                                                                                 | Aucun calcul ici ; hors périmètre de résolution    |

Un restaurant à deux plages horaires a deux services ; un restaurant continu 08h–00h a un seul
service ; un restaurant 19h–23h un seul service. Aucun découpage midi/soir n'est imposé.

On distingue trois horaires :

- **ouverture / fermeture** : bornes du service (`openingTime`, `closingTime`) ;
- **dernier créneau de réservation** : dernier créneau réservable (`lastBookingTime`,
  `lastBookingAt`) calculé avec `bookingSlotsOf` et la règle `lastBooking` existante ;
- **horaires d'arrivée** : créneau effectif (`startsAt ?? reservedAt`) de chaque réservation,
  réparti en fenêtres de 30 minutes dans `arrivals`. Le rattachement au service suit le même
  créneau : une table déplacée ne compte qu'une fois, à sa nouvelle heure.

L'ouverture à 19h est un fait métier ; l'heure à laquelle le briefing met en avant le service
(17h30 par exemple) reste une décision UX indépendante, non encodée dans ce socle.

## 2. Rattachement à la journée d'exploitation

- Une date d'exploitation `YYYY-MM-DD` porte les services qui **démarrent** ce jour-là. Les
  périodes qui commencent ce jour et finissent après minuit (fermeture ≤ 06h00 selon
  `normalizeOpeningHours`) sont fusionnées avec la partie après minuit du lendemain en un seul
  service.
- À un instant `now`, la date d'exploitation est :
  1. la veille si `now` tombe dans un service de la veille qui déborde après minuit ;
  2. sinon la date civile locale de `now`.
- À 00h30 le samedi, un service vendredi 18h–02h donne donc `operatingDate = 2026-12-18` (si le
  vendredi est le 18), `civilDate = 2026-12-19`, et le service courant est `svc:2026-12-18:0`.
- Les fermetures exceptionnelles (`Restaurant.closures`) sont appliquées comme dans
  `effectiveOpeningHours` : fermer une date ferme les services qui démarrent ce jour-là ; la
  partie après minuit d'un service appartient au jour de début (fermer le 24 ferme le service
  du 24 ; fermer le 25 ne coupe pas la queue du 24).
- Les identifiants de service sont `svc:{date d'exploitation}:{index}` avec `index` 0-based
  trié par heure de début. L'exemple du prompt `svc:{2026-12-19}:…` consulté samedi 00h30
  pour 18h–02h correspond à un service **démarrant** le 19 (donc un samedi soir) ; pour le
  vendredi soir consulté le samedi 2026-12-19 à 00h30, la date d'exploitation est le vendredi
  2026-12-18 → `svc:2026-12-18:0`.

## 3. Résolution des services

Entrées : fuseau du restaurant, `openingHours` (JSON existant), `closures`, instant `now`.
Le module réutilise `normalizeOpeningHours`, `effectiveOpeningHours`, `closureOn`,
`parseClosures` et `bookingSlotsOf` (`packages/shared/src/utils/opening-hours.ts`), ainsi que
`restaurantClockParts`, `startOfRestaurantDay`, `addDaysToDateKey`, `isDateKey` et
`normalizeRestaurantTimeZone` (`apps/api/src/shared/timezone/`). Aucune nouvelle grille horaire
n'est calculée en parallèle.

Cas obligatoires couverts par les tests :

| Cas                | Configuration                        | Résultat attendu                                                               |
| ------------------ | ------------------------------------ | ------------------------------------------------------------------------------ |
| A — deux services  | 12h–14h30 et 19h–23h, fermé le lundi | `svc:J:0` (12h–14h30), `svc:J:1` (19h–23h) ; lundi fermé = 0 service           |
| B — continu        | 08h–00h                              | 1 service `08:00`→`24:00`, `crossesMidnight: false`                            |
| C — soir unique    | 19h–23h                              | 1 service                                                                      |
| D — après minuit   | 18h–02h                              | 1 service rattaché au jour de début, `crossesMidnight: true`, fin à 02h locale |
| E — unique 10h–16h | brunch 10h–16h                       | 1 service                                                                      |
| F — fermeture      | fermeture exceptionnelle un mardi    | mardi `CLOSED_DAY`, `nextService` = prochain jour réellement ouvert            |

Cas limites couverts : fermetures consécutives (le prochain service saute les jours fermés),
semaine sans horaires (`MISSING`), horaires incohérents (`INVALID`) ou partiels (`PARTIAL`),
dernier créneau avant fermeture (y compris `lastBooking` avant minuit ou après minuit),
services adjacents (deux services distincts, sans fusion), semaines entièrement fermées
(`CLOSED_WEEK`), fuseau étranger (`America/New_York`), et nuits de changement d'heure.

### Changements d'heure

- La conversion heure murale → instant du module (`restaurantWallTimeToInstant`) fait deux
  passes d'offset pour les heures proches d'une transition. Elle remplace, pour les bornes de
  service uniquement, l'appel direct à `zonedTimeToUtc` : ce dernier ne fait qu'une passe et
  se trompe d'une heure dans la fenêtre de transition (par exemple `2026-03-29 01:30`
  Europe/Paris y sort à 00h30 locale).
- Heure **inexistante** (passage à l'heure d'été, ex. 02h30 le 29 mars) : la borne est
  décalée au premier instant valide après le saut (03h00 locales) ; un service 18h–02h finit
  donc à 03h00 locales ce soir-là et garde 8h réelles. Tous les créneaux générés avant le saut
  restent dans le service.
- Heure **ambiguë** (retour à l'heure d'hiver, ex. 02h30 le 25 octobre) : occurrence la plus
  tardive, comme l'utilitaire existant.
- Les fenêtres d'arrivée sont alignées sur les demi-heures murales puis avancées en temps
  réel : elles restent continues et sans doublon autour des transitions.

### Incertitude et réservations hors horaires

- `openingHours` absent/vide → `MISSING` ; présent mais illisible → `INVALID` ; une partie
  illisible mais au moins un jour valide → `PARTIAL` ; les sept jours explicitement `null` →
  `CLOSED_WEEK`. Aucun horaire n'est inventé : `MISSING`/`INVALID` donnent
  `operationalContext: HOURS_UNKNOWN`, `service: null`, `nextService: null`,
  `nextTransition: null`.
- Une réservation dont le créneau effectif ne tombe dans aucun service de la date consultée (et
  n'appartient pas à la queue de la veille) n'est jamais perdue : elle est agrégée dans
  `unassigned` (nombre de réservations, couverts, dont `pending`) avec une raison
  `OUTSIDE_OPENING_HOURS`, `CLOSED_DAY` ou `HOURS_UNKNOWN`. Aucune donnée nominative n'y figure.
- Seules les réservations `isTest = true` sont exclues du chargement ; elles ne sont jamais
  lues par l'endpoint.

## 4. Contexte opérationnel

Règles simples, déterministes, dans `resolveScheduleForInstant` :

| Contexte                  | Règle                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `SERVICE_IN_PROGRESS`     | `now` ∈ `[start, end[` d'un service (y compris la queue après minuit d'un service de la veille) |
| `BEFORE_UPCOMING_SERVICE` | Hors service, prochain service du jour à **≤ 60 min** (`IMMINENT_SERVICE_MINUTES`)              |
| `BEFORE_FIRST_SERVICE`    | Avant le premier service de la journée d'exploitation, hors fenêtre imminente                   |
| `BETWEEN_SERVICES`        | Entre deux services du jour, hors fenêtre imminente                                             |
| `AFTER_LAST_SERVICE`      | Après le dernier service du jour                                                                |
| `CLOSED_DAY`              | Aucun service ce jour-là (fermeture hebdomadaire, fermeture exceptionnelle, semaine fermée)     |
| `HOURS_UNKNOWN`           | Horaires absents ou illisibles ; aucun service déterminable                                     |

Champs retournés : `civilDate`, `civilTime`, `weekday` (0 = dimanche), `operatingDate`,
`consultedDate`, `operationalContext`, `hoursStatus`, `services`, `currentService`,
`nextService` (recherche jusqu'à 14 jours), `previousService` (recherche jusqu'à 7 jours),
`nextTransition` (`SERVICE_END` ou `SERVICE_START` avec instant, heure locale et `serviceId`),
`selection` et `reliability`.

La sélection par défaut sur une date consultée : service en cours → prochain service de la
date → dernier service de la date → aucun. Un `serviceId` explicite est toujours prioritaire
et ne retombe jamais sur un autre service (404 `SERVICE_NOT_FOUND`).

## 5. Indicateurs du service

Source : `Reservation.state` canonique (jamais `status`), lignes `isTest = false` rattachées
au service sélectionné. Pour les réservations `PENDING`, le résolveur P0
`reservation-confirmation-conditions.ts` est lu en lot
(`loadConfirmationConditionsForReservations`, au plus deux requêtes pour tout le service).
Les règles de capacité et de paiement ne sont pas modifiées.

### Catégories — partition sans double comptage

| Catégorie                                  | Condition                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `confirmedAwaiting`                        | `state = CONFIRMED` (encore attendues)                                                                              |
| `awaitingHumanValidation`                  | `PENDING` et `awaitingManualValidation` (validation humaine actionnable, empreinte satisfaite ou absente)           |
| `awaitingCardGuarantee`                    | `PENDING` et `awaitingGuarantee` (empreinte obligatoire non satisfaite, y compris double condition avant empreinte) |
| `otherPending`                             | `PENDING` non classifiable (conditions illisibles, audit absent) et états inconnus                                  |
| `seated`                                   | `state = SEATED` (y compris clients sans réservation installés)                                                     |
| `honored`                                  | `state = HONORED`                                                                                                   |
| `cancelled`, `noShow`, `failed`, `expired` | états correspondants                                                                                                |

Chaque catégorie expose `{ reservations, covers }`. `totals.reservations`/`totals.covers`
égalent la somme des catégories ; `indicators.balanced` vaut `true` seulement si toutes les
égalités de partition sont vérifiées (testé).

### Couverts

| Champ                              | Définition                                                                                                                                         |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `covers.confirmedForService`       | Couverts de réservations **hors walk-ins** `CONFIRMED + SEATED + HONORED`. Une réservation qui passe CONFIRMED → SEATED → HONORED y reste comptée. |
| `covers.stillExpected`             | Sous-ensemble `CONFIRMED` (encore attendus).                                                                                                       |
| `covers.seated` / `covers.honored` | Sous-ensembles `SEATED` / `HONORED` (réservations hors walk-ins).                                                                                  |
| `covers.alreadyWelcomed`           | `seated + honored` (déjà accueillis).                                                                                                              |
| `covers.pending`                   | Couverts `PENDING`, distincts des confirmés (toutes sous-catégories).                                                                              |
| `covers.walkInSeated`              | Couverts des clients sans réservation installés (`Reservation.source = 'WALK_IN'`, `state = SEATED`).                                              |
| `covers.installedNow`              | `seated + walkInSeated` : couverts actuellement en salle selon les états connus.                                                                   |

**Clients sans réservation (Salle)** : `FloorPlanService.createWalkIn` crée une ligne
`Reservation` (`source = 'WALK_IN'`, `state = SEATED`, `customerName = 'Sans réservation'`).
Le socle les compte dans `walkIns`, `walkInSeated` et `installedNow`, jamais dans
`confirmedForService` (pas de réservation confirmée). Les lignes `WALK_IN` apparaissent aussi
dans `categories.seated` (catégorie par état).

**Limite de fiabilité** : `reliability.seatingTracking = 'MANUAL_NOT_LIVE'`. Les installations
ne proviennent que des changements d'état effectués par l'équipe (ou des walk-ins saisis) ;
aucun capteur temps réel n'existe. Un `installedNow: 0` ne prouve jamais que la salle est
vide. Les données insuffisantes sont signalées par `reliability.level`
(`COMPLETE`, `PARTIAL`, `UNKNOWN`) et `reliability.issues`.

**Erreur partielle** : si la lecture des conditions de confirmation échoue, la réponse reste
200 ; `indicators.conditionsUnavailable = true`, les `PENDING` sont comptés dans
`otherPending` et `reliability.issues` porte `CONFIRMATION_CONDITIONS_UNAVAILABLE`
(`level: PARTIAL`).

## 6. Arrivées et pics

`computeServiceArrivals` répartit les réservations rattachées au service en fenêtres de
**30 minutes**, bornes `[début, fin[` alignées sur les demi-heures murales du restaurant :
19h00 + 19h10 + 19h25 = 9 couverts et 3 arrivées dans `19:00–19:30` ; 19h30 appartient au
créneau `19:30–20:00`. Les fenêtres vides ne sont pas renvoyées.

- **Volume confirmé** : `CONFIRMED + SEATED + HONORED` (le plan d'arrivée ne change pas quand
  une table est marquée installée). Chaque fenêtre expose `arrivals` et `covers`.
- **En attente distinct** : `pendingArrivals` / `pendingCovers` (`PENDING` uniquement), jamais
  ajoutés au volume confirmé et jamais comptés dans le pic confirmé.
- `firstWindow` : premier créneau non vide ; `peak` : couverts maximaux parmi les fenêtres
  confirmées, avec **toutes** les fenêtres ex æquo (`tied: true`) ; `null` sans arrivée
  confirmée.
- `nextArrival` : prochaine arrivée `CONFIRMED` (≥ `now`, agrégée si même instant) ;
  `nextPendingArrival` : prochaine arrivée `PENDING`.
- `remaining` : `CONFIRMED` encore attendus (y compris en retard) + `PENDING`, comptés à part.
- `nextTwoHours` : horizon glissant `[now, now + 2 h[` (instants réels), confirmés et attente
  séparés.
- Les réservations `CANCELLED`, `NO_SHOW`, `FAILED`, `EXPIRED` ne comptent jamais dans les
  arrivées. Les règles de disponibilité du moteur de réservation ne sont pas modifiées.

## 7. Contrat API

`GET /dashboard/service-context` — module `apps/api/src/modules/service-context/`, enregistré
dans `apps/api/src/main.ts`. Lecture seule, aucune écriture.

### Permissions

- `requireOrg()` (session Clerk / mode démo) puis garde `requireServiceContextReader()` :
  `OWNER`, `MANAGER`, `ORG_MEMBER` autorisés ; `STAFF` et `READ_ONLY` → **403**
  `{ error: 'SERVICE_CONTEXT_FORBIDDEN' }` (même garde que le centre de décisions). La route
  est aussi déclarée dans `DIRECTION_ONLY_RULES` (`role-policy.ts`) pour être refusée aux
  rôles non autorisés avant le handler.
- Isolation stricte : toutes les lectures Prisma filtrent `restaurantId = request.restaurantId`
  (restaurant, réservations, audit et paiements via le résolveur P0).

### Requête

| Paramètre   | Optionnel | Format / règle                                                                                                                            |
| ----------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `date`      | oui       | `YYYY-MM-DD` calendaire réel. Défaut : date civile locale du restaurant à `now`. Invalide → **400** `INVALID_DATE`.                       |
| `serviceId` | oui       | `svc:{YYYY-MM-DD}:{index}`. Inconnu, mal formé ou d'une autre date que `date` → **404** `SERVICE_NOT_FOUND` (jamais de repli silencieux). |

Autres erreurs : `RESTAURANT_NOT_FOUND` (404), `Validation Error` (400, forme Zod).
Horloge : `getServiceContext({ now })` injecte l'horloge dans la couche service ; la route
passe `new Date()`.

### Réponse (champs principaux)

```jsonc
{
  "generatedAt": "2026-12-22T09:00:00.000Z",
  "timeZone": "Europe/Paris",
  "civilDate": "2026-12-22",
  "civilTime": "10:30",
  "weekday": 2,
  "operatingDate": "2026-12-22",
  "consultedDate": "2026-12-22",
  "operationalContext": "BEFORE_FIRST_SERVICE",
  "hoursStatus": "CONFIGURED",
  "services": [
    /* services de consultedDate, triés par début ; chacun porte aussi indicators + arrivals (Lot B) */
  ],
  "currentService": null,
  "nextService": {
    /* ServiceSummary */
  },
  "previousService": {
    /* ServiceSummary | null */
  },
  "nextTransition": {
    "type": "SERVICE_START",
    "at": "...",
    "localDateTime": "2026-12-22T12:00",
    "serviceId": "svc:2026-12-22:0",
  },
  "selection": { "mode": "AUTO", "reason": "NEXT_SERVICE", "serviceId": "svc:2026-12-22:0" },
  "service": {
    /* ServiceSummary + */
    "indicators": {
      /* categories, totals, covers, reservations, walkIns, conditionsUnavailable, balanced */
    },
    "arrivals": {
      /* windowMinutes, windows, firstWindow, peak, nextArrival, nextPendingArrival, remaining, nextTwoHours */
    },
  },
  "unassigned": {
    "date": "2026-12-22",
    "reason": "OUTSIDE_OPENING_HOURS",
    "reservations": 1,
    "covers": 2,
    "pending": { "reservations": 0, "covers": 0 },
  },
  "reliability": { "level": "COMPLETE", "issues": [], "seatingTracking": "MANUAL_NOT_LIVE" },
}
```

`ServiceSummary` : `id`, `operatingDate`, `index`, `start`, `end` (ISO UTC), `startLocal`,
`endLocal`, `openingTime`, `closingTime`, `lastBookingTime`, `lastBookingAt`,
`crossesMidnight`, `durationMinutes`, `status` (`PAST` / `IN_PROGRESS` / `UPCOMING`).

**Champs additifs Lot B (rétro-compatibles)** : chaque élément de `services[]` porte aussi
`indicators` (contrat `ServiceIndicators` identique à `service.indicators`) et `arrivals`
(contrat `ServiceArrivals` identique à `service.arrivals`). L'entrée du service sélectionné est
strictement identique à l'objet `service` (mêmes valeurs, un seul calcul par service). Aucune
clé racine n'est renommée ni retirée, aucune nouvelle route : les consommateurs qui ne lisent
pas ces clés restent inchangés. Les champs sont optionnels côté contrat (une API antérieure ne
les renvoie pas) ; le dashboard prévoit le repli un appel `?serviceId=` par service manquant
(`apps/dashboard/src/app/dashboard/_pilotage/service-context.ts`).
`operationalContext`, `currentService`, `nextService`, `previousService` et `nextTransition`
sont calculés à `now` (journée d'exploitation courante) ; `services`, `consultedDate` et
`service` portent sur la date consultée. Quand `date` est absente, `consultedDate =
operatingDate` par défaut.

Aucune donnée personnelle (nom, téléphone, e-mail, identifiant client) n'est renvoyée ; les
identifiants de réservation ne figurent pas dans la réponse.

## 8. Limites de fiabilité

- Les états `SEATED`/`HONORED` dépendent des mises à jour manuelles de l'équipe (voir
  `seatingTracking`) : l'absence de suivi des installations n'est jamais une preuve de salle
  vide.
- Les horaires `PARTIAL` sont résolus avec les seules périodes valides, avec un avertissement
  explicite ; `MISSING`/`INVALID` ne produisent aucun service.
- Les réservations hors horaires sont comptées dans `unassigned`, pas rattachées de force à un
  service.
- Le socle ne remplace pas le moteur de disponibilité (capacité, tables, rotations) et ne
  modifie aucune règle de réservation, d'allocation, de paiement ou de campagne.
- `zonedTimeToUtc` (utilisé par le moteur de disponibilité et le MCP) reste en une passe :
  le socle utilise sa propre conversion deux passes pour les bornes de service ; la migration
  du moteur de disponibilité est hors périmètre de ce lot (voir §10).
- Performance : aucune mesure PostgreSQL réelle n'est extrapolée depuis les fixtures ; voir le
  rapport de livraison pour la mesure locale éventuelle. Les requêtes sont bornées (voir §9).

## 9. Architecture et requêtes

Séparation stricte :

- `service-resolution.ts` : résolution temporelle pure (horaires, fuseau, DST, contextes,
  sélection, `serviceId`). Aucun accès base.
- `service-indicators.ts` : agrégation pure des indicateurs (partition, couverts).
- `service-arrivals.ts` : agrégation pure des fenêtres d'arrivée et pics.
- `service-context.service.ts` : orchestration (`getServiceContext`) et assemblage pur
  (`buildServiceContext`, utilisé par les tests/fixtures et le rapport).
- `service-context.routes.ts` : route Fastify, permissions, validation, mapping d'erreurs.

`getServiceContext` effectue au plus quatre requêtes bornées, jamais de N+1 ni d'historique
complet :

1. `restaurant.findUnique` (fuseau, horaires, fermetures) ;
2. `reservation.findMany` sur `[date consultée 00:00, date consultée + 2 jours 00:00[` en
   heure locale du restaurant, `isTest = false`, scopé `restaurantId` ;
3. `reservationAuditLog.findMany` + `reservationPayment.findMany` groupés (résolveur P0)
   uniquement s'il existe des réservations `PENDING` dans au moins un service de la date
   consultée. Depuis le Lot B, les conditions sont chargées **une seule fois** pour toutes les
   réservations `PENDING` des services de la journée (jamais une lecture par service) et
   alimentent les `indicators` de chaque service ainsi que ceux du service sélectionné.

## 10. Compatibilité et migrations futures des consommateurs

Aucun consommateur existant n'est migré dans ce lot ; leurs comportements restent inchangés.
Cartographie de l'audit ciblé :

| Consommateur                                                         | Définition actuelle / limites relevées                                                                                                                | Migration future (lot ultérieur)                                                                                              |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `companion/tonight.ts` (« Ce soir »)                                 | Découpage fixe `SERVICE_SPLIT_HOUR = 16` en heure locale ; service = moitié de journée civile ; `'Europe/Paris'` par défaut                           | Lire `services` et `currentService`/`nextService` du socle ; `midi`/`soir` ne sont pas des services métier                    |
| `marketing/fill-forecast.ts`, `fill-service.service.ts`              | Même découpage à 16h (`serviceWindow`), fenêtres fixes ; disponibilité/capacité via le moteur de disponibilité                                        | Utiliser les services résolus (bornes réelles) pour le remplissage ; conserver la vérification de disponibilité               |
| `dashboard/ServiceToday.tsx`, `lib/day-reservations.ts`, `briefing/` | Calculs navigateur (`format(now)` dans le fuseau du navigateur, comparaison de chaînes `'16:00'`, filtre d'états local) ; `v2/reservations/day?date=` | Consommer `GET /dashboard/service-context` (contexte, services, arrivées, indicateurs) sans recalcul côté client              |
| `floor-plan` / Salle / Service Copilot                               | Walk-ins = lignes `Reservation` `source = WALK_IN`, `state = SEATED` ; installations manuelles                                                        | Réutiliser `walkIns`/`installedNow` ; ne jamais déduire « salle vide » de l'absence de `SEATED`                               |
| Centre de décisions (`decisions/`)                                   | Utilise déjà le résolveur P0 ; aucune notion de service résolue                                                                                       | Réutiliser `serviceId`/contexte pour cibler les décisions du service courant, sans changer le contrat des décisions           |
| Pilotage (`pilot-kpis.service.ts`)                                   | KPIs globaux par état, sans service                                                                                                                   | Ajouter des KPIs par service à partir des catégories et des fenêtres d'arrivée                                                |
| Rapport du soir (`evening-report.worker.ts`)                         | Journée civile du restaurant (`restaurant-day.ts`)                                                                                                    | Aligner la notion de « service du soir » sur les services résolus (y compris après minuit)                                    |
| Moteur de disponibilité (`availability-capacity-aware.service.ts`)   | Utilise `effectiveOpeningHours` + `zonedTimeToUtc` (une passe) et `bookingSlotsOf` ; règles de capacité inchangées                                    | Unifier la conversion des heures murales proches des transitions DST ; ne pas changer les règles d'allocation sans validation |
| `opening-hours.schema.ts`                                            | Validation à l'écriture (ordre, chevauchement, `lastBooking`, ≤ 06h00)                                                                                | Inchangé ; le socle lit le même JSON                                                                                          |

## 11. Tests et vérifications

- Fixtures synthétiques : `apps/api/src/modules/service-context/__tests__/fixtures.ts`
  (15 configurations : deux services, continu, soir unique, brunch, après minuit, semaine
  fermée, fermeture exceptionnelle, horaires absents, illisibles, partiels, fuseau étranger,
  été, hiver, services adjacents, dernier créneau).
- Tests ciblés : `service-resolution.test.ts`, `service-indicators.test.ts`,
  `service-arrivals.test.ts`, `service-context.service.test.ts`,
  `service-context.routes.test.ts`, `service-context.report.test.ts` (7 scénarios de rapport,
  sans PII). Lot B (champs additifs) : `services[]` porte `indicators`+`arrivals` pour chaque
  service, égalité stricte avec `service`, service vide à zéro, service après minuit, erreur
  partielle `PARTIAL` propagée par service, conditions `PENDING` lues en un seul lot tous
  services confondus, forme racine inchangée (18 clés) et absence de PII vérifiées sur la
  route. Non-régressions pertinentes : timezone, résolveur P0, décisions, role policy,
  Companion « Ce soir », prévision de remplissage, `opening-hours`/`closures` partagés.
- Les résultats réels (fichiers/tests passés, typecheck, lint, build API, `verify:precommit`)
  sont consignés dans le handoff et le `Journal.md` du 2026-12-21.

## 12. Arbitrages UX résiduels

- Seuil de service « imminent » fixé à 60 minutes (`IMMINENT_SERVICE_MINUTES`) : constante
  métier documentée, à ajuster si le produit préfère un autre seuil ; le briefing à 17h30
  reste une décision d'affichage indépendante.
- Sélection automatique : service en cours, sinon prochain service du jour consulté, sinon
  dernier service du jour. Une sélection manuelle future utilisera `serviceId`.
- Fenêtres d'arrivée : 30 minutes alignées sur les demi-heures murales ; les fenêtres vides
  ne sont pas renvoyées (le frontend dérive la grille complète depuis `start`/`end`).
- Le socle retourne des faits (états, fenêtres, pics) sans libellés de présentation ; les
  textes et mises en avant restent à définir dans le futur écran Pilotage.
