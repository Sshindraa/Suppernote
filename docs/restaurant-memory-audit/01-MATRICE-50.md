# 01 — Matrice des 50 connaissances

> Date : 2026-12-21. Commit de référence : `d0146610` (branche `wip/connect-19-12`), plus état de travail local non commité
> (modules `service-context/`, `decisions/`, `restaurant-day.ts`, refonte Appels, `reservation-confirmation-conditions.ts`).
> Pendant l'audit (vers 15:29–15:33 CET), l'agent Pilotage V2 a modifié `service-context.service.ts` et ajouté
> `apps/dashboard/src/app/dashboard/_pilotage/*` : ces éléments sont décrits comme « état de travail en cours » et
> n'ont pas été vérifiés au-delà de leur lecture ; voir `02-PREUVES-ET-CAS.md` § Limites.
> Preuve lue dans le code (chemin + symbole) ; les tests unitaires exécutés sont listés dans `02-PREUVES-ET-CAS.md`.
> Aucune donnée de production ni de base locale n'a été ouverte. « inconnue » = profondeur historique non mesurable sans base.

## États et limites

- **A · Déjà exploitable** : calcul ou règle existant, usage vérifiable dans le code ; limites d'activation/couverture précisées.
- **B · Reconstructible** : traces conservées suffisantes pour un calcul défini et reproductible (pas de calcul existant dédié).
- **C · Historique incomplet** : traces partielles ; manque un état antérieur, une issue, une liaison, un dénominateur ou une durée.
- **D · Collecte à prévoir** : observation nécessaire non produite ou non conservée dans le périmètre vérifié.
- **E · Décision humaine** : préférence, limite, mandat ou règle exigeant déclaration/confirmation explicite (support indiqué).
- **F · Autre dépendance** : donnée externe ou intégration manquante.

| Statut    | Nombre |
| --------- | -----: |
| A         |     13 |
| B         |     10 |
| C         |      7 |
| D         |      5 |
| E         |     14 |
| F         |      1 |
| **Total** | **50** |

Tous les identifiants 01–50 sont présents une fois. Couleurs de l'annexe non réutilisées comme preuve.

## Vue d'ensemble (50 lignes)

|  N° | Connaissance (rappel)                      | Statut | Partiel / dépendances                                     | Preuve principale (code)                                                                                | Décision / premier espace              |
| --: | ------------------------------------------ | ------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------- |
|  01 | Services naturellement forts               | B      | A partiel (`service-context` pour une date) ; C horaires  | `service-context/service-indicators.ts`, `reservations/reservation.service.ts`                          | Pilotage : cadence par service         |
|  02 | Services structurellement faibles          | A      | Dépend du plan de salle ; C campagnes                     | `marketing/fill-forecast.ts`, `fill-suggestions.service.ts`                                             | Marketing : services creux             |
|  03 | Moment où un service se remplit            | C      | A partiel (médiane tardive `fill-forecast`) ; B courbe    | `agentic-reservations/core/reservation.service.ts:662`, `reservations/reservation.service.ts:153`       | Pilotage : retard de remplissage       |
|  04 | Part des réservations dernière minute      | B      | A partiel (volume tardif médian)                          | `marketing/fill-forecast.ts:forecastEmptyPlaces`                                                        | Pilotage / Marketing                   |
|  05 | Saisons, vacances, événements              | F      | C (profondeur inconnue, horaires non versionnés) ; E      | `events/event.service.ts` (billetterie, pas calendrier)                                                 | Pilotage : prévisions contextuelles    |
|  06 | Délai de réservation par service/groupe    | B      | A partiel (seuil tardif)                                  | `Reservation.createdAt/reservedAt` ; `fill-forecast.ts`                                                 | Pilotage : fenêtres de campagne        |
|  07 | Canaux les plus intéressants               | B      | A partiel (volume par canal) ; biais `channel`            | `dashboard/reservation-channels.ts`, `dashboard/dashboard.routes.ts:132`                                | Pilotage : arbitrage canaux            |
|  08 | Horaires demandés, y compris indisponibles | D      | B pour réservations + liste d'attente                     | `connect/connect.routes.ts:652`, `agentic-reservations/core/waiting-list.service.ts`                    | Pilotage / Produit : demande perdue    |
|  09 | Alternatives acceptées                     | D      | Liste d'attente partielle                                 | `voice/stream/manager.ts` (mémoire de session), `connect.routes.ts`                                     | Assistance vocale / widget             |
|  10 | Moments de contact des clients             | A      | B pour messages ; pas de fusion                           | `calls/call-insights.ts:876` (`buildHeatmap`)                                                           | Pilotage : couverture et horaires      |
|  11 | Durée réelle de présence                   | A      | Couverture faible (saisie manuelle)                       | `floor-plan/service-turn-prediction.service.ts`                                                         | Salle / Copilot                        |
|  12 | Durée selon composition                    | A      | Partiel (pas jour/service)                                | `service-turn-prediction.service.ts` (`partyBucket`)                                                    | Salle / Copilot                        |
|  13 | Temps de remise en état d'une table        | D      | Proxy `honored`→prochaine `seated` non exploité           | `ReservationAuditLog` ; aucun événement « prête »                                                       | Salle : rotations                      |
|  14 | Tables/combinaisons qui marchent le mieux  | C      | E critère ; combinaisons inutilisées                      | `table-allocation.service.ts:260-300`, `TableCombination` (schéma)                                      | Salle : suggestions de placement       |
|  15 | Capacité réellement absorbée               | E      | C traces de charge ; pas d'attente ni retour              | `service-copilot-pulse.service.ts`, `reported-delay.ts`                                                 | Salle / Pilotage                       |
|  16 | Tables préservées pour spontanés           | E      | D refus non tracés                                        | `floor-plan` (aucun champ dédié)                                                                        | Salle / disponibilité                  |
|  17 | Seuil de validation humaine                | E      | Support partiel : booléen global + `maxPartySize`         | `RestaurantExposureSettings` ; `policies.service.ts`                                                    | Réservations : groupes                 |
|  18 | Zones à contraintes particulières          | E      | Support partiel : nom de section seulement                | `Section` (schéma:397) ; `Restaurant.practicalInfo`                                                     | Plan de salle / voix                   |
|  19 | Capacité cuisine par créneau               | E      | Support absent (`totalCapacity` non utilisé par la dispo) | `restaurant.routes.ts:191`, `connect-score.service.ts:127`                                              | Réservations : régulation              |
|  20 | Exceptions tolérées par la direction       | E      | C traces (overbook, modifications manuelles)              | `reservation.service.ts:970-980` ; audit `reservation_fields_changed`                                   | Salle / règles                         |
|  21 | Véritables habitués                        | A      | Biais marquage des visites                                | `customers/customer-lifecycle.ts` (`LIFECYCLE_THRESHOLDS`)                                              | Fiche service / CRM / voix             |
|  22 | Tables et zones appréciées                 | A      | Déclaration/confirmation seulement                        | `customer-crm.service.ts:102`, `customer-voice-profile.ts:selectVoicePreferences`                       | Voix / fiche service                   |
|  23 | Occasions célébrées                        | A      | Partiel (texte libre, regex)                              | `customer-service-card.ts:buildServiceCard`, `customer-voice-suggestions.ts`                            | Fiche service                          |
|  24 | Taille et horaires habituels               | A      | Taille = A ; horaires = E (`service_preference`) / B      | `customer.service.ts:224`, `customer-voice-profile.ts:summarizeVisitHistory`                            | Voix / CRM                             |
|  25 | Habitués ayant changé d'habitudes          | A      | Seuils heuristiques                                       | `customer-lifecycle.ts:computeCustomerLifecycle` (`at_risk`)                                            | CRM : réactivation                     |
|  26 | Services avec le plus d'annulations        | B      | Pas de calcul dédié                                       | `ReservationAuditLog` `reservation_cancelled`, `reservedAt`                                             | Pilotage : prévisions                  |
|  27 | Délai des annulations avant service        | B      | Biais si date déplacée sans ancienne valeur               | `ReservationAuditLog.createdAt` + `Reservation.startsAt`                                                | Pilotage / Salle                       |
|  28 | Types de réservations à absences           | B      | Marquage manuel `NO_SHOW`                                 | `dashboard.routes.ts:367` (existant SMS seulement)                                                      | Marketing / rappels                    |
|  29 | Disponibilités libérées remplacées         | C      | Liste d'attente sans offre tracée                         | `WaitingListEntry` ; `waiting-list.service.ts:230-310`                                                  | Salle / Marketing                      |
|  30 | Retards qui perturbent le service          | B      | A partiel (détection + simulation)                        | `reported-delay.ts`, `service-copilot-delay-impact.service.ts`                                          | Salle / Copilot                        |
|  31 | Segments répondant aux campagnes           | A      | Attribution ≠ causalité                                   | `marketing/marketing-report.service.ts`, `MarketingConversion`                                          | Marketing : ciblage                    |
|  32 | Moments d'envoi efficaces                  | B      | Observationnel, pas de témoin                             | `CampaignMessage.sentAt`, `MarketingConversion`                                                         | Marketing : horaire d'envoi            |
|  33 | Types d'offres générant des visites        | C      | Per-campagne A ; type d'offre non structuré               | `MarketingCampaign.objective` (texte), `MarketingConversionType`                                        | Marketing : offres                     |
|  34 | Services remplis sans intervention         | B      | A partiel (prévision 7 j) ; campagnes non exclues         | `fill-forecast.ts:loadForecastHistory`, `MarketingCampaign.targetServiceStart`                          | Marketing : éviter l'inutile           |
|  35 | Fréquentation et rentabilité par service   | C      | F coûts ; POS partiel                                     | `analytics/roi.service.ts`, `pos/pos.routes.ts`                                                         | Pilotage : opportunités                |
|  36 | Concentration excessive des arrivées       | A      | Prévu, pas constaté ; UI Pilotage en WIP                  | `service-context/service-arrivals.ts` ; `apps/dashboard/.../_pilotage/ServiceTimeline.tsx` (WIP)        | Pilotage : alerte de pic               |
|  37 | Charge absorbable par l'équipe             | E      | C traces de charge ; pas d'effectifs                      | `service-copilot-pulse.service.ts`                                                                      | Salle : capacité                       |
|  38 | Zones à ouvrir/fermer                      | C      | E règle ; pas d'historique de config                      | `FloorPlan`/`Section`/`Table.isActive`                                                                  | Salle : organisation                   |
|  39 | Situations provoquant des interruptions    | A      | D messages non catégorisés                                | `calls/call-stats.ts`, `calls/call-insights.ts` ; `Message.content`                                     | Voix / Pilotage : FAQ, automatisations |
|  40 | Qui doit intervenir                        | E      | Rôles globaux seulement                                   | `restaurants/role-policy.ts`                                                                            | Centre de décisions                    |
|  41 | Moments de consultation du responsable     | D      | Aucune télémétrie d'écran                                 | `OnboardingEvent` (onboarding uniquement)                                                               | Pilotage : timing des analyses         |
|  42 | Indicateurs préférés du responsable        | D      | Aucune préférence/clic                                    | —                                                                                                       | Pilotage : hiérarchie                  |
|  43 | Recommandations jugées utiles              | A      | Copilot seul, motif de refus absent                       | `service-copilot-telemetry.service.ts`                                                                  | Salle / qualité Copilot                |
|  44 | Circonstances d'interruption acceptées     | E      | Aucun support par restaurant                              | env. `EVENING_REPORTS_ENABLED`, pas de préférence                                                       | Notifications                          |
|  45 | Décisions à conserver ou déléguer          | E      | Rôles par site seulement                                  | `role-policy.ts`, `RestaurantAccountMembership`                                                         | Gouvernance / autonomie                |
|  46 | Objectif principal du moment               | E      | Support absent                                            | `MarketingCampaign.objective` (par campagne)                                                            | Companion / Pilotage                   |
|  47 | Équilibre remplissage/rentabilité/confort  | E      | Support absent                                            | —                                                                                                       | Pilotage : scénarios                   |
|  48 | Pratiques commerciales incompatibles       | E      | Support absent                                            | —                                                                                                       | Marketing : garde-fous                 |
|  49 | Décisions passées et résultats             | C      | Télémétrie Copilot + rapports ; appréciation absente      | `CopilotTelemetryEvent`, `MarketingCampaignReport`, `service-copilot-delay-recovery-history.service.ts` | Pilotage : apprentissage               |
|  50 | Ce qu'est un service réussi                | E      | Support absent                                            | —                                                                                                       | Pilotage : évaluation                  |

