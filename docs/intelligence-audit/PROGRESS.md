# Audit intelligence Suppernote — suivi

> Dernière mise à jour : 2026-12-21 01:40 CET.
> Périmètre : dépôt local `apps/` et `packages/` sur la branche `wip/connect-19-12` (état de travail, 11 fichiers modifiés et 21 non suivis au démarrage). Aucun code applicatif, aucune donnée, aucun service distant n'a été modifié.

## Lots

| Lot                                | État    | Documents                                                                                                                                 | Modules inspectés                                                                                                                                                                                                                                                                                                                | Restant / limites                                                                                                                                                                              |
| ---------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A — Cartographie de l'existant     | Terminé | `01-CAPABILITY-MAP.md`, `02-DOMAIN-AUDIT.md`, `03-COMPANION-AUDIT.md`, `04-EVENT-MAP.md`, `05-ACTION-CATALOG.md`, `09-MEMORY-AND-DATA.md` | companion, floor-plan, reservations, agentic-reservations, calls, voice (schemas, finalisation, profil client, practical info), customers, marketing (campagnes, automations, fill-service), dashboard, analytics, reputation, loyalty, experiences, events, gift-cards, pos, distribution, connect, entitlements, outbox/queues | Voice : pipeline complet non relu ligne à ligne (123 tests existants non exécutés) ; paiements Stripe (gift cards, expériences, réservation) non audités en détail ; UI dashboard non exécutée |
| B — Faisabilité des trois concepts | Terminé | `06-DECISION-CENTER.md`, `07-SIMULATION.md`, `08-AUTOPILOT.md`, `10-END-TO-END-SCENARIOS.md`                                              | service-copilot (recommandations, pulse, simulation, delay-impact, delay-recovery, communication, telemetry), waiting-list, fill-service, marketing automation, reputation, appels (`calls/requests`, `calls/messages`), notification claims                                                                                     | Runtime prod/staging non observé (pas d'accès, pas de requête distante) ; flags lus dans le code et `product-gates.json`, pas dans les `.env`                                                  |
| C — Stratégie produit              | Terminé | `11-OPPORTUNITIES.md`, `12-ARCHITECTURE-READINESS.md`, `13-UX-INTEGRATION.md`, `14-ROADMAP.md`                                            | `docs/design/03-UX-PRINCIPLES.md`, `docs/design/07-AGENT-DESIGN-RULES.md`, `_layout-client.tsx`, pages `/dashboard`, `/dashboard/calls`, `/dashboard/marketing/fill-service`, `/dashboard/copilot/quality`, `/dashboard/briefing`, `/dashboard/floor-plan`                                                                       | Maquettes interdites par la mission ; aucune vérification visuelle des écrans                                                                                                                  |
| D — Consolidation                  | Terminé | `00-EXECUTIVE-SUMMARY.md`, `15-EVIDENCE-AND-LIMITATIONS.md` + ce fichier                                                                  | Vérification croisée des affirmations et des renvois de fichiers                                                                                                                                                                                                                                                                 | Les points non vérifiables sont listés dans `15-EVIDENCE-AND-LIMITATIONS.md`                                                                                                                   |

## Vérifications exécutées

- Lecture statique : schéma Prisma (`packages/database/prisma/schema.prisma`, 3 214 lignes), routes, services, workers, outbox, entitlements, manifeste `docs/release/product-gates.json`.
- Tests locaux isolés (Vitest, sans réseau ni base) :
  - `companion` : 5 fichiers, 65 tests passés.
  - `floor-plan` (Copilot, simulation, impact retard, prévision de durée) : 4 fichiers, 28 tests passés.
  - `calls` (insights, routes, périodes) : 3 fichiers, 41 tests passés.
  - `marketing` (fill-service, prévision, suggestions, ciblage) : 4 fichiers, 73 tests passés.
  - `reservations` (modification) + `floor-plan` (placement virtuel, disponibilité) : 3 fichiers, 64 tests passés.
  - Total : 19 fichiers, 271 tests réussis, 0 échec.

## Principales découvertes (résumé)

1. Le socle « intelligent » existant est majoritairement **déterministe** : disponibilité capacité-aware, allocation best-fit, Service Copilot (5 règles + prévision de durée), remplissage de service (prévision médiane + audience par paliers), finalisation d'appel, cycle de vie client. Ce socle est testé et intégré.
2. Companion est aujourd'hui un **analyste en lecture seule** : 8 outils, 4 sources agrégées, aucun outil d'écriture, aucun contexte d'écran, pas de mémoire persistante, 100 messages/jour/restaurant. Il ne peut pas exécuter, annuler, ni reprendre une tâche.
3. Il existe déjà **quatre embryons de centre de décisions** non unifiés : recommandations Service Copilot (avec expiration et télémétrie), demandes/messages d'appels (`Message` PENDING/DONE), tâches de récupération réputation, campagnes/relances à valider.
4. La **simulation** existe pour le placement, l'impact d'un retard, la disponibilité (exclusion privée) et la campagne ; elle n'existe pas pour la fermeture d'une zone, les combinaisons de tables (modèle présent mais inutilisé par la disponibilité), une journée complète ou un bilan financier.
5. L'**autopilot** existe pour les notifications et campagnes bornées (confirmation, liste d'attente, récupération d'appel, emails réputation, relances VIP, 3 automations marketing), avec consentement, plafonds et claims. Il manque un registre d'automatisations par établissement, un arrêt d'urgence global, des plafonds de coût par règle et un journal d'actions unifié.
6. L'infrastructure d'événements est **hétérogène** : audit append-only réservation, timeline client, outbox transactionnelle (5 topics consommés), BullMQ et schedulers, télémétrie. Un topic `crm` est écrit sans consommateur connu. Rien ne constitue encore un bus métier général.
7. Risques de confiance mesurés : plusieurs définitions d'indicateurs divergent (Pilotage vs Companion vs Appels ; `isTest` non filtré dans les stats dashboard ; fuseau serveur dans `periodStart`), seuils et probabilités posés à la main, données de démo non représentatives.

## Questions ouvertes

- État réel des flags en production (non lu) : `MARKETING_SENDS_ENABLED`, `EVENING_REPORTS_ENABLED`, `RESERVATION_PAYMENTS_ENABLED`, etc.
- Le topic outbox `crm` (fusion client) a-t-il un consommateur hors dépôt ? Sinon, les événements échouent en livraison.
- Les réservations `isTest` polluent-elles les statistiques de production ?
- Le brief « Ce soir » est-il visible autrement que dans le panneau Companion (masqué pour STAFF/READ_ONLY) ?
- Le parcours Appels en cours de refonte (fichiers non suivis) sera-t-il commité en l'état ?

## Prochaine action

Relire `00-EXECUTIVE-SUMMARY.md` avec Hamza, arbitrer le Top 5 de `14-ROADMAP.md`, puis transformer le chantier retenu en carte Kanban sur le board `suppernote` (assignée à `suppernote-lead`).
