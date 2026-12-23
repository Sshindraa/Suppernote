# 12 — Maturité de l'architecture

> Évaluation de la capacité du dépôt à porter une plateforme intelligente (décisions, simulation, autopilot, Companion exécutant, mobile, multi-sites). Conclusion : les fondations sont **bonnes pour un produit mono-site**, avec quelques points à corriger avant de généraliser. Aucun obstacle n'exige une réécriture.

## 1. Analyse par dimension

| Dimension                        | État                                                                                                                                                                                                       | Preuves                                                                                                          | Verdict                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Sources de vérité métier         | Réservation (`Reservation` + audit + lifecycle), client (`Customer` + timeline + métriques), tables/plan, campagnes, paiements ; deux colonnes d'état (`state`/`status`) avec projection canonique         | `reservation-state.ts`, `ReservationLifecycleService`, `customer-lifecycle.ts`                                   | **Bon** ; quelques lectures legacy encore possibles                                                  |
| Centralisation des règles        | Politiques réservation (policies), no-show, capacité, rôles, entitlements, quotas ; seuils Codés en dur dans services (Copilot, remplissage)                                                               | `policies.service.ts`, `role-policy.ts`, `PLAN_ENTITLEMENTS`, constantes dans `service-copilot*.ts`, `fill-*.ts` | **Partiel** : les règles métier clés sont centralisées, les seuils d'intelligence non                |
| Réutilisabilité des services     | Companion, Copilot, MCP, voix réutilisent les mêmes services (`compute*`, `ReservationService`, `TableAllocationService`)                                                                                  | `companion.tools.ts`, `mcp/tools/registry.ts`, `structured-turn/engine.ts`                                       | **Bon** ; aucun service d'outils commun (schémas dupliqués)                                          |
| Cohérence des données            | Filtres `isTest` inégaux ; fuseaux divergents ; `revenue_recovered` proxy ; legacy `visitCount`                                                                                                            | `09-MEMORY-AND-DATA.md` §4                                                                                       | **À corriger** (priorité 1)                                                                          |
| Séparation lecture/exécution     | Simulateur et recommandations ne écrivent pas ; `apply` séparé et idempotent ; Companion lecture seule                                                                                                     | `service-copilot-simulation`, `delay-recovery`, `companion`                                                      | **Très bon** — modèle à conserver                                                                    |
| Gestion des événements           | Audit append-only + timeline + outbox (5 topics) + BullMQ ; pas de bus général ; topic `crm` orphelin                                                                                                      | `04-EVENT-MAP.md`                                                                                                | **Bon socle, à généraliser**                                                                         |
| Idempotence                      | Réservations (clés/hash), outbox (`idempotencyKey`), paiements, notifications (claims), apply/revert Copilot (hash)                                                                                        | `outbox.service.ts`, `idempotency.service.ts`, `delay-recovery`                                                  | **Bon** ; quelques jobs legacy (réactivation ancienne) non couverts                                  |
| Accès concurrents                | Verrous transactionnels (`FOR UPDATE`, advisory locks), transitions conditionnelles, `SKIP LOCKED`                                                                                                         | `table-allocation.service.ts`, `experience.service`, `event.service`, `waiting-list.service`                     | **Bon** ; pannes Redis → dégradation de cache                                                        |
| Transactions                     | Lifecycle dans transactions ; outbox dans la même transaction quand branchée ; paiements transactionnels                                                                                                   | `reservation-lifecycle.service.ts`, `delay-recovery`                                                             | **Bon** ; certains effets (notifications) hors transaction par nature                                |
| Permissions                      | Rôles site + capabilities + routes STAFF/READ_ONLY explicites + isolation tenant dans les requêtes                                                                                                         | `role-policy.ts`, `entitlement.guard.ts`, routes                                                                 | **Bon** ; un contrôle systématique « pas de requête sans restaurantId » mérite un test transversal   |
| Traçabilité                      | Audit réservation (acteur, états, metadata), timeline, télémétrie Copilot, audits fusion, logs sans PII                                                                                                    | `audit-log.service.ts`, `service-copilot-telemetry`                                                              | **Partiel** : pas de journal générique d'actions/décisions ; `Message` sans `resolvedBy`             |
| Versions et fraîcheur            | Caches 30 s/30 min avec versions ; `asOf` rare ; snapshots de politiques/prix ; pas de version de décision                                                                                                 | `availability-capacity-aware`, `fill-suggestions`, campagnes                                                     | **Partiel** ; à expliciter dans les réponses API (fraîcheur)                                         |
| Cohérence entre interfaces       | Companion et Pilotage partagent des calculs mais pas tous les périmètres ; page Appels a son propre découpage ; `Ce soir` ne couvre qu'un service ; briefings calculés côté dashboard                      | `09-MEMORY-AND-DATA.md`                                                                                          | **À aligner**                                                                                        |
| Observabilité                    | Logs structurés sans PII, Prometheus, Sentry, traces latence voix, télémétrie Copilot, healthchecks                                                                                                        | `shared/observability/*`, workers                                                                                | **Bon** ; coût Companion non comptabilisé dans le ledger d'usage                                     |
| Reprise après échec              | Retries BullMQ, dead-letter, outbox, claims `unknown` + réconciliation, revalidation d'actions                                                                                                             | `shared/queue/*`, `outbox-*`, `reconciliation`                                                                   | **Bon** ; pas de reprise de tâche/décision produit                                                   |
| Limites de coûts                 | Budget e-mail quotidien, plafond tentatives réputation, quota Companion (messages), ledger d'usage voix/SMS ; pas de plafond par automatisation ni pour Companion en euros                                 | `env.ts`, `marketing-campaign.service`, `usage-*`                                                                | **Partiel**                                                                                          |
| Application mobile (iOS/Android) | API REST réutilisable ; `apps/ios` = coquille `SokarApp.swift` sans logique ; calculs d'écran côté dashboard (briefing, résumés) non exposés en API ; Companion n'a pas d'endpoint mobile dédié (même API) | `apps/ios`, dashboard                                                                                            | **Partiel** : prévoir des endpoints d'agrégats (briefing, décisions, ce soir) côté API avant une app |
| Multi-établissements             | Modèle compte/sites/memberships, `site-context`, rôles ; aucune agrégation account-level ; CRM groupe derrière flag                                                                                        | `site-context.ts`, `restaurant.routes.ts`, schéma                                                                | **Insuffisant pour une supervision de groupe**                                                       |