---

## Fiches détaillées 01–50

### 01 · Services naturellement forts — **B** (A partiel, C secondaire)

- **Décision & espace** : savoir quels services portent l'activité pour prioriser la capacité et les campagnes ; premier espace : Pilotage (vue par service).
- **Méthode & preuve** : agréger les réservations par service résolu. Existe pour une date : `service-indicators.ts` + `GET /dashboard/service-context` (testé). Pas d'agrégation historique.
- **Source** : `Reservation.reservedAt/state/partySize/isTest` (schéma:530) ; `service-context/service-resolution.ts` ; `dashboard.routes.ts:132` compte par `createdAt`.
- **Définition** : couverts `CONFIRMED+SEATED+HONORED` dont `reservedAt` tombe dans le service (horaires actuels, fermetures actuelles), `isTest=false` ; unité : couverts/service ; fenêtre : date d'exploitation.
- **Historique & biais** : début = première réservation (profondeur inconnue) ; biais : `openingHours`/`closures` non versionnés, états courants seulement, annulations perdues pour l'analyse ; conséquence : un service peut apparaître plus faible qu'il n'était.
- **Prochaine action** : requête service × jours passés via `service-resolution` (effort S, priorité P1) ; afficher « selon horaires actuels » si l'historique d'horaires manque.

### 02 · Services structurellement faibles — **A** (limites)

- **Décision & espace** : cibler les actions commerciales sur les services à faible remplissage ; Marketing (suggestions de remplissage).
- **Méthode & preuve** : `forecastEmptyPlaces` (12 sem., ≥4 services comparables) + `fill-suggestions.service.ts` (≥8 places vides et 30 % de capacité, 7 jours) ; tests `fill-forecast`, `fill-suggestions` passés.
- **Source** : `marketing/fill-forecast.ts`, `fill-service.service.ts` (`serviceCapacity`), `fill-targeting.ts`.
- **Définition** : places vides prévues = `libres − médiane(arrivées tardives après le même délai)` ; capacité = somme des tables actives (une rotation) ; exclusions `isTest=false` ; fenêtre 12 semaines, même jour/service.
- **Historique & biais** : 12 semaines max ; `serviceWindow` découpe à 16 h et fixe `Europe/Paris` (`DEFAULT_RESTAURANT_TIMEZONE`) ; réservations filtrées sur l'état courant (les annulations ultérieures réduisent l'historique) ; sans plan de salle, capacité inconnue ; campagnes passées non exclues.
- **Prochaine action** : brancher `service-resolution` + fuseau du restaurant, marquer les services ciblés par campagne (effort M, P1) ; ne suggérer qu'avec `forecastSource='historique'` et capacité connue.

### 03 · Moment où un service se remplit — **C** (A partiel)

