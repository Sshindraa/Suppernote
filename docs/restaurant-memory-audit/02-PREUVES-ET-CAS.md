# 02 — Preuves, analyses approfondies et trois cas

> Date : 2026-12-21 (CET). Dépôt `/Users/hamza/Projects/Suppernote`, branche `wip/connect-19-12`, HEAD `d0146610`.
> Lecture du code et de l'état de travail local ; aucun accès base, prod, staging, ni .env. Tests unitaires isolés exécutés (§ 5).

## 1. Les douze connaissances prioritaires — analyse approfondie

Pour chacune : sortie utile, silence, cas de test, composant à réutiliser. Aucun seuil universel n'est inventé : les seuils
cités sont ceux du code ou des paramètres du restaurant.

### 01 · Services naturellement forts

- **Sortie utile** (Pilotage) : « Vendredis soir : médiane 58 couverts confirmés sur 8 services comparables ; 4 services au-dessus, 4 en dessous » avec la période et le nombre de services. Aujourd'hui, `service-context` calcule les couverts par service pour une date ; il ne fait pas d'agrégat historique.
- **Silence** : horaires absents/invalides (`hoursStatus` ≠ `CONFIGURED`), moins de 4 services comparables, ou historique d'horaires susceptible d'avoir changé sans trace. Ne pas qualifier un service de « fort » sur 1–2 services.
- **Test** : deux services (12 h–14 h 30, 19 h–23 h), service du vendredi 18 h–02 h (rattaché au vendredi), fermeture exceptionnelle, changement d'heure ; `isTest=true` exclu ; réservation hors horaires dans `unassigned` (`service-resolution.test.ts`, `service-context.service.test.ts`).
- **Réutiliser** : `service-context/service-resolution.ts` (`resolveOperatingDay`, `resolveServices`/`buildServiceContext`), `service-indicators.ts`, `restaurant-day.ts`. Ne pas recopier `periodStart` ni les fenêtres `setHours`.

### 02 · Services structurellement faibles

- **Sortie utile** (Marketing) : « Mardi midi : 12 places vides prévues (source historique, 6 services comparables) ; 2 services avec historique insuffisant » — le calcul `forecastEmptyPlaces` existe ; `fill-suggestions.service.ts` retient les services au-delà de 8 places et 30 % de capacité (seuils codés en dur, à ne pas présenter comme universels).
- **Silence** : `forecastSource='simple'` (<4 services), capacité inconnue (pas de plan de salle), ou <2 h avant le premier créneau (`MIN_LEAD_MS`). Ne pas suggérer une campagne sur un service déjà ciblé sans le dire.
- **Test** : 3 services comparables → `forecastSource='simple'` ; 4+ → médiane ; fermeture ; fuseau non-Paris ; service 18 h–02 h ; exclusion `isTest`.
- **Réutiliser** : `fill-forecast.ts`, `fill-service.service.ts` (`loadServiceFillContext`, `serviceCapacity`), mais remplacer `dayBounds`/`serviceWindow` (16 h, Paris) par les services résolus (`service-resolution.ts`) et `Restaurant.timezone`. Le service de test `fill-forecast.test.ts` et `fill-service.service.test.ts` existent.

### 03 · Moment où un service se remplit

- **Sortie utile** : « Pour les 6 derniers vendredis soir, à J-1 16 h, 38 % des couverts finaux étaient déjà confirmés (médiane), soit 24 couverts ; cette semaine : 42 confirmés → au-dessus du rythme habituel » — nécessite une courbe ou un instantané à échéance fixe.
- **Silence** : moins de 4 services comparables, horaires non versionnés, ou réservations modifiées dont l'ancienne date/taille n'est pas connue. Ne pas conclure « retard » depuis une requête sur les lignes encore actives aujourd'hui.
- **Test** : mini-cas du § 2 (6 attendus) ; réservation annulée après l'échéance ; passage 2→5 après échéance ; réservation déplacée d'un autre vendredi vers celui-ci après échéance ; réservation créée via liste d'attente (sans audit `reservation_created`).
- **Réutiliser** : `ReservationAuditLog` (état par transitions), `service-resolution.ts`, `fill-forecast.ts` pour la mécanique « même délai avant service ».

