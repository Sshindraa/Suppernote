# Diagnostic — topic outbox `crm` (sans consommateur identifié)

> Diagnostic en lecture seule, réalisé le 2026-12-21 pour une mission indépendante. Aucune émission supprimée, aucun consommateur ajouté, aucune configuration modifiée.

## 1. Producteur

- **Fichier** : `apps/api/src/modules/customers/customer-merge.service.ts` (transaction de fusion, après `CustomerMergeAudit` et `CustomerTimelineEvent` `CUSTOMER_MERGED`).
- **Événement** : `topic: 'crm'`, `eventType: 'CUSTOMER_PROFILES_MERGED'`, `aggregateType: 'customer'`, `aggregateId: targetCustomerId`, `schemaVersion: 1`.
- **Payload** : `{ auditId, targetCustomerId, sourceCustomerIds, summary }` (identifiants et compteurs de fusion issus de l'audit ; pas de nom, téléphone, e-mail).
- **Clé d'idempotence** : `crm:merge:{auditId}`.
- **Mode d'écriture** : `tx.outboxEvent.create({ status: 'PENDING', availableAt: now })` dans la transaction de fusion (pas via `enqueue()` mais même table).
- **Résultat de la fusion** : la fusion elle-même est complète et auditée dans la même transaction ; l'outbox est une intention secondaire.

## 2. Consommateurs internes

Recherche dans tout le dépôt (`apps/`, `packages/`, `scripts/`, `docs/`) :

| Consommateur possible                                         | Résultat                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/shared/queue/workers/outbox-delivery.worker.ts` | Ne gère que `gift-card-delivery`, `usage`, `reservation-confirmation`, `reservation-confirmation-email`, `reputation-feedback-email` ; pour tout autre topic, lève `Unsupported outbox topic: {topic}`.                                                                                        |
| `outbox-dispatcher.worker.ts`                                 | Revendique tous les `OutboxEvent` PENDING (`claimPending`) et les publie dans `outboxDelivery` ; sa liste de rejeu des jobs en échec ne contient que `reservation-confirmation`, `reservation-confirmation-email`, `gift-card-delivery`, `reputation-feedback-email` (pas `crm`, pas `usage`). |
| Autres workers / routes / modules                             | Aucune référence à `OutboxEvent.topic === 'crm'`, `CUSTOMER_PROFILES_MERGED` ou à l'écoute de la table `outbox_events` en dehors des services ci-dessus.                                                                                                                                       |
| Projection CRM                                                | La timeline (`CustomerTimelineEvent` `CUSTOMER_MERGED`) et `CustomerMergeAudit` sont écrites directement dans la transaction ; **elles ne dépendent pas de l'outbox**.                                                                                                                         |

## 3. Indices d'un consommateur externe

- Aucun webhook sortant, endpoint ou abonné documenté pour le topic `crm`.
- L'ADR `docs/architecture/adr-transactional-outbox.md` présente l'outbox comme un socle « réutilisable pour CRM, marketing et POS » mais note que « la purge/rétention et le traitement des mutations CRM restent à brancher sur l'outbox ».
- La roadmap (`docs/roadmap-produit-crm-marketing-199-299.md`, M03) évoque une « projection depuis outbox » encore à venir.
- Aucune trace de configuration distante (aucune inspection prod/staging autorisée dans ce lot).
- **Conclusion** : rien dans le dépôt n'indique un consommateur externe actif ; l'émission paraît anticipation d'un branchement futur (projection CRM ou autre service), pas un flux exploité aujourd'hui.

## 4. Mécanismes de reprise

1. Dispatcher chaque minute : `PENDING → DISPATCHING` (claim `SKIP LOCKED`, lease 5 min), ajout d'un job `outboxDelivery` (`jobId = outbox_delivery_{eventId}`, 5 tentatives, backoff exponentiel 5 s), puis `DISPATCHED`.
2. Worker de livraison : lève une erreur pour le topic `crm` → le job BullMQ consomme ses 5 tentatives puis passe en `failed`.
3. `retryFailedNotifications` ne réalise **pas** ces jobs (`crm` absent de la liste blanche) ; la ligne `OutboxEvent` est déjà `DISPATCHED` (le lease n'est donc pas remis en PENDING par le dispatcher).
4. **Conséquence** : événement marqué dispatché, job en échec définitif en dead-letter BullMQ. Aucune reprojection automatique. Rejeu manuel possible en relisant la ligne `OutboxEvent` (payload `auditId`, etc.) ou en republiant depuis `CustomerMergeAudit` (qui contient déjà les IDs et le résumé de cette fusion) — donc pas de perte de donnée métier, seulement du bruit d'échec et une fausse impression de traitement.

## 5. Conséquences possibles

- **Aucune sur la fusion** : audit, timeline, réservations, identités et préférences sont écrits dans la transaction avant l'outbox ; un échec de livraison ne remet pas en cause la fusion.
- **Bruit opérationnel** : chaque fusion produit un job en échec sur `outboxDelivery` (rétention des jobs en échec, métriques, revue éventuelle).
- **Attente future** : si un consommateur est branché plus tard, les fusions passées ne seront pas rejouées automatiquement ; il faudra un backfill depuis `CustomerMergeAudit` (idempotent via `auditId`).
- **Confusion de contrat** : un topic non supporté échoue à l'exécution au lieu d'être rejeté à l'écriture ; rien n'empêche un autre développeur d'émettre un topic sans consommateur.

## 6. Recommandations pour une mission indépendante (non appliquées ici)

1. **Trancher le besoin** : si aucune histoire produit n'utilise `CUSTOMER_PROFILES_MERGED`, ne plus émettre ce topic (tout en conservant audit + timeline) ; sinon, ajouter un consommateur idempotent (par exemple projection/CRM ou notification interne) et l'inscrire dans la liste de rejeu du dispatcher.
2. **Validation à l'écriture** : constantée partagée des topics supportés (`usage`, `reservation-confirmation`, `reservation-confirmation-email`, `gift-card-delivery`, `reputation-feedback-email`, `crm` si retenu) vérifiée dans `enqueue()`/test, pour qu'un topic inconnu échoue au producteur plutôt qu'en dead-letter.
3. **Observabilité** : compteur d'échecs par topic et alerte si un topic non listé apparaît ; inclure `usage` dans la liste de rejeu si nécessaire (le worker le consomme mais il n'est pas dans la liste blanche actuelle).
4. **Backfill éventuel** : si un consommateur arrive, rejouer `CustomerMergeAudit` par `auditId` avec la clé `crm:merge:{auditId}` (la contrainte unique d'idempotence existe déjà sur l'outbox).