- **Décision & espace** : décider si un retard de remplissage justifie une action ; Pilotage / Marketing.
- **Méthode & preuve** : courbe des créations par délai avant service ; seule la médiane des arrivées tardives est calculée (`fill-forecast`), pas la courbe.
- **Source** : `Reservation.createdAt` + `reservedAt` ; audit `reservation_created` (`metadata.partySize`, sans date prévue) ; `reservation_fields_changed` (`changedFields` seuls, sans ancienne valeur — commentaire explicite `reservation.service.ts:152`).
- **Définition** : pour un service, nombre/couverts créés à chaque échéance relative (J-7, J-2, J-1 16 h…) ; population : réservations `isTest=false` ; fenêtre 8–12 semaines.
- **Historique & biais** : traces horodatées, mais l'état courant filtre les annulations et les modifications de taille/date ne conservent pas l'ancienne valeur (sauf `modifyReservation` MCP/lien personnel : `previousStartsAt`, `previousPartySize` — `agentic-reservations/core/reservation.service.ts:1041-1057`) ; conséquence : courbe passée biaisée, non reproductible exactement.
- **Prochaine action** : calculer la courbe à partir de `createdAt`/`reservedAt` en signalant les réservations modifiées (effort M, P1) ; enregistrer un instantané avant de promettre une série (voir 03-HISTORIQUE).

### 04 · Part des réservations dernière minute — **B** (A partiel)

- **Décision & espace** : éviter les campagnes trop précoces ; Pilotage / Marketing.
- **Méthode & preuve** : distribution des délais `reservedAt − createdAt` par service et taille ; proxy existant : médiane des couverts arrivés tardivement (`fill-forecast`).
- **Source** : `Reservation.createdAt`, `reservedAt`, `partySize`, états ; `fill-forecast.ts:forecastEmptyPlaces`.
- **Définition** : proportion des réservations (ou couverts) créées moins de X minutes/heures avant le début du service ; population `isTest=false`, états comptés ; fenêtre N semaines ; X à définir par le restaurant (pas de seuil universel).
- **Historique & biais** : même biais d'états courants ; le seuil « dernière minute » n'est pas une constante métier validée ; conséquence : seuil arbitraire = conclusion fragile.
- **Prochaine action** : histogramme de délais sans seuil imposé, par service et taille (effort S, P2) ; laisser le restaurateur choisir le seuil.

### 05 · Saisons, vacances, événements — **F** (C/E secondaires)

- **Décision & espace** : adapter prévisions et actions aux périodes ; Pilotage.
- **Méthode & preuve** : croiser l'historique avec un calendrier contextualisé (jours fériés, vacances scolaires, événements locaux) ; rien dans le dépôt. `Event` est un module de billetterie (`events/event.service.ts`), pas un calendrier de contexte.
- **Source** : `Reservation` ; `Restaurant.closures` (dates locales) ; pas de source de jours fériés/vacances.
- **Définition** : à définir avec le restaurant (zone géographique, calendrier) ; pas de calcul actuel.
- **Historique & biais** : profondeur inconnue ; calendrier externe absent ; horaires non versionnés ; conséquence : toute saisonnalité calculée aujourd'hui serait une supposition.
- **Prochaine action** : ne rien afficher sans source calendaire validée ; définir la source et exiger ≥12 mois (effort L, P3).

### 06 · Délai de réservation par service et groupe — **B**

- **Décision & espace** : régler les fenêtres de campagne et les propositions ; Pilotage / Marketing.
- **Méthode & preuve** : quantiles du délai `reservedAt − createdAt` par service et taille ; aucune distribution existante.
- **Source** : `Reservation.createdAt/reservedAt/partySize/state/isTest`.
- **Définition** : délai en minutes/heures ; unité : réservation ; exclusions : `isTest=true`, états non comptés ; fenêtre : 8–12 semaines ; pas de seuil universel.
- **Historique & biais** : états courants, horaires actuels, modifications sans ancienne valeur ; conséquence : biais de survie (les annulées sortent).
- **Prochaine action** : distribution par service/taille avec effectifs affichés (effort S, P1) ; masquer si <20 réservations sur la cellule.

### 07 · Canaux les plus intéressants — **B** (A partiel)

- **Décision & espace** : orienter les investissements commerciaux ; Pilotage.
- **Méthode & preuve** : croiser canal/source × couverts honorés, annulations, no-show, dépenses ; existant : `by_channel` (couverts des réservations créées, `summarizeReservationChannels`), stats Connect/widget (source, CA retenu).
- **Source** : `Reservation.channel/source/qrSupport/state`, `ReservationCheckMatch`+`PosCheck`, `dashboard.routes.ts:132`, `connect/web-booking-metrics.ts`.
- **Définition** : canal regroupé (`phone/website/google/ai/team`), population `isTest=false` ; issue = état final ; dépense = ticket POS rapproché ou `confirmedRevenue` ; fenêtre à définir.
- **Historique & biais** : `POST /reservations` (page /book) n'écrit `channel: 'WEB'` que si le consentement WhatsApp est fourni, sinon le défaut Prisma `PHONE` s'applique (`reservation.routes.ts:326`) ; les réservations issues d'une promotion de liste d'attente n'ont pas d'audit `reservation_created` ; conséquence : canaux et créations partiellement biaisés.
- **Prochaine action** : tableau canal × issues × dépense POS (effort M, P2) ; corriger le canal par défaut séparément (hors audit).

### 08 · Horaires demandés, y compris indisponibles — **D** (B partiel)

- **Décision & espace** : détecter la demande perdue et ajuster l'offre ; Pilotage / disponibilité.
- **Méthode & preuve** : les heures réservées viennent de `Reservation.reservedAt` ; la liste d'attente conserve `slotStart` et un statut (`WaitingListEntry`, schéma:2705). Les recherches indisponibles ne sont pas conservées : `GET /public/r/:slug/availability` répond sans écrire (`connect.routes.ts:652`) ; `POST /public/analytics/events` ne fait qu'incrémenter des compteurs Prometheus sans date/heure (`connect-analytics.worker.ts`), et `availability_requested` n'est appelé nulle part côté Connect (`apps/connect/src/lib/tracking.ts` le définit seulement).
- **Source** : `waiting-list.service.ts` ; `calls/call-stats.ts` (intent/outcome) ; pas de journal des recherches.
- **Définition** : demande = triplet (date, heure souhaitée, couverts) + résultat (disponible/indisponible, alternative) ; population à définir ; aucune trace actuelle.
- **Historique & biais** : liste d'attente = sous-ensemble (activée, formulaire rempli) ; appels = pas d'heure demandée structurée ; conséquence : aujourd'hui, un refus à 20 h 30 est invisible sauf s'il passe par la liste d'attente.
- **Prochaine action** : instrumentation minimale (voir 03-HISTORIQUE, lacune n°2) ; d'ici là, ne parler que des heures réservées, pas de la demande.

### 09 · Horaires alternatifs acceptés — **D**

- **Décision & espace** : améliorer les propositions de l'assistant vocal et du widget ; Téléphonie / Connect.
- **Méthode & preuve** : aucune trace des alternatives proposées/refusées ; la voix garde `lastAvailabilityResult` en mémoire de session (`voice/stream/manager.ts:724`), le widget renvoie la grille complète sans journaliser la sélection.
- **Source** : `voice/stream/manager.ts`, `connect.routes.ts`, `WaitingListEntry.slotStart` (le même créneau, pas une alternative).
- **Définition** : suite (créneau demandé → alternatives proposées → alternative acceptée/refusée) ; unité : demande ; fenêtre : à définir.
- **Historique & biais** : aucune conservation ; conséquence : impossible de savoir si les alternatives sont utiles ou trop larges.
- **Prochaine action** : rattacher offre et issue à l'événement de demande (effort M, P2) ; ne pas déduire « accepté » d'une réservation ultérieure sur un autre créneau.

### 10 · Moments de contact des clients — **A** (B pour messages)

- **Décision & espace** : adapter la couverture et les moments d'intervention ; Pilotage.
- **Méthode & preuve** : carte de chaleur 7 jours × 24 h des appels (`call-insights.ts:876`, `buildHeatmap`), % hors horaires (`computeCallPerformance`, `computeCallStats`) ; testé (`call-insights`, `call-stats`). Messages et réservations horodatés (`Message.createdAt`, `Reservation.createdAt`).
- **Source** : `Call.createdAt` (fuseau restaurant via `resolveCallsPeriod`), `Message.createdAt`, `Reservation.createdAt`.
- **Définition** : nombre d'appels/messages/réservations par jour de semaine et heure locale ; population : tous appels (`Call` n'a pas de `isTest`), messages toutes périodes, réservations `isTest=false` ; fenêtre = période choisie.
- **Historique & biais** : l'heure est celle de réception (pas de demande) ; appels de test indiscernables (pas de marqueur) ; conséquence : un pic de tests peut déformer la carte.
- **Prochaine action** : vue unique appels + messages + réservations par heure (effort M, P2) ; conserver le fuseau du restaurant.