### 04 · Part des réservations à la dernière minute

- **Sortie utile** : distribution des délais (ex. déciles) par service et taille, avec effectif, sans imposer un seuil : « vendredi soir, 4 personnes : médiane 2 j avant, 25 % des réservations à moins de 6 h — 18 réservations ».
- **Silence** : effectif <20 réservations sur la cellule ; service non résolu ; mélange de canaux non homogène ; si le restaurateur n'a pas défini « dernière minute ».
- **Test** : bornes de délai (négatif = réservation le jour même), fuseau, `isTest` exclu, réservation déplacée (l'ancienne heure manque : marquer l'incertitude), service après minuit.
- **Réutiliser** : `Reservation.createdAt/reservedAt/partySize/state`, `service-resolution.ts` ; le seuil de `fill-forecast` (arrivées après le même délai) ne répond qu'au volume, pas à la proportion.

### 06 · Délai de réservation par service et groupe

- **Sortie utile** : « Groupe de 6, samedi soir : 60 % réservent plus de 5 jours avant ; médiane 4 j (n=12) » ; pour dimensionner les campagnes et les relances.
- **Silence** : petits effectifs ; groupes > `maxPartySize` (hors parcours en ligne) ; service fermé depuis ; modifications de date non auditée.
- **Test** : mêmes bords que 04 ; groupe 1 vs 8 ; réservation créée par appel vs web (`channel`), `isTest` exclu.
- **Réutiliser** : requête `Reservation` + `service-resolution.ts` ; l'audit `reservation_created.metadata.partySize` conserve la taille initiale, utile si la taille a changé.

### 10 · Moments de contact

- **Sortie utile** : carte 7 × 24 h des appels (déjà `buildHeatmap`), complétée par les messages et réservations ; % hors horaires (`computeCallStats`, `computeCallPerformance`).
- **Silence** : appels de test non discernables (`Call` n'a pas d'`isTest`) ; période trop courte (<1 semaine) pour parler de motif ; fuseau serveur (utiliser `restaurant.timezone`).
- **Test** : fuseau restaurant (America/New_York), changement d'heure, message sans `callId`, réservation `isTest` exclue, appel sans `outcome` compté.
- **Réutiliser** : `calls/call-insights.ts` (`resolveCallsPeriod`, `buildHeatmap`, `computeCallPerformance`), `call-stats.ts` ; ne pas dupliquer la fenêtre horaire.

### 21 · Véritables habitués

- **Sortie utile** : fiche service « Habitué — 4 visites en 90 jours », CRM filtre `lifecycle=regular`, voix « Déjà venu 7 fois ».
- **Silence** : client avec 0–1 visite ; si les no-shows ne sont pas marqués (une `CONFIRMED` passée est comptée comme visite par `isPastVisitState`) ; réservations de test non filtrées dans `summarizeLifecycleReservations` (point à corriger).
- **Test** : 3 visites en 90 j → `regular` ; 2 visites → `active` ; absence marquée → exclue ; `isTest` doit être exclu (test à ajouter) ; seuils dans `LIFECYCLE_THRESHOLDS`.
- **Réutiliser** : `customer-lifecycle.ts` (`computeCustomerLifecycle`, `loadCustomerVisitStats`), `customer-service-card.ts` (`buildServiceCard`), `customer-voice-profile.ts`.

### 24 · Taille et horaires habituels

- **Sortie utile** : voix « Taille de groupe habituelle : 2 personnes » (médiane des visites) ; CRM affiche `service_preference` déclaré. Pour les horaires, aucune statistique n'est calculée.
- **Silence** : aucune visite passée ; `partySizeTypical` issu d'une seule réservation (moyenne 70/30 dès la création) ; préférence non confirmée (`VOICE_SUGGESTION` sans `confirmedAt`).
- **Test** : médiane paire/impaire (`summarizeVisitHistory`), préférence expirée (`expiresAt`), préférence voix non confirmée exclue, correction de préférence par l'équipe.
- **Réutiliser** : `customer-voice-profile.ts` (`summarizeVisitHistory`, `selectVoicePreferences`), `customer-crm.routes.ts` (PUT/DELETE préférence), `CUSTOMER_PREFERENCE_KEYS` ; pour les heures, ajouter un histogramme sur les visites passées.

