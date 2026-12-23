# 15 — Preuves, périmètre inspecté et limites

> Date de l'audit : 2026-12-21 (CET). Dépôt : `/Users/hamza/Projects/Suppernote`, branche `wip/connect-19-12`, état de travail (11 fichiers modifiés, 21 non suivis au démarrage, dont la refonte de `/dashboard/calls`). Aucun code applicatif, aucune donnée métier, aucun service distant, aucun flag n'a été modifié.

## 1. Ce qui a été inspecté

### Documentation

- `AGENTS.md`, `docs/PROJECT_MAP.md`, `docs/obsidian/Context.md` (section TODO actifs) et fin de `docs/obsidian/Journal.md`.
- `docs/architecture/queue-runtime-map.md`, `adr-transactional-outbox.md` (autres ADR ciblés : événements, CRM/marketing, réputation, distribution, expériences, loyalty).
- `docs/release/product-gates.json`, `docs/design/03-UX-PRINCIPLES.md`, `docs/design/07-AGENT-DESIGN-RULES.md` (partiellement), `docs/architecture/dashboard.md` (contextuel).

### Code (lecture directe)

- **Companion** : `catalog.ts`, `companion.tools.ts`, `companion.service.ts`, `companion.routes.ts`, `brief.ts`, `tonight.ts`, `query-data.ts`, `explain-change.ts`, `grounding.ts` (référencé), `reference-clock.ts` ; dashboard `CompanionPanel.tsx`, `TonightCard.tsx`, `campaign-draft.ts`, `_layout-client.tsx` (extraits), `role-policy.ts`.
- **Réservations / salle** : `availability-capacity-aware.service.ts`, `unassigned-seating.ts`, `table-allocation.service.ts`, `floor-plan.types.ts`, `floor-plan.routes.ts` (extraits 180–720, 1240–1290), `floor-plan.service.ts` (combinaisons), `service-copilot.service.ts`, `service-copilot-pulse.service.ts`, `service-copilot-simulation.service.ts`, `service-copilot-delay-impact.service.ts`, `service-copilot-delay-recovery.service.ts` (début), `service-copilot-communication.service.ts`, `service-turn-prediction.service.ts`, `reservation-lifecycle.service.ts` (extraits 1–120, 190–300), `reservation-channels.ts`, `reservation-state.ts`, `no-show-policy.ts`, `policies.service.ts`, `audit-log.service.ts`, `waiting-list.service.ts` (début), `reported-delay.ts` (référence).
- **Appels / voix** : `call-insights.ts` (extraits), `call-period.ts`, `call-stats.ts`, `call.routes.ts`, `voice/tool-schemas.ts`, `voice/outcome.ts`, `voice/call-finalization.service.ts`, `voice/conversation-rules.ts`, `voice/stream/structured-turn/schema.ts`, `engine.ts` (grep ciblé), `speculation.ts` (début), `telnyx.pipeline.ts` (extrait 600–720), `customer-voice-profile.ts`, `customer-voice-suggestions.ts` (extraits).
- **CRM / marketing** : `customer-lifecycle.ts`, `customer-service-card.ts`, `customer-voice-profile.ts`, `customer-activity-timeline.ts` (début), `customer-crm.routes.ts` (début), `customer-segment.service.ts` (extraits), `marketing/fill-forecast.ts`, `fill-targeting.ts`, `fill-suggestions.service.ts`, `fill-service.service.ts`, `marketing-automation.service.ts` (extraits), `marketing-campaign.service.ts` / worker (grep), `marketing.routes.ts` (extraits 500–630, grep).
- **Pilotage / analytics** : `dashboard.routes.ts` (complet), `analytics/roi.service.ts`, `analytics/report.service.ts`, `evening-report.worker.ts` (début), `briefing/page.tsx` + `briefing-summary.ts`.
- **Événements / outbox / files** : `outbox.service.ts`, `outbox-dispatcher.worker.ts`, `outbox-delivery.worker.ts`, `schedulers.ts` (grep), `queues.ts` (grep), `queue-runtime-map.md`, `notification-idempotency` (référence), `system-health`/`reconciliation` (référence).
- **Autres domaines** : `reputation.routes.ts` (début), `reputation-email.service.ts` (extraits), `loyalty.routes.ts` (grep), `experience.service.ts` (début), `event.service.ts` (début), `gift-card-recommender.ts`, `gift-card-slots.service.ts` (début), `pos.routes.ts` (grep), `distribution.routes.ts` (début), `imports/column-ai.ts`, `connect.routes.ts` (grep), `entitlements.ts`, `entitlement.service.ts`, `role-policy.ts`, `site-context.ts` (début), `clerk.ts` (début), `env.ts` (extraits flags).
- **Prisma** : `Reservation`, `Customer`, `MarketingCampaign`/automation, `Message`, `CustomerConsent`, enums associés, `TableCombination*`, modèles de tâches.