### 11 · Durée réelle de présence — **A** (couverture faible)

- **Décision & espace** : prévoir les tables libres et les rotations ; Salle / Copilot.
- **Méthode & preuve** : `ServiceTurnPredictionService.predictForReservations` lit les audits `reservation_seated` puis `reservation_honored` (90 j, 30–360 min), calcule médiane et q25–q75 ; utilisé par les règles Copilot (`table-soon-free`). Tests passés.
- **Source** : `floor-plan/service-turn-prediction.service.ts` ; `ReservationAuditLog` ; saisie des états par l'équipe (`floor-plan.service.ts:625`).
- **Définition** : durée = `honored.createdAt − seated.createdAt` ; population : réservations avec les deux événements, `restaurantId` scopé ; fenêtre 90 j ; bornes 30–360 min ; unité : minutes.
- **Historique & biais** : le journal indique (2026-12-10) **aucun `reservation_seated` ni `reservation_honored` en prod sur 90 jours** ; l'équipe doit utiliser le plan de salle ; un client sans honoré n'entre pas dans l'échantillon ; conséquence : prévision = durée configurée tant que rien n'est saisi.
- **Prochaine action** : faire saisir installations et départs (produit/onboarding) avant toute promesse (effort M, P2) ; afficher la source et la confiance déjà prévues.

### 12 · Durée selon composition du groupe — **A** (partiel)

- **Décision & espace** : affiner les rotations ; Salle / Copilot.
- **Méthode & preuve** : `partyBucket` (1-2, 3-4, 5-6, 7+) et échantillons par table puis restaurant (`TABLE_SAMPLE_MINIMUM=6`, `RESTAURANT_SAMPLE_MINIMUM=12`).
- **Source** : `service-turn-prediction.service.ts`.
- **Définition** : médiane/q25/q75 par classe de taille ; population : audits seated→honored ; fenêtre 90 j.
- **Historique & biais** : pas de découpage par jour ou service ; mêmes limites de couverture que 11 ; conséquence : une durée unique « soir » mélange midi et soir.
- **Prochaine action** : ajouter jour/service si volume suffisant (effort S, P3) ; garder le repli configuré.

### 13 · Temps de remise en état d'une table — **D**

- **Décision & espace** : éviter les placements trop rapprochés ; Salle.
- **Méthode & preuve** : aucun événement « table prête » ni durée de nettoyage ; `Table` n'a pas de statut de propreté (`schema.prisma:413`).
- **Source** : aucun producteur ; `ReservationAuditLog` permet seulement un proxy `honored` → prochaine `seated` sur la même table.
- **Définition** : durée entre départ constaté et table prête ; unité : minutes ; population : rotations ; aucune donnée actuelle.
- **Historique & biais** : non conservé ; le proxy inclut l'attente du prochain client ; conséquence : ne pas prétendre mesurer la remise en état.
- **Prochaine action** : ne rien collecter sans consommateur ; si un écran veut des rotations, utiliser d'abord 11 (effort S, P3).

### 14 · Tables et combinaisons qui fonctionnent le mieux — **C** (E critère)