### 26 · Services avec le plus d'annulations

- **Sortie utile** : « Samedi soir : 6 annulations pour 42 réservations attendues (14 %) sur 8 semaines » avec dénominateur explicite.
- **Silence** : dénominateur <10 ; service sans horaires ; annulations non auditées (théoriquement toutes passent par le lifecycle, mais vérifier les chemins legacy) ; ne pas confondre annulations et no-shows.
- **Test** : annulation après modification de date ; annulation le jour même ; `isTest` exclue ; réservation via liste d'attente sans `reservation_created` ; service après minuit.
- **Réutiliser** : `ReservationAuditLog` `reservation_cancelled` + `Reservation.reservedAt/state`, `service-resolution.ts` ; `computeNoShowStats` pour la part no-show (définition différente).

### 27 · Délai des annulations

- **Sortie utile** : « 60 % des annulations arrivent plus de 24 h avant ; médiane 18 h » pour dimensionner les offres de dernière minute.
- **Silence** : si l'heure a été modifiée après annulation sans ancienne valeur (`changedFields` contient `date`/`time` mais pas de valeur) ; <10 annulations ; période trop courte.
- **Test** : annulation à H-2, H-30, après le début ; réservation déplacée avant annulation ; réservation `PENDING` annulée ; fuseau.
- **Réutiliser** : audit `reservation_cancelled.createdAt` + `Reservation.startsAt ?? reservedAt` ; marquer les lignes dont l'audit de modification contient `date`/`time`.

### 36 · Concentration excessive des arrivées

- **Sortie utile** : « Pic 20 h–20 h 30 : 14 couverts confirmés sur 6 arrivées (2 réservations en attente à part) » — `computeServiceArrivals` le produit ; l'agent Pilotage V2 ajoutait des écrans `_pilotage` (WIP) au moment de l'audit.
- **Silence** : aucune arrivée confirmée (`peak=null`), horaires inconnus, service fermé, réservations hors horaires (`unassigned`) ; libeller « arrivées prévues » et non « constatées ».
- **Test** : fenêtres `[début, fin[` sur demi-heures murales, 19 h 30 dans la fenêtre suivante, ex æquo (`tied`), `PENDING` séparé, changement d'heure, service après minuit (`service-arrivals.test.ts`).
- **Réutiliser** : `service-context/service-arrivals.ts`, `service-context.service.ts` (`GET /dashboard/service-context`), et les écrans `_pilotage/ServiceTimeline.tsx` (WIP).

### 39 · Situations provoquant des interruptions

- **Sortie utile** : « 42 % des appels : question horaires ; 18 % : réservation ; 9 % : message » (`byIntent`, `byResult`), et une liste des messages à traiter (`Message PENDING`). Les messages n'ont pas de catégorie.
- **Silence** : ≤10 appels sur la période ; `outcome=MESSAGE` sans ligne `Message` (ne pas compter un message laissé) ; un appel de test peut être dans le total (`Call` sans `isTest`) ; ne pas déduire un motif de la transcription.
- **Test** : `outcome` nul → `unfinished` ; `outcome=MESSAGE` + 0 `Message` ; message PENDING/DONE ; appel hors horaires ; `isTest` lié à une réservation exclue de la conversion.
- **Réutiliser** : `calls/call-insights.ts` (`summarizeCalls`, `getCallPerformance`, `getCallRequests`), `call-stats.ts`, `calls/call.routes.ts`, `Message` (schéma:2392).

## 2. Cas A — Faut-il lancer une campagne pour vendredi soir ?

### Ce que le système peut faire aujourd'hui