### Tests exécutés (Vitest local, sans réseau, sans base)

| Fichiers                                                                                                                            | Tests                       | Résultat    |
| ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ----------- |
| `companion/__tests__/{catalog,query-data,explain-change,tonight,brief}`                                                             | 65                          | ✅          |
| `floor-plan/__tests__/{service-copilot-simulation,service-copilot,service-copilot-delay-impact,service-turn-prediction}`            | 28                          | ✅          |
| `calls/__tests__/{call-insights,call-insights.routes,call-period}`                                                                  | 41                          | ✅          |
| `marketing/__tests__/{fill-service.service,fill-forecast,fill-suggestions.service,fill-targeting}`                                  | 73                          | ✅          |
| `reservations/__tests__/reservation-modification` + `floor-plan/__tests__/{unassigned-seating,availability-capacity-aware.service}` | 64                          | ✅          |
| **Total**                                                                                                                           | **271 tests / 19 fichiers** | **0 échec** |

Contexte du dépôt : 535 fichiers de tests API, 162 tests dashboard (comptés). Aucun test n'a été ajouté ou modifié.

## 2. Ce qui n'a pas été vérifié

- **Runtime** : aucune connexion staging/production, aucune exécution de serveur, aucune requête API réelle, aucune vérification des flags effectifs ni des valeurs `.env`.
- **Données** : aucune lecture de base réelle ; les volumes, taux, coûts et taux d'acceptation ne sont pas mesurés. La démo mentionnée dans le journal (2026-12-20) n'a pas été rouverte.
- **UI** : aucun rendu navigateur, aucune vérification visuelle, aucun test dashboard exécuté.
- **Voix** : pipeline non relu intégralement (123 fichiers de tests non exécutés) ; les affirmations sur la voix se fondent sur les schémas, la finalisation, le prompt et le profil client, pas sur une campagne d'appels.
- **Paiements** : flux Stripe (cartes cadeaux, expériences, protection réservation, abonnement) non audités ligne à ligne ; seuls les modèles et routes ont été repérés.
- **Performance** : aucun benchmark, aucune mesure de latence réelle (les temps de 20 s/8 s sont des timeouts configurés).
- **Sécurité** : pas de test d'intrusion, pas de revue exhaustive des tokens/OGN ; seules les règles de rôles et d'accès lisibles dans le code ont été vérifiées.
- **Providers** : comportement Telnyx/OpenRouter/Resend/Stripe non observé.
- **Multi-sites / iOS** : modèle lu, coquille iOS non exécutée.

## 3. Incohérences ou limites de sources rencontrées