- **Décision & espace** : suggérer de meilleurs placements ; Salle.
- **Méthode & preuve** : historique partiel : `Reservation.tableId` courant, audits `reservation_table_reallocated` (ancien/nouveau) et `reservation_table_released` (`table-allocation.service.ts:155-170, 260-300`). `TableCombination` existe (schéma:462) mais la disponibilité et l'allocation ne l'utilisent pas (commentaire explicite `availability-capacity-aware.service.ts:150`, absent de `table-allocation.service.ts`). Aucun critère de « fonctionne le mieux ».
- **Source** : `table-allocation.service.ts`, `unassigned-seating.ts`, `service-copilot-simulation.service.ts`.
- **Définition** : « mieux » exige un critère (confort, déplacements, retours, durée) qui n'existe pas ; population : réservations passées avec table.
- **Historique & biais** : table d'origine non tracée dans l'audit de création (l'audit `reservation_created` ne porte pas `tableId`) ; les changements de table sont tracés ; conséquence : historique incomplet, combinaisons non testables.
- **Prochaine action** : demander à la direction le critère (E) puis mesurer déplacements/retours (effort M, P3) ; aucune suggestion automatique avant.

### 15 · Capacité réellement absorbée sans dégrader — **E** (C partiel)

- **Décision & espace** : anticiper la surcharge opérationnelle ; Salle / Pilotage.
- **Méthode & preuve** : signaux de charge existants : `ServiceCopilotPulseService` (retards, à installer, dans 30 min, tables occupées), retards annoncés, durée prévue. Pas de temps d'attente ni de retour d'équipe structuré ; aucun seuil déclaré.
- **Source** : `service-copilot-pulse.service.ts`, `reported-delay.ts`, `service-context/service-arrivals.ts`.
- **Définition** : limite à définir par le restaurant (par service, par zone) ; population : services ; unité : couverts simultanés ou en attente ; aucune autorité enregistrée aujourd'hui.
- **Historique & biais** : traces de charge sans issue « confort » ; conséquence : toute recommandation de capacité serait une invention.
- **Prochaine action** : proposer à la direction une limite par service avec validation (effort M, P2) ; en attendant, se taire dès qu'il manque un déclaré.

### 16 · Tables préservées pour les clients spontanés — **E** (D)

- **Décision & espace** : protéger de la capacité pour les walk-ins ; Salle / disponibilité.
- **Méthode & preuve** : placements observés (`Reservation.tableId`) mais aucun journal des refus ni des réservations spontanées refusées ; aucun champ de règle.
- **Source** : `floor-plan.service.ts` (`createWalkIn`), aucun champ « table préservée ».
- **Définition** : règle de direction (tables/zones, plages, quota) ; correction/retrait par la direction ; support inexistant.
- **Historique & biais** : refus non tracés ; conséquence : les placements seuls ne prouvent pas une intention.
- **Prochaine action** : déclarer la règle dans le plan de salle (effort M, P3) ; ne jamais déduire une politique du seul historique.

### 17 · Seuil de validation humaine — **E** (support partiel)

- **Décision & espace** : gérer les groupes ; Réservations.
- **Méthode & preuve** : `requireManualValidation` (booléen global, toutes tailles) et `maxPartySize` existent (`policies.service.ts`, `RestaurantExposureSettings`) ; pas de seuil par taille de groupe.
- **Source** : `policies.service.ts:buildPolicySnapshot`, `reservation-confirmation-conditions.ts` (lit l'audit de création).
- **Définition** : règle « au-delà de N personnes, validation humaine » ; autorité : direction ; correction via réglages ; support absent pour un seuil chiffré.
- **Historique & biais** : la politique à la création est lue dans l'audit (`requiresManualValidation`), pas la config actuelle — bon réflexe ; pas de seuil.
- **Prochaine action** : ajouter un seuil numérique si un restaurant le demande (effort S, P3) ; sinon réponse actuelle « validation globale » uniquement.

### 18 · Zones à contraintes particulières — **E** (support partiel)

- **Décision & espace** : poussettes, accessibilité, bruit, intimité ; Plan de salle / voix.
- **Méthode & preuve** : `Section` = `name` et position seulement (schéma:397) ; `FloorPlanZone` = géométrie (schéma:442) ; `Restaurant.noiseLevel/ambiance/dietary/practicalInfo` sont au niveau restaurant.
- **Source** : schéma Prisma ; `restaurants/practical-info.ts`.
- **Définition** : attribut de zone (liste fermée) ; autorité : direction ; correction dans le plan ; aucun support par zone.
- **Historique & biais** : aucune trace ; conséquence : la voix ou le widget ne peuvent pas filtrer sur une contrainte de zone.
- **Prochaine action** : ajouter des attributs fermés de section (effort S, P3) ; ne rien déduire des placements.

### 19 · Capacité cuisine par créneau — **E** (support absent)

- **Décision & espace** : réguler les arrivées ; Réservations.
- **Méthode & preuve** : `capacitySpecials.totalCapacity` est accepté (`restaurant.routes.ts:193`) mais n'entre ni dans la disponibilité ni dans l'allocation (lu seulement par `connect-score.service.ts:127`) ; aucune capacité cuisine.
- **Source** : `floor-plan/availability-capacity-aware.service.ts` (tables uniquement).
- **Définition** : limite par créneau/service déclarée par le chef ; autorité : direction/cuisine ; support absent.
- **Historique & biais** : aucun ; conséquence : la dispo peut accepter 40 couverts à 20 h si les tables existent.
- **Prochaine action** : recueillir une limite par service et l'intégrer au moteur seulement après validation (effort M, P3).

### 20 · Exceptions acceptées par la direction — **E** (C partiel)

- **Décision & espace** : ajuster les règles avec preuves ; Salle / règles.
- **Méthode & preuve** : l'overbook manuel est tracé (`allowOverbook` → audit `reservation_created.metadata.overbooked=true`, `reservation.routes.ts:250`, `agentic-reservations/core/reservation.service.ts:670`) ; les modifications manuelles sont auditées (`changedFields` noms seuls) ; aucune boucle de confirmation d'exception répétée.
- **Source** : `reservation_created`, `reservation_fields_changed`, `reservation.routes.ts`.
- **Définition** : exception = dérogation répétée (overbook, groupe hors seuil, table forcée) + confirmation explicite ; autorité : direction ; retrait possible ; support absent.
- **Historique & biais** : une répétition n'est jamais une autorisation ; les motifs ne sont pas tracés (sauf `reason` libre) ; conséquence : proposer une règle sur une habitude serait une inférence abusive.
- **Prochaine action** : compteur d'overbooks/exceptions par règle, puis validation explicite (effort M, P2).

### 21 · Véritables habitués — **A**

- **Décision & espace** : reconnaissance dans le briefing et la fiche service ; Fiche service / CRM / voix.
- **Méthode & preuve** : `computeCustomerLifecycle` (`regular` = ≥3 visites sur 90 j ; `LIFECYCLE_THRESHOLDS`), badge « Habitué » (`buildServiceCard`), filtre CRM `lifecycle`, nombre de visites en profil voix (`summarizeVisitHistory`). Tests `customer-lifecycle`, `customer-service-card`, `customer-voice-profile` passés.
- **Source** : `customers/customer-lifecycle.ts`, `customer-service-card.ts`, `customer-voice-profile.ts` ; `Reservation.state`.
- **Définition** : visite = réservation passée `HONORED`/`SEATED` ou `CONFIRMED` passée non annulée/non no-show ; `isTest` non filtré dans `summarizeLifecycleReservations` (à noter) ; fenêtre 90 j pour `regular`.
- **Historique & biais** : un client sans marquage d'absence est compté comme venu (hypothèse assumée dans le code) ; tests de réservation potentiellement comptés dans les visites ; conséquence : « habitué » peut surestimer la réalité.
- **Prochaine action** : filtrer `isTest` dans le calcul de visites (effort S, P1) ; exposer le motif (« 4 visites en 90 jours »).

### 22 · Tables et zones appréciées — **A** (déclaration uniquement)

- **Décision & espace** : personnaliser l'accueil et le placement ; Voix / fiche service.
- **Méthode & preuve** : clés `preferred_section`, `preferred_table` (`CUSTOMER_PREFERENCE_KEYS`), source `VOICE_SUGGESTION` non confirmée exclue (`selectVoicePreferences` → `confirmedAt` requis), saisie/écrasement/suppression par l'équipe (`customer-crm.routes.ts:722,766`), injection dans le prompt voix (`buildVipPromptExtra`). Tests `customer-voice-profile`, `customer-voice-suggestions` passés.
- **Source** : `customer-crm.service.ts:102`, `customer-voice-profile.ts`, `customer-voice-suggestions.ts` (TTL 90 j, preuve textuelle vérifiée).
- **Définition** : préférence déclarée par le client ou l'équipe, confirmée ; autorité : équipe (correction/retrait via route) ; portée : un restaurant.
- **Historique & biais** : aucune inférence depuis les placements ; la fiche service n'affiche pas ces deux clés (seulement régime/accessibilité) ; conséquence : utile à la voix, pas à la salle.
- **Prochaine action** : afficher zone/table appréciée sur la fiche service (effort S, P2) ; jamais de déduction sans confirmation.

### 23 · Occasions célébrées — **A** (partiel)

- **Décision & espace** : préparer une attention ; Fiche service.
- **Méthode & preuve** : `specialOccasion` client, `birthMonth/Day` (±3 jours), `occasion_type` préférence, détection par regex dans `specialRequests` (`customer-service-card.ts:buildServiceCard`), suggestion vocale `occasion_type`. Testé (`customer-service-card`).
- **Source** : `Customer.specialOccasion`, `Reservation.specialRequests`, `customer-voice-suggestions.ts`.
- **Définition** : occasion = champ libre client/équipe ou motif détecté dans une demande libre ; population : réservations du service ; pas de champ structuré sur la réservation.
- **Historique & biais** : regex française imparfaite, faux positifs/négatifs ; anniversaire saisi à la main ; conséquence : badge à présenter comme indicatif.
- **Prochaine action** : ajouter une liste fermée d'occasions (sans texte libre analytique) (effort M, P2).

### 24 · Taille et horaires habituels — **A** (partiel)

- **Décision & espace** : faciliter la réservation et personnaliser ; Voix / CRM.
- **Méthode & preuve** : taille : `partySizeTypical` (moyenne 70/30 à la création, `customer.service.ts:224`) et médiane des visites passées (`summarizeVisitHistory`) ; horaires : aucune heure habituelle calculée, seulement `service_preference` déclaré (`CUSTOMER_PREFERENCE_KEYS`) ; préférences `group_pattern` déclarées.
- **Source** : `customer.service.ts:100,224`, `customer-voice-profile.ts`.
- **Définition** : taille = médiane/moyenne des tailles passées ; horaires = texte déclaré ou distribution à calculer ; population : visites passées ; fenêtre : historique client limité à 500 réservations pour la voix.
- **Historique & biais** : la moyenne pondérée inclut les réservations annulées passées ? Non : `partySizeTypical` est mis à jour à la création (`create`), donc avant issue ; conséquence : légèrement biaisé par les annulations.
- **Prochaine action** : histogramme des heures de visite par client (effort M, P2) ; garder la préférence déclarée comme source d'affichage.

### 25 · Habitués ayant changé d'habitudes — **A**

- **Décision & espace** : identifier les clients à reconquérir ; CRM / réactivation.
- **Méthode & preuve** : `computeCustomerLifecycle` `at_risk` : ≥3 visites, intervalle médian, écart > `max(45 j, 2 × intervalle)` ; `dormant` > 180 j ; listes CRM (`lifecycle`) et réactivation VIP séparée (90–180 j, `vipReactivationWindow`). Testé (`customer-lifecycle`).
- **Source** : `customer-lifecycle.ts:22-50, computeCustomerLifecycle`.
- **Définition** : écart depuis dernière visite comparé au rythme habituel ; unité : jours ; population : clients avec visite ; seuils dans `LIFECYCLE_THRESHOLDS`.
- **Historique & biais** : dépend des visites (hypothèse CONFIRMED passé = venu) et du nombre de visites ; un client avec 2 visites n'a pas de rythme fiable ; conséquence : ne pas qualifier « à risque » sous 3 visites.
- **Prochaine action** : afficher la raison déjà calculée dans la liste de relance (effort S, P2).

### 26 · Services avec le plus d'annulations — **B**

- **Décision & espace** : ajuster les prévisions et les rappels ; Pilotage.
- **Méthode & preuve** : aucun calcul par service ; traces : `ReservationAuditLog` (`reservation_cancelled`, `fromState/toState`, `createdAt`) et `Reservation.reservedAt/state` ; rapport du soir compte les annulations par date de création (`evening-report.worker.ts`).
- **Source** : `reservation-lifecycle.service.ts:333-360`, `ReservationAuditLog`.
- **Définition** : annulations ÷ réservations attendues par service (date prévue) ; population `isTest=false` ; exclusions : non annulées, tests ; fenêtre 8–12 semaines ; à décider : dénominateur = créées ou prévues.
- **Historique & biais** : états courants, service résolu avec horaires actuels ; annulation d'une réservation déplacée imputée au créneau final ; conséquence : taux approximatif à afficher avec effectifs.
- **Prochaine action** : requête service × annulations avec dénominateur explicite (effort S, P2).

### 27 · Délai des annulations avant le service — **B**

- **Décision & espace** : anticiper les possibilités de remplacement ; Pilotage / Salle.
- **Méthode & preuve** : `reservation_cancelled.createdAt` − `startsAt` (ou `reservedAt`) ; aucun calcul existant.
- **Source** : `ReservationAuditLog`, `Reservation`. L'audit de modification ne stocke pas l'ancienne heure sauf `modifyReservation` (MCP/lien personnel).
- **Définition** : délai en minutes/heures avant début de service ; unité : réservation annulée ; population `isTest=false` ; fenêtre à définir.
- **Historique & biais** : si la réservation a été déplacée, l'heure courante n'est pas l'heure au moment de l'annulation (ancienne valeur non auditée hors MCP) ; conséquence : biais sur les réservations modifiées.
- **Prochaine action** : histogramme des délais (effort S, P1) avec drapeau « horaire modifié » quand `changedFields` contient date/heure.

### 28 · Types de réservations à absences — **B**

- **Décision & espace** : adapter rappels et politique no-show ; Marketing / Pilotage.
- **Méthode & preuve** : existant : taux global et comparaison SMS/sans SMS (`computeNoShowStats`, seuils ≥5 par groupe) ; pas de croisement canal/délai/taille/confirmation. Testé (`indicator-reliability`).
- **Source** : `dashboard.routes.ts:367`, `Reservation.state/confirmationStatus/channel/createdAt/reservedAt`.
- **Définition** : no-show = `state=NO_SHOW` sur `reservedAt < now`, dénominateur `CONFIRMED+SEATED+HONORED+NO_SHOW`, 90 jours ; croisements à construire.
- **Historique & biais** : dépend du marquage manuel ; sans marquage, le taux est sous-estimé ; les `isTest` sont exclus depuis le lot 0 ; conséquence : ne pas conclure sur de petits groupes.
- **Prochaine action** : table croisée avec effectifs et intervalles (effort M, P2) ; garder « observationnel ».

### 29 · Disponibilités libérées remplacées — **C**

- **Décision & espace** : prioriser les actions de récupération ; Salle / Marketing.
- **Méthode & preuve** : traces : `WaitingListEntry` (`slotStart`, `status`, `createdAt`, `promotedAt`, `promotedReservationId`) et annulations auditées ; pas d'offre/notification conservée, pas de lien annulation → remplaçant ; statut de promotion issu d'une action manuelle ou d'un worker (`scheduleWaitingListPromotionNotification`).
- **Source** : `waiting-list.service.ts:230-310`, `WaitingListEntry` (schéma:2705).
- **Définition** : temps entre annulation et nouvelle réservation sur le même créneau/service ; taux de créneaux libérés repris sous H heures ; population : annulations `isTest=false` ; fenêtre à définir.
- **Historique & biais** : sans offre tracée, impossible de distinguer « pas de demande » de « personne prévenu » ; une réservation ultérieure sur le service n'est pas forcément le remplaçant du même créneau ; conséquence : l'analyse reste une approximation.
- **Prochaine action** : tracer l'offre et son issue (lacune n°5 de 03-HISTORIQUE) (effort M, P2).

### 30 · Retards qui perturbent le service — **B** (A partiel)

- **Décision & espace** : anticiper les conflits de salle ; Salle / Copilot.
- **Méthode & preuve** : retard annoncé (`reservation_delay_reported.metadata.delayMinutes`, `reported-delay.ts`), détection >15 min (`service-copilot.service.ts`), simulation d'impact (`service-copilot-delay-impact.service.ts`), plans de récupération auditée (`service-copilot-delay-recovery.service.ts`). Retard réel reconstituable via `reservation_seated.createdAt − startsAt`. Aucun apprentissage des conséquences.
- **Source** : `reported-delay.ts`, `service-copilot.service.ts`, `ReservationAuditLog`.
- **Définition** : retard = écart entre arrivée/installation constatée et heure prévue ; conséquence = conflit sur table suivante (déplacement, attente, plan de récupération) ; unité : minutes ; population : réservations avec événement.
- **Historique & biais** : l'arrivée réelle n'est connue que si l'équipe pose `SEATED` ; sinon seul le retard annoncé existe ; conséquence : ne pas confondre « retard annoncé » et « retard constaté ».
- **Prochaine action** : mesurer écart constaté + suites (tables déplacées, plans appliqués) (effort M, P2).

### 31 · Segments répondant aux campagnes — **A** (attribution ≠ causal)

- **Décision & espace** : améliorer le ciblage ; Marketing.
- **Méthode & preuve** : `getMarketingCampaignReport` (audience capturée/éligible, conversions `RESERVATION_CREATED`/`RESERVATION_HONORED`, CA estimé/confirmé), `MarketingConversion`, snapshot `CampaignAudienceMember` ; testé (`marketing-report`, `marketing-attribution`).
- **Source** : `marketing/marketing-report.service.ts`, `marketing-attribution.service.ts`, schéma:2247,2328.
- **Définition** : répondant = client du snapshot ayant une conversion attribuée (lien signé/session) ; population : membres éligibles ; exclusions : désinscrits, suppressions ; fenêtre : campagne et `windowEndsAt`.
- **Historique & biais** : attribution par lien/clic/session, pas de groupe témoin hors remplissage (`HOLDOUT_RATE`) ; volume faible (cf. mémoire : essais créés à la main) ; conséquence : dire « attribué », jamais « causé ».
- **Prochaine action** : conserver l'attribution et ajouter le témoin de remplissage dans la lecture (effort S, P1).

### 32 · Moments d'envoi efficaces — **B**

- **Décision & espace** : recommander un horaire d'envoi ; Marketing.
- **Méthode & preuve** : `CampaignMessage.sentAt`, `acceptedAt`, `MarketingConversion.attributedAt`, `MarketingCampaign.scheduledAt` ; aucune comparaison calculée.
- **Source** : schéma:2266,2328 ; `marketing-campaign.service.ts`.
- **Définition** : conversions par heure d'envoi réel, à contenu/audience comparables ; population : campagnes envoyées ; fenêtre à définir ; effectifs obligatoires.
- **Historique & biais** : aucun plan expérimental, confondants (service ciblé, audience, urgence) ; volume faible ; conséquence : recommandation d'horaire = observation fragile.
- **Prochaine action** : analyse séquentielle avec effectifs, pas de test A/B aléatoire (effort S, P3).

### 33 · Types d'offres générant des visites — **C** (A par campagne)

- **Décision & espace** : orienter les offres ; Marketing.
- **Méthode & preuve** : conversions honorées par campagne disponibles (`RESERVATION_HONORED`, `marketing-attribution.service.ts:265-297`) ; le type d'offre n'existe pas : `objective` et `bodyTemplate` sont du texte libre (`marketing-campaign.service.ts:454-497`) ; expériences et fidélité sont des modules séparés.
- **Source** : `MarketingCampaign`, `MarketingConversion`, `Experience*`, `Loyalty*`.
- **Définition** : type d'offre = catégorie fermée à créer (ex. relance, remplissage, événement, anniversaire) ; population : campagnes ; issue : visite honorée attribuée.
- **Historique & biais** : sans catégorie, regroupement interprétatif ; attribution non causale ; conséquence : ne pas comparer des offres hétérogènes.
- **Prochaine action** : ajouter une catégorie d'offre fermée sur la campagne (effort S, P2).

### 34 · Services remplis sans intervention — **B** (A partiel)

- **Décision & espace** : éviter les actions commerciales inutiles ; Marketing / Pilotage.
- **Méthode & preuve** : `loadForecastHistory` filtre sur l'état courant et n'exclut pas les campagnes ; les campagnes de remplissage portent `targetServiceStart/End` (`MarketingCampaign`) et des messages (`CampaignMessage`), ce qui permet de reconstruire une base « sans campagne ».
- **Source** : `fill-forecast.ts:loadForecastHistory`, `marketing-campaign.service.ts`.
- **Définition** : courbe de réservation d'un service sans campagne ciblant ce service ; population : services passés comparables ; fenêtre 12 semaines ; exclusions : services ciblés par campagne, fermetures.
- **Historique & biais** : campagnes ordinaires sans service cible non excluables ; médiane sans saison ; conséquence : base de comparaison approximative.
- **Prochaine action** : marquer les services « sans campagne » dans la prévision (effort M, P1) ; sortie « historique insuffisant » si <4 services.

### 35 · Fréquentation et rentabilité par service — **C** (F coûts)

- **Décision & espace** : identifier les vraies opportunités économiques ; Pilotage.
- **Méthode & preuve** : fréquentation par service reconstructible (audit `reservation_seated`/`honored`) ; CA : `confirmedRevenue ?? estimatedRevenue` (`computeDashboardStats`, `computeRoi`) ; encaissement réel partiel via tickets POS importés et rapprochés (`pos/pos.routes.ts`, `PosCheck`, `ReservationCheckMatch`) ; aucun coût matière/salaire/énergie.
- **Source** : `dashboard.routes.ts:132`, `analytics/roi.service.ts`, `pos/*`.
- **Définition** : fréquentation = couverts accueillis ; CA retenu = confirmé ou estimé ; rentabilité = CA − coûts, impossible sans coûts ; aucune source de coûts dans le dépôt.
- **Historique & biais** : « CA estimé » mélange confirmé et estimé ; ne jamais le présenter comme encaissé ; POS partiel (pas de sync temps réel démontrée).
- **Prochaine action** : afficher fréquentation + CA retenu séparément, demander les coûts au fondateur si « rentabilité » est promis (effort M, P3).

### 36 · Concentration excessive des arrivées — **A**

- **Décision & espace** : avertir avant un pic de charge ; Pilotage.
- **Méthode & preuve** : `computeServiceArrivals` (fenêtres 30 min murales, `[début, fin[`, pic + ex æquo, `pendingArrivals` séparés, horizon 2 h) ; testé (`service-arrivals`, `service-context.report`).
- **Source** : `service-context/service-arrivals.ts`, `service-context.service.ts` ; `GET /dashboard/service-context`.
- **Définition** : couverts `CONFIRMED+SEATED+HONORED` par fenêtre de 30 min ; `PENDING` à part ; population `isTest=false` ; date d'exploitation.
- **Historique & biais** : l'heure est l'arrivée **prévue** (`startsAt`), pas constatée ; les installations manuelles ne changent pas la fenêtre ; au 15:33 CET, l'agent Pilotage V2 ajoutait des écrans `apps/dashboard/src/app/dashboard/_pilotage/` (`ServiceTimeline.tsx`, `ServiceSummary.tsx`, `ServiceOverview.tsx`) qui consomment `services[].arrivals` (état de travail non commité, non vérifié par cet audit) ; conséquence : le pic annoncé n'est pas un pic observé.
- **Prochaine action** : vérifier ces écrans en WIP et conserver le libellé « arrivées prévues » (effort S, P1).

### 37 · Charge absorbable par l'équipe — **E** (support absent, C partiel)

- **Décision & espace** : adapter les recommandations de capacité ; Salle.
- **Méthode & preuve** : `ServiceCopilotPulseService` donne une charge (retards, à installer, dans 30 min, tables occupées) ; aucun effectif, zone ouverte ou difficulté déclarée dans le modèle.
- **Source** : `service-copilot-pulse.service.ts` ; schéma Prisma (aucun modèle d'équipe/planning).
- **Définition** : limite par service déclarée (couverts/employé, zones ouvertes) ; autorité : direction ; support absent.
- **Historique & biais** : signaux de charge sans capacité déclarée ; conséquence : ne pas recommander une baisse/ouverture de zone sans déclaration.
- **Prochaine action** : recueillir un effectif minimal par service (effort M, P2) ; sinon rester silencieux sur la capacité.

### 38 · Zones à ouvrir ou fermer — **C** (E)

- **Décision & espace** : suggérer une organisation adaptée ; Salle.
- **Méthode & preuve** : `FloorPlan`, `Section`, `Table.isActive` sont une photo courante ; aucun historique des changements ; services passés reconstituables (`service-resolution`) ; décisions de fermeture non tracées.
- **Source** : schéma:358-460 ; `floor-plan.service.ts`.
- **Définition** : ouverture/fermeture de zone = règle de direction + historique ; population : services ; unité : zone/service ; fenêtre à définir.
- **Historique & biais** : configuration non versionnée ; conséquence : impossible de savoir si une zone était fermée lors d'un service passé.
- **Prochaine action** : journaliser les changements de config de zone (effort S, P3) puis règle direction.

### 39 · Situations provoquant des interruptions — **A** (D messages)

- **Décision & espace** : améliorer FAQ et automatisations ; Voix / Pilotage.
- **Méthode & preuve** : `Call.intent` (RESERVATION, HOURS, MENU, CANCEL, OTHER) et `Call.outcome` (RESERVED, INFO, MESSAGE, NO_ACTION, HANDOFF, ERROR) ; répartitions `buildBreakdowns` et `computeCallStats` ; testé (`call-insights`, `call-stats`). `Message.content` est du texte libre sans catégorie (`Message.status` PENDING/DONE, schéma:2392).
- **Source** : `calls/call-insights.ts`, `call-stats.ts`, `calls/call.routes.ts`.
- **Définition** : interruption = appel/message par motif ; unité : appel ou message ; population : tous appels (`Call` sans `isTest`) ; fenêtre : période choisie.
- **Historique & biais** : un `outcome=MESSAGE` sans ligne `Message` ne prouve pas un message (constat démo 225/447) ; `Call.intent` est une classification du modèle ; conséquence : ne pas compter un message sur le seul outcome.
- **Prochaine action** : ajouter une catégorie fermée optionnelle sur `Message` (sans texte) et une vue « interruptions » (effort M, P2).

### 40 · Qui doit intervenir — **E** (support partiel)

- **Décision & espace** : acheminer les décisions vers la bonne personne ; Centre de décisions.
- **Méthode et preuve** : `role-policy.ts` définit OWNER/MANAGER/STAFF/READ_ONLY et `DIRECTION_ONLY_RULES` ; `RestaurantAccountMembership` porte les rôles ; aucun routage par situation ni personne (un seul `managerPhone`).
- **Source** : `restaurants/role-policy.ts`, schéma `Restaurant.managerPhone`.
- **Définition** : table situation → rôle/personne ; autorité : direction ; correction dans les réglages ; support absent.
- **Historique & biais** : les rôles protègent l'accès, pas l'affectation ; conséquence : le centre de décisions ne sait pas à qui assigner.
- **Prochaine action** : cartographier 3–5 situations vers des rôles avec la direction (effort M, P3).

### 41 · Moments de consultation du responsable — **D**

- **Décision & espace** : préparer les analyses au bon moment ; Pilotage / notifications.
- **Méthode & preuve** : aucune télémétrie de consultation du dashboard (recherche : `OnboardingEvent` ne couvre que l'onboarding ; pas d'événement de vue de page).
- **Source** : absence vérifiée.
- **Définition** : horodatage des ouvertures d'écrans de pilotage par utilisateur ; population : rôles direction ; fenêtre à définir.
- **Historique & biais** : rien ; conséquence : le timing du brief matinal reste une hypothèse produit.
- **Prochaine action** : ne pas instrumenter sans consommateur ; si utile, compteur agrégé anonyme avec rétention courte (effort S, P3).

### 42 · Indicateurs préférés du responsable — **D**

- **Décision & espace** : hiérarchiser les informations secondaires ; Pilotage.
- **Méthode & preuve** : aucune préférence ni clic enregistré ; seules les demandes au Companion sont dans `sessionStorage` du navigateur (non persistant, cf. audit antérieur).
- **Source** : absence vérifiée.
- **Définition** : classement déclaré ou observé des indicateurs ; autorité : utilisateur ; aucune donnée.
- **Historique & biais** : rien ; conséquence : ne pas prétendre personnaliser le Pilotage.
- **Prochaine action** : préférer un réglage déclaratif (épingler un KPI) au tracking (effort S, P3).

### 43 · Recommandations jugées utiles — **A**

- **Décision & espace** : améliorer la pertinence des suggestions ; Salle / qualité Copilot.
- **Méthode & preuve** : `ServiceCopilotTelemetryService` (`CopilotOccurrence`, `CopilotTelemetryEvent` : VIEWED, OPENED, APPLIED, REVERTED, CONFLICTED, EXPIRED, IGNORED) et page qualité ; testé (`service-copilot-telemetry`).
- **Source** : `floor-plan/service-copilot-telemetry.service.ts`, schéma:2805.
- **Définition** : issue d'une recommandation = dernier statut de l'occurrence ; population : recommandations Service Copilot ; fenêtre : période de la revue.
- **Historique & biais** : pas de motif de refus (`IGNORED` sans cause), pas de retour sur Companion, pas de recommandations marketing ; conséquence : « ignorée » ≠ « mauvaise ».
- **Prochaine action** : ajouter un motif fermé optionnel lors du refus (effort S, P2).

### 44 · Circonstances d'interruption acceptées — **E** (support absent)

- **Décision & espace** : réduire les sollicitations inutiles ; Notifications.
- **Méthode & preuve** : aucun réglage par restaurant ; seuls des flags globaux d'environnement (`EVENING_REPORTS_ENABLED`, `EVENING_REPORT_COMMERCIAL_ENABLED`) ; pas de plage silencieuse.
- **Source** : `shared/queue/workers/evening-report.worker.ts:396-401`, `env.ts`.
- **Définition** : préférence (canal, heures, fréquence) ; autorité : direction ; correction dans les réglages ; support inexistant.
- **Historique & biais** : aucun ; conséquence : toute notification est décidée par le produit, pas par l'établissement.
- **Prochaine action** : ajouter un réglage canal/heures minimal par restaurant (effort M, P3).

### 45 · Décisions à conserver ou déléguer — **E** (support partiel)

- **Décision & espace** : adapter le niveau d'autonomie ; Gouvernance.
- **Méthode & preuve** : rôles par site (`role-policy.ts`) et memberships ; pas de mandat par type de décision (ex. « campagne ≤ X € », « groupe ≤ 8 »).
- **Source** : `restaurants/role-policy.ts`, `RestaurantAccountMembership`.
- **Définition** : mandat = décision + seuil + titulaire ; autorité : propriétaire ; support inexistant au-delà des rôles.
- **Historique & biais** : conséquence : l'autonomie reste « tout ou rien » par rôle.
- **Prochaine action** : définir 1–2 mandats explicites avec le fondateur avant toute automatisation (effort M, P3).

### 46 · Objectif principal du moment — **E** (support absent)

- **Décision & espace** : orienter les recommandations ; Companion / Pilotage.
- **Méthode & preuve** : aucun champ restaurant ; `MarketingCampaign.objective` est un texte libre par campagne ; Companion n'a pas de mémoire persistante hors `sessionStorage`.
- **Source** : `MarketingCampaign.objective` (schéma:2137), audit Companion (`09-MEMORY-AND-DATA.md`).
- **Définition** : objectif courant (ex. remplir le midi, fidéliser, marge) ; autorité : direction ; révisable ; support absent.
- **Historique & biais** : aucun ; conséquence : les recommandations ne peuvent pas être comparées à un objectif.
- **Prochaine action** : ajouter un objectif du moment (liste fermée + date de revue) (effort M, P2).

### 47 · Équilibre remplissage / rentabilité / confort — **E** (support absent)

- **Décision & espace** : comparer les scénarios selon les bonnes priorités ; Pilotage.
- **Méthode & preuve** : aucun arbitrage déclaré ; seuls des seuils codés (jours creux <3 réservations, durée configurée, etc.) qui ne sont pas des préférences du restaurant.
- **Source** : absence vérifiée (`computeEmptySlots` seuil 3 en dur ; pas de pondération).
- **Définition** : préférence de direction (poids relatifs) ; autorité : direction ; support absent.
- **Historique & biais** : aucun ; conséquence : toute « recommandation » de compromis serait arbitraire.
- **Prochaine action** : poser la question au fondateur/restaurant et stocker l'arbitrage (effort M, P2).

### 48 · Pratiques commerciales incompatibles avec l'identité — **E** (support absent)

- **Décision & espace** : écarter promotions inappropriées ; Marketing.
- **Méthode & preuve** : aucun champ de consigne ; `Restaurant.description/ambiance/dietary` décrivent l'offre, pas des interdits.
- **Source** : absence vérifiée.
- **Définition** : liste d'interdits (ex. pas de rabais, pas de SMS le dimanche) ; autorité : direction ; révisable ; support absent.
- **Historique & biais** : aucun ; conséquence : les campagnes ne sont pas filtrables par ces règles.
- **Prochaine action** : champ de consignes fermées, sans texte libre analytique (effort S, P3).

### 49 · Décisions passées et résultats — **C** (A partiel)

- **Décision & espace** : améliorer les futures recommandations ; Pilotage / qualité.
- **Méthode & preuve** : morceaux : télémétrie Copilot (appliquée/ignorée/révertée), rapports de campagne, historique des plans de retard (`service-copilot-delay-recovery-history.service.ts`), audit réservation ; pas de journal unifié des décisions ni d'appréciation du responsable.
- **Source** : `CopilotOccurrence`, `MarketingCampaignReport`, `service-copilot-delay-recovery-history.service.ts`.
- **Définition** : décision = action proposée + issue + appréciation ; population : recommandations/actions ; fenêtre : à définir.
- **Historique & biais** : les résultats mesurés existent partiellement ; l'appréciation manque ; conséquence : on mesure l'usage, pas l'utilité perçue.
- **Prochaine action** : ajouter une appréciation simple sur les décisions appliquées (effort M, P2).

### 50 · Ce qu'est un service réussi — **E** (support absent)

- **Décision & espace** : évaluer un service selon les critères de la maison ; Pilotage.
- **Méthode & preuve** : aucun objectif déclaré ; proxys disponibles (taux de no-show, retards, honor rate du pilote — ce dernier est global et non par restaurant, `pilot-kpis.service.ts`).
- **Source** : `pilot-kpis.service.ts` (SLO pilote global), pas de définition par restaurant.
- **Définition** : critères (ex. 0 retard >15 min, 2 tables vides max, note ≥4) ; autorité : direction ; révisable ; support absent.
- **Historique & biais** : aucun ; conséquence : impossible d'évaluer un service « réussi » autrement que par des KPI génériques.
- **Prochaine action** : atelier avec la direction pour 2–3 critères, puis les afficher (effort M, P3).