- `fill-forecast.ts` calcule déjà une **médiane des arrivées tardives** sur 12 semaines, à délai identique avant le service, avec minimum 4 services comparables ; `fill-suggestions.service.ts` en déduit des places vides prévues. Mais : découpage fixe à 16 h en `Europe/Paris`, capacité = somme des tables actives (une rotation), historique filtré sur les états comptés **actuels**, campagnes passées non exclues.
- Il n'existe **aucune requête `asOf`** : partout, `Reservation.state` est l'état final. Une requête « réservations créées avant jeudi 16 h et encore actives » donne donc un résultat biaisé (elle exclut les annulations ultérieures et intègre les tailles finales).

### Mini-cas de contrôle

À l'échéance T (jeudi 16 h), deux réservations confirmées : A = 4 personnes, B = 2 personnes → **6 attendues**. Ensuite A est annulée, B passe à 5, et une demande de 3 est confirmée après T.

- Requête naïve (`createdAt < T`, état final compté) : B compte 5, A exclue, C exclue (créée après T) → **5**. Faux.
- Reconstruction par audit, si les traces sont complètes : `reservation_created` de A (`createdAt < T`, `metadata.partySize=4`, `toState=CONFIRMED`) et B (`partySize=2`) ; `state_transition`/`reservation_cancelled` de A après T → A était confirmée à T ; `reservation_fields_changed` de B après T → B était à 2 **si** l'ancienne valeur est connue ; C créée après T → exclue. Résultat correct **6**.
- **Limites qui empêchent la reconstruction en général** :
  1. `reservation_created` ne contient **ni `reservedAt`/`startsAt` ni le canal** (metadata : `partySize`, `channel`, `requiresManualValidation`, `awaitingCardGuarantee`, `overbooked` ; legacy : `source`, `callId`, `partySize`). Impossible de savoir où était la réservation à T si elle a été déplacée vers/depuis vendredi.
  2. `reservation_fields_changed` du chemin legacy (`ReservationService.update`, dashboard/API) ne stocke que `changedFields: ['party_size','date','time',...]`, **aucune ancienne valeur** (commentaire `reservation.service.ts:152`). Seul `modifyReservation` (MCP/lien personnel) écrit `previousStartsAt` et `previousPartySize` (`agentic-reservations/core/reservation.service.ts:1041-1057`).
  3. `reservation_created` manque pour les promotions de liste d'attente (`waiting-list.service.ts:272-305` écrit seulement `waiting_list_promoted`) et pour les walk-ins (`reservation_seated`, `fromState=null`). Les tests `isTest` doivent être exclus.
  4. Les services/horaires/fermetures ne sont pas versionnés : `Restaurant.openingHours` et `closures` sont une seule valeur courante ; `service-resolution.ts` applique la configuration actuelle à une date passée.
  5. La durée de conservation de l'audit n'est pas définie dans le code (pas de purge vue) ; l'audit est append-only (`audit-log.service.ts`), mais l'horizon réel est inconnu sans base.
- **Instantané minimal suffisant** : oui pour le nombre attendu. Un agrégat par restaurant / date d'exploitation / service à des échéances fixes (ex. J-2 et J-1 16 h locales) : `confirmedReservations`, `confirmedCovers`, `pendingReservations`, `pendingCovers` (à part), `byChannelCounts`, `isTest=false`, `configHash` (horaires+fermetures+fuseau). Pas de noms ni téléphones. Pour le détail par réservation, un snapshot de tuples (reservationId, partySize, startsAt, state) ou la correction de l'audit (valeurs avant/après) serait nécessaire.

### Définition proposée