| Source                            | Constat                                                                                                                                                                |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `companion.service.ts` en-tête    | Annonce « 4 tours d'outils au plus » ; le code utilise `MAX_TOOL_ROUNDS = 8`. Le commentaire est obsolète ; ce rapport retient 8.                                      |
| `queue-runtime-map.md`            | Daté du 14/09/2026 ; certaines lignes (ex. « tokens dans main.ts ») précèdent les évolutions. Utilisé comme orientation, recoupé avec le code et le journal récent.    |
| `PROJECT_MAP.md`                  | Statut 29/10/2026 ; ne mentionne pas la refonte Appels ni Connect éditeur de décembre. Recoupé avec le code.                                                           |
| Journal 2026-12-20 (audit Appels) | Relève 225 outcomes `MESSAGE` sans `Message` en démo ; confirme la prudence sur les outcomes.                                                                          |
| `product-gates.json`              | `updatedAt` 2026-11-11 ; l'état des portes peut avoir évolué depuis (non vérifié).                                                                                     |
| Fichiers non suivis               | La refonte `/dashboard/calls` (composants + tests) est présente dans le répertoire de travail mais pas commitée ; elle est incluse dans l'audit comme état de travail. |

## 4. Affirmations sensibles et leur niveau de preuve

| Affirmation                                                           | Niveau          | Preuve                                                                                                                        |
| --------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Companion n'a aucun outil d'écriture                                  | Élevé           | `COMPANION_TOOLS` (8 outils) et `runCompanionTool` (switch)                                                                   |
| Companion n'a pas de contexte d'écran                                 | Élevé           | `CompanionPanel` sans props de contexte ; `ChatBodySchema` sans champ contexte                                                |
| Les combinaisons de tables ne sont pas utilisées par la disponibilité | Élevé           | Commentaire explicite `availability-capacity-aware.service.ts:150` + absence dans `table-allocation.service.ts`               |
| Les stats dashboard ne filtrent pas `isTest`                          | Élevé (lecture) | `computeDashboardStats`, `computeEmptySlots`, `computeNoShowStats`, `computeRoi` sans `isTest`                                |
| Topic outbox `crm` sans consommateur                                  | Élevé (lecture) | Émission `customer-merge.service.ts:1568` ; `outbox-delivery.worker.ts` ne gère que 4 topics + `usage` ; aucun autres `'crm'` |
| Le Copilot n'a pas d'action « récupération d'annulation »             | Élevé           | 5 types dans `service-copilot.service.ts` ; fenêtre 30 min pour l'attente                                                     |
| Le brief « Ce soir » est masqué aux STAFF/READ_ONLY                   | Élevé           | `DIRECTION_ONLY_RULES` `/companion` ; `_layout-client.tsx:193`                                                                |
| Les tests copilot/companion passent                                   | Vérifié         | 271 tests locaux exécutés                                                                                                     |
| Le remplissage est en attente d'activation                            | Moyen           | Flags par défaut `false` dans `env.ts` ; état prod non lu                                                                     |
| La voix reconnaît un client par son numéro                            | Élevé (code)    | `CustomerService.lookupOrCreate(payload.from)` + `withVoiceProfile` ; fiabilité terrain non testée                            |

## 5. Questions ouvertes pour Hamza / l'équipe

1. Quels flags sont réellement actifs en production (envois marketing, rapports du soir, paiements, WhatsApp, enregistrement) ?
2. Le topic outbox `crm` a-t-il un consommateur hors dépôt (service séparé) ?
3. `TEST_BOOKING_ENABLED` est-il utilisé en production, et des réservations `isTest` existent-elles ?
4. Le brief « Ce soir » doit-il être visible par les rôles STAFF (version salle sans données sensibles) ?
5. La refonte `/dashboard/calls` (demandes, performance) est-elle la cible validée ?
6. Souhaite-t-on ouvrir Companion à MANAGER uniquement ou à tout rôle non-STAFF, avec des actions limitées ?
7. Quels sont les volumes réels de messages PENDING, de no-shows, de campagnes, pour calibrer le centre de décisions ?

## 6. Reproductibilité

Depuis `apps/api` :

```zsh
npx vitest run src/modules/companion/__tests__/catalog.test.ts \
  src/modules/companion/__tests__/query-data.test.ts \
  src/modules/companion/__tests__/explain-change.test.ts \
  src/modules/companion/__tests__/tonight.test.ts \
  src/modules/companion/__tests__/brief.test.ts
```

(et de façon similaire pour les 4 autres lots listés au §1). Les tests n'utilisent ni réseau ni base ; ils n'ont eu aucun effet externe.
