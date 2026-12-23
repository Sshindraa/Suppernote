# Dictionnaire des indicateurs métier

> Référence durable pour les indicateurs de Suppernote. Convention commune : une journée est la journée civile du **fuseau configuré du restaurant** (`Restaurant.timezone`) ; tous les intervalles sont **[début, fin[** (début inclus, fin exclue) via `apps/api/src/shared/timezone/restaurant-day.ts`. Les réservations marquées `isTest = true` sont exclues des indicateurs métier, sauf mention contraire ; elles restent consultables dans les écrans opérationnels qui les listent explicitement. Les calculs décrits ici sont ceux du code au 2026-12-21.

## Réservations

### Réservations créées (Pilotage, Companion)

- **Question métier** : combien de réservations ont été prises pendant la période ?
- **Définition** : réservations dont la date de création tombe dans la période, dans un état compté.
- **Formule** : `compte(Reservation where createdAt ∈ [from, to[ et isTest=false et state ∈ {CONFIRMED, SEATED, HONORED})`; `total_reservations` API.
- **Date de référence** : `Reservation.createdAt`.
- **Fuseau** : restaurant.
- **Inclus / exclus** : inclus `CONFIRMED`, `SEATED`, `HONORED` ; exclus `PENDING`, `CANCELLED`, `NO_SHOW`, `FAILED`, `EXPIRED` et `isTest=true`.
- **Source** : `Reservation`. **Consommateurs** : `computeDashboardStats` (`dashboard.routes.ts`), Companion `reservation_stats`, `analytics` (série), rapport du soir (partie commerciale).
- **Limites** : une réservation annulée après avoir été confirmée n'apparaît plus dans ce total (voir « Conversion après annulation » et « Réservations annulées »).

### Réservations prévues pour une période

- **Question métier** : combien de réservations sont attendues (service) sur une période ?
- **Définition** : réservations dont la date de service (`reservedAt`) tombe dans la période, dans un état compté (ou `PENDING`/`SEATED` pour la carte « Ce soir »).
- **Formule** : `compte(Reservation where reservedAt ∈ [from, to[ et isTest=false et state ∈ états)`.
- **Date de référence** : `Reservation.reservedAt` (date/heure de service).
- **Fuseau** : restaurant.
- **Inclus / exclus** : états comptés `CONFIRMED, SEATED, HONORED` (carte Ce soir : `PENDING, CONFIRMED, SEATED`).
- **Source / consommateurs** : `computeEmptySlots`, `computeTonight`, `fill-service` (`serviceCapacity`, `isTargetServiceFull`), Companion `query_data` avec `date_field=service`, `upcoming_days`.
- **Limites** : ne signifie pas « créées pendant la période » ; une réservation prise aujourd'hui pour demain est prévue demain.

### Réservations honorées pendant une période

- **État actuel** : il n'existe **pas** d'indicateur « honorées pendant la période » fondé sur l'heure d'honoration. `state = HONORED` peut être filtré dans `query_data` (états), mais la date de référence reste `createdAt` ou `reservedAt`.
- **Ce qui est disponible** : `ReservationAuditLog` événement `reservation_honored` (horodatage réel), utilisé par la prévision de durée mais pas par un KPI.
- **Décision produit nécessaire** : faut-il exposer « couverts honorés sur la période » à partir de l'audit `reservation_honored` ? (Non tranché dans ce lot.)

### Réservations liées aux appels d'une période

Deux définitions coexistent et répondent à deux questions différentes :

| Indicateur                                     | Définition                                                                                   | Formule                                                                                                                                            | Où                                                       | Pourquoi la différence                                                                                                                                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `call_reservations` / conversion Pilotage      | Appels **de la période** dont la réservation liée est réelle et encore valable               | `compte(Call where createdAt ∈ période et reservation est réelle, non test, state ∈ {CONFIRMED, SEATED, HONORED})` ; taux = / appels de la période | `computeDashboardStats`, Companion `reservation_stats`   | Répond à « combien d'appels ont abouti à une réservation encore valable ». Le numérateur est un sous-ensemble des appels comptés : un taux > 100 % est structurellement impossible, sans plafonnement. |
| `linkedReservations` / conversion brute Appels | Appels **de la période** ayant une réservation réelle liée, quel que soit son état ultérieur | `compte(Call where createdAt ∈ période et reservation non test)` ; taux = / appels de la période                                                   | `summarizeCalls` (`calls/call-insights.ts`), page Appels | Répond à « combien d'appels ont créé une réservation ». Une annulation ultérieure ne retire pas l'appel du numérateur.                                                                                 |
| `conversionRateAfterCancellation` Appels       | Parmi les appels de la période, ceux dont la réservation liée est encore valable             | `confirmedReservations / callsReceived` (même population que Pilotage, mais côté page Appels)                                                      | `summarizeCalls` (champ ajouté additif)                  | Donne la lecture « après annulation » explicitement nommée, sans changer la conversion brute affichée.                                                                                                 |
| Réservations créées via un appel               | Réservations créées dans la période et portant un `callId`                                   | `compte(Reservation where createdAt ∈ période, callId non nul, états comptés)`                                                                     | Utilisable via `query_data` (filtre non exposé)          | Peut inclure une réservation dont l'appel est antérieur à la période : ce n'est pas un taux de conversion, c'est un volume.                                                                            |

- **Inclus / exclus** : `isTest=true` exclu des deux taux ; une réservation `CANCELLED`/`NO_SHOW` reste « liée » (conversion brute) mais n'est pas « confirmée ».

### Réservations annulées / no-show

- **Annulées** : `state = CANCELLED` (ou `status = CANCELLED`), comptées par date de création dans le rapport du soir (partie commerciale) ; la page Appels expose `cancelledReservations` parmi les réservations liées réelles.
- **No-show** : voir section dédiée. `isTest=true` exclu.

## Couverts

### Couverts réservés

- **Définition** : somme des `partySize` des réservations comptées.
- **Formule** : `somme(partySize where createdAt ∈ période, isTest=false, state ∈ {CONFIRMED, SEATED, HONORED})`.
- **Source / consommateurs** : `computeDashboardStats.covers`, `query_data covers` (avec `date_field=service` ou `created`).
- **Limites** : couverts prévus/confirmés, pas couverts réellement présents.

### Couverts effectivement accueillis

- **État actuel** : pas d'indicateur dédié ; disponible uniquement via `query_data` en filtrant `states=[SEATED,HONORED]` (date de service ou de création), ce qui reste une approximation (l'état peut être posé après coup et la date de référence n'est pas l'heure d'installation).
- **Décision produit nécessaire** : définir un KPI « couverts accueillis » sur `reservation_seated`/`reservation_honored` (audit).

## Chiffre d'affaires

### CA estimé (interface)

- **Définition réelle** : somme du montant **retenu** par réservation, c'est-à-dire `confirmedRevenue` s'il existe, sinon `estimatedRevenue`.
- **Formule** : `somme(COALESCE(confirmedRevenue, estimatedRevenue, 0))` sur les réservations comptées.
- **Source / consommateurs** : `computeDashboardStats.estimated_revenue`, série analytics, Companion, rapport du soir commercial, `computeRoi` (avec repli `DEFAULT_AVERAGE_TICKET` si aucun montant).
- **Limites** : mélange confirmé et estimé ; l'interface l'appelle « CA estimé ». C'est une estimation de panier, **pas un encaissement**. Décision produit : renommer ou exposer séparément le confirmé.

### CA confirmé

- **Définition** : somme des `confirmedRevenue` renseignés (import/équipe), sans repli sur l'estimé.
- **Disponible** : partiellement (détail d'appel `confirmedRevenue`, `actualSpend` client via POS). Pas de KPI global dédié.

### CA réellement encaissé

- **Définition** : montants effectivement encaissés — tickets POS importés (`PosCheck`, `CustomerMetricSnapshot.actualSpend*`) ou paiements (cartes cadeaux, expériences, protection réservation).
- **État actuel** : pas d'indicateur consolidé « CA encaissé » dans Pilotage ; les montants Stripe et POS sont dans leurs modules respectifs (`gift-cards`, `experiences`, `pos`).
- **Limite** : ne jamais additionner `estimated_revenue` et un encaissement comme s'ils mesuraient la même chose.

## Appels et demandes

### Appels reçus

- **Définition** : `Call` créés dans la période (`createdAt`), tous confondus (pas de marqueur `isTest` sur `Call`).
- **Formule** : `compte(Call where createdAt ∈ [from, to[)`.
- **Fuseau** : restaurant (Pilotage, Appels, Companion `call_stats`).
- **Consommateurs** : `computeDashboardStats.total_calls`, `computeCallStats`, page Appels, `analytics/voice`.
- **Limites** : un appel de test lié à une réservation `isTest` n'est pas distinguable au niveau `Call` ; il reste dans le total des appels mais pas dans `call_reservations`.

### Appels avec résultat identifié

- **Définition** : appels dont `outcome` est non nul (`RESERVED`, `INFO`, `MESSAGE`, `NO_ACTION`, `HANDOFF`, `ERROR`).
- **Formule** : `compte(Call where outcome IS NOT NULL)` sur la période.
- **Utilisé sous le nom** : `answeredCalls` → `answered_rate` (Pilotage, rapport du soir) par approximation « réponse = résultat identifié ».
- **Limite / décision produit** : ce n'est **pas** une mesure fiable de « décroché » (un appel manqué sans issue a `outcome=null` mais un appel décroché très court peut aussi ne pas avoir d'issue). Aucun champ `answered` n'existe. Conserver l'étiquette « résultat identifié » ou arbitrer un indicateur `durationSec > 0`.

### Appels effectivement décrochés (lorsque mesurables)

- **État actuel** : non mesuré directement ; proxy possible `durationSec > 0` (non utilisé). Décision produit requise avant de l'afficher sous ce nom.

### Messages enregistrés

- **Définition** : `Message` créés par l'assistant vocal (demande de rappel / message au gérant), rattachables à un appel (`Message.callId`).
- **Formules** : page Appels `messagesLeft` = `compte(Message where call.createdAt ∈ période)` ; `requests` = statuts `PENDING`/`DONE` **toutes périodes**.
- **Limites** : un `outcome=MESSAGE` sans ligne `Message` ne compte pas comme message (l'issue de l'appel et le message sont deux choses distinctes).

### Demandes en attente

- **Définition** : `Message.status = 'PENDING'` (toutes périodes), traitées via `PATCH /calls/messages/:id` → `DONE`.
- **Formule** : `compte(Message where restaurantId et status='PENDING')`. `done` idem.
- **Limites** : pas d'échéance, pas d'acteur de résolution enregistré.

## Qualité de service

### Taux de no-show

- **Définition** : no-shows parmi les réservations passées réellement attendues (créées dans les 90 derniers jours civils du restaurant).
- **Formule** : `NO_SHOW / (CONFIRMED + SEATED + HONORED + NO_SHOW)` sur `reservedAt < now`, `createdAt ≥ début du jour J-90`, `isTest=false`.
- **Fuseau** : restaurant pour la borne de 90 jours ; `reservedAt` comparé à `now`.
- **Consommateurs** : `computeNoShowStats` (widget), Companion `no_shows`.
- **Limites** : dépend du marquage manuel `NO_SHOW` ; le groupe « avec SMS » repose sur `UsageEvent` (`reservation_reminder`, `SMS_SEGMENTS`) et le groupe « sans SMS » sur `confirmationStatus=NOT_REQUIRED` sans envoi ni événement.

### CA perdu (no-show)

- **Formule** : `somme(COALESCE(confirmedRevenue, estimatedRevenue, 0))` des réservations `NO_SHOW` de la fenêtre ci-dessus. Estimation, pas perte comptable.

### Effet du rappel SMS

- **Formule** : `taux(sans SMS) − taux(avec SMS)` en points, arrondi 0,1 ; `null` si < 5 réservations dans un groupe. Observationnel, pas causal.

## Remplissage et prévision

### Places vides prévues

- **Définition** : places libres moins les arrivées tardives attendues (médiane des réservations créées après le même délai avant service sur 12 semaines, même jour/service, au moins 4 services comparables).
- **Source** : `marketing/fill-forecast.ts` ; `isTest=false`, états comptés. Projection, pas garantie.

### Panier moyen (jours creux)

- **Formule** : moyenne de `COALESCE(confirmedRevenue, estimatedRevenue, 0)` sur les réservations comptées des 30 jours civils précédant aujourd'hui (restaurant). `revenueAtRisk = (3 − n) × panier` pour un jour ouvré à moins de 3 réservations.
- **Limites** : seuil 3 et fenêtre 30 j heuristiques ; `isTest=false` désormais.

## ROI et rapports

### ROI mensuel

- **Formule** : réservations comptées créées dans le mois civil (fuseau restaurant, `isTest=false`), couverts, CA estimé (repli `DEFAULT_AVERAGE_TICKET`), économies estimées = couverts des canaux en ligne (`WEB, MCP, OPENAI_RESERVE, API`, hors `WALK_IN`, hors test) × `THEFORK_COMMISSION_PER_PAX`, coût mensuel du plan, multiplicateur = économies / coût.
- **Limites** : estimation de commission, pas une facture évitée réelle.

### Rapport du soir

- **Définition** : appels reçus le jour civil du restaurant ; réservations comptées créées ce jour-là (ou confirmées pour la partie historique `CONFIRMED` seul) ; annulations ; CA estimé ; couverts. `isTest=false`. Envoi e-mail uniquement selon flags.

## Écarts légitimes entre indicateurs

- **Pilotage vs Appels** : le taux du Pilotage mesure les appels de la période dont la réservation est encore valable ; la conversion brute Appels mesure les appels ayant créé une réservation (même annulée). La page Appels expose aussi `conversionRateAfterCancellation` pour la lecture alignée.
- **Pilotage vs Companion `call_stats`** : `byOutcome.RESERVED` compte des appels classés `RESERVED` même si la réservation a été annulée depuis ; le Companion le signale et renvoie vers `reservation_stats` pour le taux du tableau de bord.
- **Créées vs prévues** : Pilotage et Companion `reservation_stats` comptent par date de création ; Ce soir, jours creux, remplissage et `query_data` `date_field=service` comptent par date de service.
- **Messages vs outcomes** : un `outcome=MESSAGE` n'est pas un `Message` enregistré.

## Décisions produit en attente (non tranchées dans ce lot)

1. « Appels décrochés » : conserver le proxy `outcome non null` sous une étiquette claire ou mesurer `durationSec > 0` / un événement dédié.
2. « Couverts/couverts honorés pendant la période » : les fonder sur `ReservationAuditLog` (`reservation_seated`, `reservation_honored`) plutôt que sur l'état courant.
3. « CA estimé » : libeller « CA retenu (confirmé ou estimé) » ou exposer deux KPI distincts ; ne pas présenter comme encaissé.
4. Taux de conversion affiché dans Pilotage : le libellé actuel « taux de conversion » correspond désormais à « après annulation » ; préciser le libellé si un second taux (brut) est affiché à côté.