- **Services comparables** : même date d'exploitation jour de semaine, même service résolu (`svc:{date}:{index}`, horaires actuels identiques via `configHash`), hors fermetures, fenêtre 8–12 semaines, `isTest=false`.
- **Rythme habituel** : médiane des couverts confirmés à la même échéance relative (T−24 h, T−2 h) sur ces services ; nb de services et min/max affichés ; pas de moyenne seule.
- **Vérification sur services passés sans leur avenir** : pour chaque service passé S, calculer la prévision avec uniquement les services antérieurs à S (fenêtre glissante) et comparer au **snapshot** de S à l'échéance ; publier l'erreur médiane absolue et le taux de services où la prévision aurait changé la décision. Sans snapshot, la validation n'est pas possible (l'état final ne peut pas servir de vérité « à T »).
- **Retard de remplissage ≠ preuve d'efficacité** : une campagne peut remplir, mais l'efficacité causale exige un témoin (le mécanisme `HOLDOUT_RATE` existe déjà dans `fill-service.service.ts` / `fill-targeting.ts`) et un volume suffisant. Sans témoin, dire « attribué », pas « causé » ; le volume très faible (essais créés à la main, cf. mémoire produit) rend l'A/B aléatoire non concluant — préférer une comparaison séquentielle.
- **Sorties** : `ATTENDRE` (au-dessus du rythme habituel ou écart dans la variabilité), `EXAMINER` (en dessous, historique suffisant), `HISTORIQUE_INSUFFISANT` (<4 comparables ou config modifiée).

## 3. Cas B — Peut-on accueillir huit personnes supplémentaires à 20 h ?

- **Simple addition** : ajouter 8 aux couverts confirmés (`confirmedForService`) ne suffit pas — il y a des réservations `PENDING` distinctes, des walk-ins (`installedNow`), et la capacité par table.
- **Concentration des arrivées** : `computeServiceArrivals` donne le pic 30 min ; ajouter 8 à 20 h peut créer un pic même si la capacité totale le permet ; les fenêtres sont en heure murale, le service peut déborder après minuit.
- **Capacité configurée vs disponibilité effective** : `CapacityAwareAvailabilityService.getAvailability` exige **une table active** avec `minCapacity ≤ 8 ≤ capacity`, libre sur la durée du service (`resolveServiceDurationMinutes`, défaut 120 min), dans la section demandée, avec placement virtuel des réservations sans table (`planUnassignedSeating`) et blocage global si une réservation sans table n'est absorbée par aucune table. Les `AgenticHold` actifs comptent (`loadSeatingItems`). Les combinaisons de tables (`TableCombination`) **ne sont pas utilisées** : un groupe de 8 sans table de 8 peut être refusé à tort. `capacitySpecials.totalCapacity` n'est pas utilisé par la disponibilité.
- **Contraintes humaines et bancaires** : `maxPartySize` (plafond de policy et de table physique, `resolveEffectiveMaxPartySize`), `requireManualValidation` (validation humaine), empreinte bancaire `CARD_GUARANTEE` (paiement `PENDING`/conditions), `minLeadTimeMinutes` (fixe), liste d'attente si activée, capacité cuisine absente, effectifs absents, zones sans attributs. Le moteur ne connaît ni cuisine ni personnel ni confort.
- **Risques de double comptage** : `confirmedForService` inclut `SEATED`/`HONORED` ; ne pas ajouter les walk-ins une deuxième fois ; `PENDING` séparé ; une réservation `SEATED` reste comptée dans `confirmedForService` ; les walk-ins `source='WALK_IN'` sont hors `confirmedForService` mais dans `categories.seated`/`installedNow`.
- **Ce que Pilotage peut afficher honnêtement en aperçu** : contexte du service, couverts confirmés / encore attendus / installés / en attente, fenêtres d'arrivée et pic avec libellé « prévus », résultat de disponibilité pour 8 à 20 h (`available` oui/non) et raison lisible (table trop petite, créneau bloqué, fermé, hors horaires). **Doit rester du ressort du moteur de disponibilité ou de l'équipe** : toute promesse d'acceptation, le choix de combiner des tables, la surcharge cuisine, le confort, l'ouverture d'une zone. Aucune action réelle n'est à déclencher par l'aperçu.

## 4. Cas C — Que perd-on lorsqu'un client demande 20 h 30 et repart sans réserver ?

