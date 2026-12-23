# Lot 0 — Corrections de fiabilité des indicateurs (2026-12-21)

> Document séparé des conclusions de l'audit (`docs/intelligence-audit/`) : celles-ci restent l'état constaté avant corrections. Ce document décrit ce qui a été corrigé, les définitions conservées, les écarts légitimes et les arbitrages restant à prendre.

## 1. Anomalies confirmées

1. **Réservations de test comptées** dans `computeDashboardStats`, la série `/dashboard/analytics`, `computeEmptySlots`, `computeNoShowStats`, `computeRoi`, le rapport du soir (legacy et commercial), la télémétrie des appels (réservation liée) et le rapport d'appels. Companion et le remplissage filtraient déjà.
2. **`periodStart` et journées en fuseau serveur** dans Pilotage, `/dashboard/analytics`, `/dashboard/weekly-calls`, `computeEmptySlots`, `computeNoShowStats`, `computeRoi`, `/analytics/latency`, `/analytics/voice`, `computeCallStats`, le rapport du soir ; Companion supposait `Europe/Paris` en dur (période, Ce soir, jours, date du prompt, quota, heures d'ouverture).
3. **Conversions de Pilotage incohérentes** : le numérateur comptait des réservations liées à un appel créées sur la période même si l'appel était hors période, puis plafonnait à 100 % (`Math.min(100, …)`) — masquant le problème au lieu de le corriger. Le numérateur est désormais un sous-ensemble strict des appels comptés.
4. **Page Appels** : une réservation `isTest` liée était comptée dans `linkedReservations`, `confirmedReservations` et le CA ; « confirmée » se limitait à `status === 'CONFIRMED'` (ignorait `SEATED`/`HONORED`) ; aucune distinction explicite entre conversion brute et conversion après annulation.
5. **Intervalles `lte`/fin de journée** au lieu de `[début, fin[` dans le rapport du soir et les endpoints analytics.
6. **Companion / Ce soir** : fuseau Paris codé en dur, y compris pour la journée du restaurant, les heures d'ouverture (`after_hours`), le quota quotidien et la date injectée au modèle.
7. **Résumé jours creux vide** : la branche « horaires absents » omettait `avgRevenuePerReservation` et `threshold`.

## 2. Corrections réalisées

- **Nouveau socle** `apps/api/src/shared/timezone/restaurant-day.ts` (+ tests `restaurant-day.test.ts`) : `normalizeRestaurantTimeZone`, `dayKeyInRestaurantTimeZone`, `restaurantClockParts`, `addDaysToDateKey`, `weekdayOfDateKey`, `startOfRestaurantDay`, `restaurantDayRange` (bornes `[gte, lt[`), `resolveRestaurantPeriod` (today/7d/30d), `resolveRestaurantMonth`. Gère les changements d'heure (journées de 23/25 h) et plusieurs fuseaux.
- **Pilotage (`dashboard.routes.ts`)** : toutes les fonctions chargent le fuseau du restaurant ; fenêtres `[gte, lt[` ; `isTest: false` sur les réservations ; `computeDashboardStats` prend le numérateur `call_reservations` par `db.call.count` avec relation `reservation` réelle non test et en état compté ; suppression du plafonnement à 100 % (devenu inutile par construction) ; `computeEmptySlots` et `computeNoShowStats` en jours civils du restaurant ; `periodStart(period, now, timeZone?)` conserve sa signature avec un 3ᵉ argument optionnel.
- **Analytics** : `computeRoi` sur le mois civil du fuseau du restaurant, `isTest: false` ; `/analytics/latency` et `/analytics/voice` bornés `[from, to[` dans le fuseau du restaurant.
- **Companion** : `query_data`, `explain_change` (via le moteur), `catalog` (`after_hours`), `tonight` (« Ce soir »), date injectée (`companionDatePrompt`), quota quotidien et clé de jour utilisent le fuseau du restaurant ; les helpers historiques `parisParts`/`parisMidnight` restent exportés (compatibilité) avec Paris par défaut.
- **`computeCallStats`** (outil Companion) : période dans le fuseau du restaurant, bornes `[from, to[`.
- **Page Appels** (`call-insights.ts`, fichier de la refonte en cours, retouche minimale) : les réservations `isTest` sont ignorées dans `linkedReservations`/`confirmedReservations`/`cancelledReservations`/CA et dans `effectiveResultKey` ; « confirmée » = état compté (`CONFIRMED/SEATED/HONORED`, avec repli `status` pour les fixtures historiques) ; champs additifs `cancelledReservations` et `conversionRateAfterCancellation` ; filtres `RESERVED`/`reservation` excluent les réservations de test ; `CALL_LIST_SELECT`/`CALL_DETAIL_SELECT` sélectionnent `isTest`.
- **Rapport du soir** : bornes `[gte, lt[` dans le fuseau du restaurant, `isTest: false` (legacy et commercial), filtrage défensif en mémoire.
- **Tests** : fixtures et attentes mis à jour ; nouveaux tests `restaurant-day.test.ts` (6) et `indicator-reliability.test.ts` (6), test Appels d'exclusion des réservations de test.

## 3. Définitions métier conservées

- La période produit `today/7d/30d` reste « aujourd'hui inclus, 7 ou 30 jours civils » ; seule la référence de fuseau change (fuseau du restaurant).
- Pilotage et Companion `reservation_stats` comptent les réservations par **date de création**, dans les états comptés (`CONFIRMED`, `SEATED`, `HONORED`).
- Ce soir, jours creux, remplissage et `query_data(date_field=service)` comptent par **date de service** (`reservedAt`).
- Page Appels : conversion brute = appels avec réservation réelle liée (tout état) / appels ; conversion après annulation = réservations encore valables / appels (nouveau champ explicite).
- Le libellé « CA estimé » reste appliqué à `COALESCE(confirmedRevenue, estimatedRevenue)` (défini dans le dictionnaire ; renommage éventuel = décision produit).
- Le rapport du soir commercial garde l'approximation `answeredCalls = outcome non null` et ses libellés.

## 4. Écarts légitimes

- Pilotage vs Appels : la conversion du Pilotage est « après annulation » ; la conversion brute Appels inclut les annulations. Les deux coexistent et sont documentés dans `docs/architecture/indicator-dictionary.md`.
- `call_stats.byOutcome.RESERVED` (outcome de l'appel) diffère de `reservation_stats.call_reservations` (réservation encore valable) : c'est une différence de question, pas une erreur.

## 5. Décisions nécessitant un arbitrage produit

1. « Appels décrochés » : conserver le proxy `outcome non null` sous ce nom ou mesurer `durationSec > 0`/un événement dédié.
2. « Couverts honorés sur une période » : à fonder sur l'audit `reservation_honored` (à spécifier).
3. « CA estimé » : libellé « CA retenu (confirmé ou estimé) » ou deux KPI distincts.
4. Libellé du taux de conversion Pilotage (« après annulation ») si un second taux brut est affiché.

## 6. Diagnostics et documents

- Dictionnaire : `docs/architecture/indicator-dictionary.md`.
- Topic outbox `crm` (lecture seule, aucune modification) : `docs/architecture/outbox-crm-topic-diagnosis.md`.
- Audit précédent : conclusions historiques inchangées dans `docs/intelligence-audit/` ; entrée de journal ajoutée et formateur passé sur les documents d'audit.