## 2. Obstacles classés

### Bloquant (avant toute décision fondée sur les chiffres)

1. **Filtre `isTest` incohérent** (`dashboard.routes.ts`, `analytics/roi.service.ts` non filtrés). Solution minimale : filtre `isTest: false` dans les fonctions de stats, ou paramètre explicite ; test comparatif.
2. **Fuseau serveur vs restaurant** (`periodStart`, Companion en Europe/Paris codé en dur). Solution : `dayRange(restaurant.timezone, period)` partagée + tests.
3. **Absence de journal des décisions/actions** : impossible de répondre « qui a traité quoi, et qu'est-ce que ça a donné ». Solution minimale : `Decision` (V1.2) ou colonnes `resolvedBy/resolvedAt` + vue agrégée.

### Important avant généralisation

4. **Pas de cadre d'outils d'action pour les agents** : Companion n'a aucun outil d'écriture ; MCP et voix ont chacun leurs schémas. Solution : un exécuteur d'actions commun (service → schéma → permission → confirmation → idempotence → vérification → audit), consommé par Companion, MCP et voix.
5. **Topic outbox `crm` sans consommateur** (`customer-merge.service.ts`). Solution : consommateur idempotent ou suppression de l'émission ; test de complétude des topics.
6. **Événements de décision non produits** (annulation, table libérée, service creux). Solution : publier sur l'outbox les quelques événements utiles avec clé de déduplication.
7. **Pas de registre d'automatisations / d'arrêt d'urgence** : flags env et capabilities dispersés. Solution : table de configuration par restaurant (type, actif, plafonds, dernière exécution, pause) + lecture par les workers.
8. **Combinaisons de tables inutilisées** : modèle orphelin. Solution : intégrer dans l'allocation/disponibilité (extension ciblée).
9. **Multi-site** : aucune agrégation ; consentements inter-sites. Solution : endpoints `account/aggregates` (lecture) + rôles groupe ; ne pas activer le CRM groupe avant isolation prouvée.
10. **Calculs côté dashboard** (briefing, résumé, Ce soir en partie) : bloque une app mobile et duplique la logique. Solution : extraire les agrégats dans l'API (`GET /dashboard/briefing/day`, `/decisions`, `/tonight` déjà présent).

### Amélioration souhaitable

11. **Seuils d'intelligence codés en dur** : les sortir dans une config par restaurant (durée, fenêtres Copilot, seuils de remplissage, probabilités de palier ajustables ou mesurées).
12. **Coût Companion/agents** : enregistrer `UsageEvent` pour les tokens/requêtes, plafonner par formule.
13. **Versionnement des réponses** : ajouter `asOf` et `source` aux réponses agrégées ; documenter les définitions d'indicateurs dans une source unique partagée (API + UI).
14. **`Message` sans acteur** : ajouter `resolvedBy`, `resolvedAt`, `resolutionNote`.
15. **Tests transversaux** : un test qui vérifie que toute route protégée scoping `restaurantId` et que chaque source de stats filtre `isTest`.

### Dette acceptable à court terme

16. Ancien parcours de réactivation (`reactivation.worker.ts`) conservé mais remplacé par le parcours VIP e-mail.
17. Doublons de calculs de conversion entre Pilotage et page Appels (documentés).
18. Enregistrements d'appels test-only.
19. Coquille iOS sans logique.
20. Politique de coûts/usage partiellement manuelle (scripts de tarifs).

## 3. Ce qui est prêt pour l'intelligence

- **Moteur de disponibilité et d'allocation** : paramétrable (exclusions, maintenant, délai), testé, sans effet de bord en lecture.
- **Service Copilot** : modèle de recommandation explicable → action → télémétrie → conflits → revert ; à généraliser.
- **Outbox + idempotence + claims** : socle fiable pour publier des décisions et exécuter des actions.
- **Capabilities + rôles** : base pour autoriser Companion/autopilot par formule et par rôle.
- **Companion ancré** : cadre sûr pour ajouter des outils sans hallucination de chiffres.

## 4. Ce qu'il ne faut pas faire

- Réécrire le moteur de disponibilité ou la machine d'état des réservations.
- Introduire Kafka/Event Sourcing : l'outbox + BullMQ suffisent pour le volume et les besoins.
- Donner à Companion un accès SQL libre ou des outils non bornés.
- Aggréger les chiffres multi-sites sans gouvernance de consentement (CRM groupe).
- Activer les envois marketing pour « tester » sans pilote ni témoin.