| Étape                          | Téléphone                                                                                                     | Widget / site public (Connect, /book)                                                                                                                 | Autres canaux                           | Trace durable ?                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------ |
| Créneau demandé                | Transcription éventuelle ; pas de champ structuré ; `VoiceCallTelemetry.availabilitySearchCount` = compteur   | `GET /public/r/:slug/availability` sans écriture ; `availability_requested` défini mais jamais émis ; preview Connect = compteur Prometheus seulement | MCP `check_availability` non journalisé | **Non** (sauf transcription)   |
| Résultat de disponibilité      | idem ; `lastAvailabilityResult` en mémoire de session seulement                                               | idem                                                                                                                                                  | —                                       | **Non**                        |
| Alternative proposée / refusée | mémoire de session ; pas d'événement                                                                          | grille renvoyée, pas de journal                                                                                                                       | —                                       | **Non**                        |
| Abandon sans réponse           | `Call.outcome` (`NO_ACTION`, `INFO`, `ERROR`, `null`) et `durationSec` ; pas de créneau                       | visites/compteurs Redis 32 j (ouverture du widget, conversion) sans créneau                                                                           | —                                       | Partiel (issue d'appel)        |
| Réservation finale             | `Reservation` liée par `callId`                                                                               | `Reservation` `channel=WEB`, `source`, `qrSupport`                                                                                                    | —                                       | Oui                            |
| Liste d'attente                | Aucun outil de liste d'attente dans les schémas voix (`createReservation`, `takeMessage`, `handoffToManager`) | `WaitingListEntry` : `slotStart`, `partySize`, `status` PENDING/PROMOTED/CANCELLED/EXPIRED, `createdAt`, `promotedReservationId`                      | MCP `join_waiting_list`                 | **Oui, si activée et remplie** |

- **Traces déjà reliables** : `Call` ↔ `Reservation` (via `callId`, unique), `Reservation` ↔ `PosCheck` (rapprochement), `WaitingListEntry` ↔ `Reservation` promue (`promotedReservationId`), `Call` ↔ `Message` (`callId`), `Customer` par téléphone (identité unique par restaurant) ; `ConnectAnalytics` ne relie que des compteurs, pas le créneau.
- **Une recherche de disponibilité ≠ client perdu** : le client peut vérifier plusieurs jours, plusieurs tailles, revenir, ou ne pas être un client (bot, aperçu dashboard). Le widget ouvre un jeton de visite Redis 24 h (`openWidgetVisit`) et ne compte une conversion qu'une fois (`convertWidgetVisit`) ; le site Connect a un jeton de visite 24 h et des compteurs journaliers 32 jours (`connect-page-metrics.ts`). Les requêtes répétées d'une même session **ne sont pas distinguées** au-delà de ces compteurs.
- **Différences de couverture** : le widget/Connect et la voix ne partagent pas la même définition de « demande » ; les appels n'ont pas d'`isTest` ; la liste d'attente n'existe que si `waitingListEnabled` ; les événements `reservation_hold_created`/`reservation_failed` portent date/heure/taille mais le worker `connect-analytics.worker.ts` ne fait qu'incrémenter `suppernote_connect_events_total{event,source}` (perte des attributs), et `waiting_list_joined` n'est pas dans `VALID_EVENTS` (événement ignoré). Conséquence : la demande à 20 h 30 est perdue sauf si elle a abouti à une entrée de liste d'attente ou une réservation.

## 5. Vérifications exécutées (Vitest local, sans réseau, sans base)

| Lot                                                                                                 | Fichiers |   Tests | Résultat    |
| --------------------------------------------------------------------------------------------------- | -------- | ------: | ----------- |
| Contexte de service + `restaurant-day`                                                              | 6        |      70 | ✅          |
| Décisions + Companion (`catalog`, `tonight`)                                                        | 4        |      65 | ✅          |
| Appels (`call-insights`, `call-period`) + `fill-forecast`                                           | 3        |      40 | ✅          |
| Conditions de confirmation + fiabilité indicateurs                                                  | 2        |      25 | ✅          |
| Remplissage (`fill-forecast`, `fill-service`, `fill-targeting`)                                     | 3        |      47 | ✅          |
| Clients (`lifecycle`, `service-card`, `voice-profile`)                                              | 3        |      24 | ✅          |
| Service Copilot (6 services : service, pulse, simulation, delay-impact, telemetry, turn-prediction) | 6        |      36 | ✅          |
| Disponibilité / placement / allocation                                                              | 3        |      98 | ✅          |
| Rapports et attribution marketing                                                                   | 2        |      25 | ✅          |
| Cycle de vie et modification de réservation                                                         | 2        |      20 | ✅          |
| `call-stats` + `fill-suggestions`                                                                   | 2        |      34 | ✅          |
| CRM client (`customer-crm.service`, voix suggestions, timeline)                                     | 3        |      29 | ✅          |
| **Total première passe**                                                                            | **39**   | **513** | **0 échec** |
| Re-exécution `service-context` après modification concurrente (inclut `service-context.report`)     | 6        |      74 | ✅          |

Commandes : `npx vitest run <fichiers>` depuis `apps/api`. Aucun test n'a été ajouté ni modifié. Aucune base, aucun service, aucun appel externe.

## 6. Contrôles transverses demandés

- **Services ouverts, changements d'horaires, fermetures, fuseau, minuit, DST** : `service-resolution.ts` fusionne la partie après minuit (fermeture ≤ 06 h 00), rattache le service au jour de début, applique `closures` et `effectiveOpeningHours`, gère l'heure inexistante (saut DST décalé au premier instant valide) et ambiguë (occurrence tardive) via une conversion deux passes (`restaurantWallTimeToInstant`). Limite : **aucun historique** des horaires/fermetures ; un service passé est résolu avec la config actuelle. Le moteur de disponibilité utilise encore `zonedTimeToUtc` en une passe (limite documentée, non modifiée).
- **Événements de réservation** : création (`reservation_created`), modification (`reservation_fields_changed`), transitions (`state_transition`, `reservation_seated`, `reservation_honored`, `reservation_no_show`, `reservation_cancelled`, `reservation_failed`, `hold_expired`), suppression (`reservation_deleted`, clôture terminale), table (`reservation_table_reallocated`/`released`). **Trous** : créations par promotion de liste d'attente et walk-in ; anciennes valeurs absentes hors MCP/lien personnel ; `reservation_created` sans `reservedAt`.
- **Historique vs état final** : aucune API/requête `asOf` ; tous les calculs (dashboard, Companion, remplissage, no-show, ROI) lisent `Reservation.state` courant. Un événement futur (annulation, modification) fausse toute observation passée. Seul l'audit permet une reconstruction partielle.
- **Arrivée prévue / constatée / placement** : prévue = `startsAt`/`reservedAt` ; placement = `Reservation.tableId` et `reservation_seated.createdAt` ; honoré = `reservation_honored.createdAt`. `service-context` calcule les arrivées sur `startsAt` et prévient que `seatingTracking = MANUAL_NOT_LIVE` ; `installedNow: 0` ne prouve pas une salle vide. Les `régime`/`accessibilité` de la fiche service ne viennent que de préférences confirmées (jamais notes libres ni suggestion vocale non confirmée).
- **Appels avec résultat incomplet** : `Call.outcome` nullable (`unfinished` dans les stats) ; `intent` nullable (`unknown`). `durationSec` nullable. Pas de champ `answered` : le taux de réponse du dashboard = part des appels avec `outcome` non nul (proxy, documenté dans `indicator-dictionary.md`). `Call` n'a pas d'`isTest` ; un appel de test lié à une réservation `isTest` reste dans le total des appels mais pas dans `call_reservations`.
- **Messages non matérialisés** : `outcome=MESSAGE` sans ligne `Message` (constat audit Appels : 225 outcomes pour 447 réservations liées en démo) ; ne pas compter de message sur le seul outcome. `Message.status` est une chaîne libre `PENDING`/`DONE` ; pas de catégorie ni d'acteur de traitement.
- **Identité client** : `Customer` unique par `(restaurantId, phone)` ; `CustomerIdentity` unique par `(restaurantId, type, normalizedValue)` (PHONE, EMAIL, POS_CUSTOMER_ID) ; fusions auditées (`CustomerMergeAudit`, `mergedIntoId`) ; `call-insights` marque un rappel de client comme ambigu quand plusieurs fiches matchent. Pas de rapprochement inter-restaurants (hors CRM groupe, flag coupé) ; aucune inférence sensible. Les identifiants de test `isTest` sur `Reservation` ne sont pas exclus du calcul de visites `summarizeLifecycleReservations` (à corriger).
- **CA estimé / encaissé / rentabilité** : `estimatedRevenue` (souvent `partySize × 35` à la création legacy) ; `confirmedRevenue` (saisie/import) ; le dashboard affiche `COALESCE(confirmedRevenue, estimatedRevenue)` sous « CA estimé » ; POS = tickets importés (`PosCheck`) et rapprochés (`ReservationCheckMatch`), avec montants confirmés côté Connect ; paiements Stripe = modules séparés ; **aucun coût** (matière, personnel, énergie) donc pas de rentabilité. `computeRoi` estime des commissions évitées, pas une marge.
- **Attribution vs causalité** : `MarketingConversion` (`RESERVATION_CREATED`, `RESERVATION_HONORED`) est créé sur lien signé/session ou clic, et désactivé à l'annulation ; `recordMarketingHonoredConversions` ne promeut que les conversions actives ; le rapport de campagne sépare attribué/estimé/confirmé. Aucun plan randomisé hors témoin de remplissage (`HOLDOUT_RATE`, `HOLDOUT_INCLUSION_REASON`) ; un segment qui répond = corrélation attribuée, pas effet causal.

## 7. Limites de l'audit et preuves susceptibles d'avoir changé

- **Aucun accès** aux bases (prod/staging/local), aux `.env`, aux flags effectifs, aux volumes réels, aux logs, ni au navigateur. Les affirmations sont des lectures de code et des tests unitaires isolés.
- **Profondeur historique** des audits, réservations, appels, messages, conversions : **inconnue** (aucune purge d'audit trouvée dans le code lu ; durées de rétention marketing/Redis non vérifiées en runtime).
- **Journal 2026-12-10** : aucun `reservation_seated`/`reservation_honored` en prod sur 90 jours — preuve d'exploitation non re-vérifiée.
- **Travail concurrent (Pilotage V2)** : au démarrage, HEAD `d0146610`, 66 fichiers modifiés + 39 non suivis (empreinte `ed3158b3…`). Pendant l'audit, l'état a continué de changer (`git status` 105 → 107 → 110 lignes ; empreintes `195079f3…` puis `e047e474…` à 15:37) : `apps/api/src/modules/service-context/service-context.service.ts` et 3 tests modifiés vers 15:29–15:33, nouveaux écrans `apps/dashboard/src/app/dashboard/_pilotage/{ContextualHeadline,ServiceOverview,ServiceSummary,ServiceTimeline}.tsx`, `use-service-context.ts`, `service-context.ts` et modification de `apps/dashboard/src/app/dashboard/page.tsx`. Les affirmations « pas d'UI consommatrice » pour 36 et « API limitée à un service » pour le contexte de service étaient vraies au relevé initial, plus à 15:33 ; ces éléments WIP n'ont pas été testés/buildés par cet audit.
- **Documentation antérieure** (`docs/intelligence-audit/`, `16-LOT0-INDICATOR-RELIABILITY.md`, `indicator-dictionary.md`, `service-context.md`, `decision-center.md`) utilisée comme orientation et recoupée avec le code ; le document `service-context.md` décrit encore « aucune interface » (contredit par le WIP `_pilotage` postérieur).
- **Autres limites** : pipeline voix non relu intégralement ; workflow Telegram/WhatsApp non exécuté ; `service-context.service.ts` a été relu avant sa modification de 15:29 (seuls les tests ont été rejoués après) ; les tests ont été lancés sur une copie locale en cours de modification.
