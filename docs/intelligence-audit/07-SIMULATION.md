# 07 — Simulateur : capacités, moteur et limites

> Réponse courte : Suppernote sait simuler **(1)** un placement de groupe, **(2)** l'impact d'un retard, **(3)** une disponibilité « hors une réservation », **(4)** un remplissage/une campagne en prévisualisation. Il ne sait pas simuler une fermeture de zone, une combinaison de tables, une variation de durée, une journée complète ni un bilan financier. Les briques de base permettent d'étendre sans réécrire le moteur.

## 1. Les cinq familles de simulation

### A. Simulation de disponibilité

| Aspect                                | État                                                                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Données nécessaires                   | Tables actives (capacité, `minCapacity`, section), réservations/holds actifs, horaires, fermetures, durée de service, délai minimum, fuseau                             |
| Données disponibles                   | Oui, toutes dans le moteur (`CapacityAwareAvailabilityService`)                                                                                                         |
| Contraintes actuelles                 | Créneaux de 30 min, une durée de service par restaurant, pas de combinaisons, pas de suppression de zone/table arbitraire, cache Redis 30 s (contourné en aperçu privé) |
| Algorithmes existants                 | Placement virtuel déterministe (`planUnassignedSeating`) + `hasSeatFor` ; disponibilité par créneau                                                                     |
| Fonctions déterministes réutilisables | `getAvailability({date, partySize, preferredSectionId, excludeReservationId, now, minLeadTimeMinutes, ...})`, `tableRanges`                                             |
| Effets secondaires                    | Aucun en mode privé (`tx`, `excludeReservationId`, `defaultFloorOnly`, `allowWithoutTables` désactivent cache)                                                          |
| Scénarios temporaires                 | Possibles par paramètres d'appel ; pas d'objet scénario                                                                                                                 |
| Comparer avant/après                  | Non outillé (deux appels manuels possibles)                                                                                                                             |
| Annuler un scénario                   | Sans objet (aucune écriture)                                                                                                                                            |
| Concurrence                           | Lecture seule ; le cache n'est pas utilisé en aperçu privé                                                                                                              |
| Tests / preuves                       | `availability-capacity-aware.service.test.ts`, `unassigned-seating.test.ts` exécutés (P5)                                                                               |

### B. Simulation de placement et de capacité

| Aspect              | État                                                                                                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Données nécessaires | Groupe, début/fin, section préférée, tables candidates                                                                                                                        |
| Disponibles         | Oui                                                                                                                                                                           |
| Contraintes         | Une table unique par groupe (pas de combinaison) ; section préférée avec repli sur plan par défaut ; durée fixe ou fournie                                                    |
| Algorithmes         | `TableAllocationService.suggest` (best-fit + score + raisons), `ServiceCopilotSimulationService.simulate` (3 scénarios : direct, autre section, refus + prochain créneau 7 j) |
| Réutilisation       | Directe pour un « simulateur de placement » ; `excludeTableIds` existe dans `suggest` mais **n'est pas exposé** par la route de simulation                                    |
| Effets secondaires  | Aucun (`suggest` sans verrou, simulation en lecture)                                                                                                                          |
| Comparer / annuler  | Scénarios générés à la volée avec `bestScenarioId` ; aucune persistance ni comparaison sauvegardée                                                                            |
| Risques concurrence | Aucun (lecture) ; en revanche le scénario peut être obsolète avant le clic « Créer la réservation » (revalidation à la création)                                              |
| Tests               | `service-copilot-simulation.service.test.ts` exécuté (P5)                                                                                                                     |

### C. Simulation d'organisation d'un service

| Aspect              | État                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Données nécessaires | Réservations, tables, serveurs affectés, retards, attentes, durée prévue, zones                                                                         |
| Disponibles         | Réservations/tables/serveurs/retards/attentes oui ; zones actives oui ; durée prévue par réservation non (durée unique + prévision)                     |
| Contraintes         | `DelayImpactService` ne traite qu'une réservation confirmée avec table et une entrée d'attente ; équilibre serveurs = heuristique `3×tables + couverts` |
| Algorithmes         | Impact retard (table alternative + attente installable + vérification table libérée), rééquilibrage serveur, pulse, prévision de durée                  |
| Réutilisation       | Oui pour « et si ce client arrive 30 min plus tard ? » ; non pour « et si je ferme la terrasse ? » ou « et si je passe à 3 serveurs ? »                 |
| Effets secondaires  | Simulation sans écriture ; l'application est une action séparée idempotente avec revert                                                                 |
| Comparer / annuler  | Apply/revert seulement pour le retard ; pas de comparaison de scénarios                                                                                 |
| Tests               | `service-copilot-delay-impact.service.test.ts`, `delay-recovery` (tests existants, partiellement exécutés)                                              |

### D. Simulation commerciale et financière

| Aspect              | État                                                                                                                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Données nécessaires | Capacité, prix/ticket moyen, couverts, historique, coûts, remises                                                                                                                                              |
| Disponibles         | Panier moyen estimé/confirmé, capacité, réservations ; coûts matière/stocks : non                                                                                                                              |
| Algorithmes         | `computeEmptySlots` (CA à risque = (3−n)×panier moyen), `computeRoi` (commissions estimées vs coût formule), `serviceCapacity` (capacité − réservés, une rotation), `estimateFillCost` (coût d'envoi si tarif) |
| Limites             | Pas de simulation de recette par scénario (sauf `coversGained` dans la simulation de placement), pas de marge, pas d'élasticité, pas de scénario prix/offre                                                    |
| Tests               | `fill-service` (73 tests exécutés), `computeEmptySlots` couvert indirectement                                                                                                                                  |

### E. Simulation d'une campagne marketing

| Aspect              | État                                                                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Données nécessaires | Service visé, capacité, disponibilité, historique, clients joignables, consentements, suppressions, budget, tarifs                                                                 |
| Disponibles         | Oui ; paliers de visite, exclusions même jour/±7 j, témoin 30 %                                                                                                                    |
| Algorithmes         | Prévision places vides (médiane des arrivées tardives), audience par palier (probabilités **posées à la main** : 0.30/0.15/0.08/0.03), tirage témoin déterministe, estimation coût |
| Effets secondaires  | Aperçu : aucun ; création : brouillon de campagne (DRAFT)                                                                                                                          |
| Comparer / annuler  | Brouillon annulable ; pas de simulation « avec/sans message » chiffrée au-delà du témoin réel                                                                                      |
| Risques             | Les probabilités ne sont pas mesurées ; une campagne réelle peut être mise en pause si le service devient complet                                                                  |
| Tests               | `fill-forecast.test.ts`, `fill-targeting.test.ts`, `fill-service.service.test.ts`, `fill-suggestions.service.test.ts` exécutés (P5)                                                |

## 2. Réponses précises aux douze questions

| Question                                            | Réponse                                                                                                                                                                                          | Preuve / commentaire                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Calculer l'impact d'une réservation sans la créer ? | **Oui** : `/service-copilot/simulate` retourne faisabilité, table, conflits, couverts gagnés, prochain créneau                                                                                   | `service-copilot-simulation.service.ts` ; lecture seule    |
| Retirer temporairement une table du calcul ?        | **Pas par l'API** : `TableAllocationService.suggest` accepte `excludeTableIds`, la simulation ne l'expose pas ; la disponibilité n'a pas d'exclusion de table arbitraire                         | `table-allocation.service.ts`, route `simulate`            |
| Tester plusieurs combinaisons de tables ?           | **Non** : aucune logique de combinaison dans la disponibilité/allocation ; modèle `TableCombination` inutilisé                                                                                   | `availability-capacity-aware.service.ts:150`               |
| Simuler la fermeture de la terrasse ?               | **Non** : pas de zone/section désactivable pour un calcul ; `preferredSectionId` filtre seulement les candidates                                                                                 | Aucun paramètre de fermeture de section                    |
| Calculer la capacité restante réelle ?              | **Partiellement** : `serviceCapacity` = capacité − couverts réservés (une seule rotation, états actifs), utilisé par le remplissage ; pas d'endpoint générique « capacité restante par créneau » | `fill-service.service.ts:110-129`                          |
| Comparer deux dispositions ?                        | **Non** : suggestions à la demande, pas de comparaison persistée ni d'évaluation globale                                                                                                         | —                                                          |
| Déterminer les réservations affectées ?             | **Partiellement** : `delay-impact` identifie la réservation retardée et une entrée d'attente ; pas de liste des réservations impactées par une fermeture/zone                                    | `delay-impact.service.ts`                                  |
| Simuler une variation de durée du repas ?           | **Non exposé** : la durée vient de la configuration ; la prévision de durée estime une durée par table historique, sans scénario « si +30 min »                                                  | `resolveServiceDurationMinutes`, `service-turn-prediction` |
| Calculer une recette potentielle ?                  | **Partiellement** : `coversGained` en placement, `revenueAtRisk` (jours creux), ROI ; pas de recette simulée par scénario de service                                                             | `computeEmptySlots`, `computeRoi`                          |
| Estimer l'impact d'une campagne ?                   | **Partiellement** : places vides prévues, audience, envois, coût ; pas de conversions attendues ni de CA incrémental                                                                             | `fill-service`, `fill-targeting`                           |
| Représenter une journée complète de service ?       | **Non** : pulse = instantané ; briefing = liste du jour ; pas de chronologie simulée                                                                                                             | `service-copilot-pulse`, `briefing`                        |
| Expliquer pourquoi une demande est impossible ?     | **Partiellement** : message de refus + prochain créneau (7 j) ; la disponibilité renvoie seulement `available:false` par créneau ; pas de « table X occupée jusqu'à Y par la réservation Z »     | `buildRefuseScenario`, `availability`                      |

## 3. Distinction stricte des natures de calcul

| Nature                                   | Exemples                                                                                                                | Confiance                                                                |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **Simulation déterministe**              | Disponibilité, placement, impact retard, capacité − réservés, prochain créneau                                          | Élevée dans les limites du modèle (une table, durée fixe)                |
| **Projection fondée sur des hypothèses** | Places vides prévues (médiane des arrivées tardives), audience attendue (probabilités de palier), CA à risque (seuil 3) | Moyenne ; hypothèses explicites, pas de saison/annulations               |
| **Prévision statistique**                | Durée de repas (médiane/q25–q75), couverts habituels (4 semaines)                                                       | Faible à élevée selon échantillon, affichée (`sampleSize`, `confidence`) |
| **Suggestion générée par IA**            | Brouillon de campagne Companion, résumé « Ce soir »                                                                     | Ancrage strict, mais rien de prédictif                                   |

## 4. Scénario le plus simple à forte valeur

**« Puis-je accueillir ce groupe, et sinon quelle est la meilleure alternative ? »** — déjà à 80 % (`simulate`). Pour le rendre vraiment utile au restaurateur :

1. l'exposer dans la fiche de réservation et dans le widget (pas seulement la Salle) ;
2. autoriser l'exclusion d'une table (déjà dans `suggest`) et afficher **la réservation bloquante** en cas de refus (requête sur les items du plan, `planUnassignedSeating` fournit déjà les intervalles par table) ;
3. ajouter le cas « combinaison de tables » en réutilisant `TableCombination` : contrainte `sum(capacités) ≥ groupe`, toutes les tables membres libres sur la fenêtre ;
4. comparer avant/après en deux appels (aucune persistance nécessaire).

**Deuxième scénario simple** : « fermer une zone (terrasse) pour un service » — filtrer les tables par section exclue dans `loadSeatingTables` + recalculer ; lister les réservations de la zone et proposer des tables alternatives avec `suggest(excludeTableIds=zone)`. Aucune écriture tant que l'utilisateur ne confirme pas ; l'application se fait via les modifications existantes.

**Ne pas recommander** : un moteur d'optimisation globale ni une réécriture du moteur de disponibilité. Étendre les fonctions existantes (`loadSeatingTables`, `hasSeatFor`, `planUnassignedSeating`, `suggest`) suffit.

## 5. Risques

- **Concurrence** : un scénario lu il y a 10 minutes peut être faux ; toujours revalider au moment de l'action (déjà fait pour l'écriture de réservation et l'apply retard).
- **Fausse promesse** : ne pas présenter une projection (places vides, audience) comme une garantie ; afficher la source (`historique`/`simple`) et laisser le vocabulaire « estimation » (déjà respecté sur plusieurs écrans).
- **Complexité** : garder un seul moteur de disponibilité et passer des options (`excludeSectionIds`, `excludeTableIds`, `durationMinutes`) plutôt que créer un second moteur.
