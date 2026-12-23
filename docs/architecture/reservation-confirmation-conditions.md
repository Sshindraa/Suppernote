# Conditions de confirmation d'une réservation — validation humaine × empreinte bancaire

> Correctif P0 métier livré le 2026-12-21 (branche locale `wip/connect-19-12`, sans commit).
> Aucune migration de schéma, aucun changement cassant d'API, aucune refonte graphique.
> Les évolutions publiques sont additives (`customerStatus`, `status: 'awaiting_validation'`,
> `confirmationRequirements`). Aucune donnée bancaire sensible (identifiant Stripe, marque,
> last4, montant) n'est exposée dans l'UI, les logs ou les décisions.

## 1. Résumé

Une réservation ne devient `CONFIRMED` que lorsque **toutes** ses conditions obligatoires
sont satisfaites :

1. si une validation humaine est requise à la création → seule une confirmation manuelle
   (dashboard/API/équipe) peut confirmer ;
2. si une empreinte bancaire `CARD_GUARANTEE` est obligatoire → elle doit être enregistrée
   (`AUTHORIZED` ou `CAPTURED`) avant toute confirmation.

Le webhook de paiement ne contourne plus jamais une validation humaine et la confirmation
manuelle est refusée (`409 GUARANTEE_PENDING`) tant qu'une empreinte obligatoire est attendue.
Après enregistrement de l'empreinte, une réservation qui exige encore une validation humaine
reste `PENDING` et devient actionnable au centre de décisions (exactement une décision).

## 2. Anomalies confirmées avant correctif

| #   | Constat avant correctif                                                                                                                                                | Preuve (avant)                                                                               | Impact                                                                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1   | L'audit `reservation_created` du service agentique n'écrivait pas `awaitingCardGuarantee`                                                                              | `agentic-reservations/core/reservation.service.ts` (audit : `requiresManualValidation` seul) | Condition d'empreinte non démontrable pour le centre de décisions et le garde-fou        |
| 2   | Le webhook `AUTHORIZED`/`CAPTURED` appelait `transitionInTransaction(PENDING → CONFIRMED)` sans lire l'audit de création                                               | `reservation-payments/reservation-payment.service.ts`                                        | Une empreinte ou un acompte confirmait une demande exigeant une validation humaine       |
| 3   | La confirmation manuelle (`PATCH /reservations/:id {status:'CONFIRMED'}`) passait par le lifecycle sans contrôle d'empreinte                                           | `reservations/reservation.service.ts` → `ReservationLifecycleService`                        | Une réservation pouvait passer `CONFIRMED` pendant que l'empreinte était encore attendue |
| 4   | Le centre de décisions excluait toute réservation en double condition                                                                                                  | `decisions/decision.service.ts`                                                              | Aucune action « À valider » n'apparaissait après enregistrement de l'empreinte           |
| 5   | Une empreinte `EXPIRED`/`FAILED`/`CANCELLED` (aucun paiement « ouvert ») pouvait être lue comme satisfaite                                                             | `decision.service.ts` (`isOpenPayment`)                                                      | Risque de confirmation ou de décision indue                                              |
| 6   | `publicCardGuaranteeStatus` renvoyait `confirmed` dès que la carte était enregistrée, même si la réservation restait `PENDING`                                         | `reservation-guarantee.public.ts`, page `/garantie`                                          | Le client lisait « Votre réservation est confirmée » avant la validation du restaurant   |
| 7   | L'UI dashboard proposait « Confirmer » sans expliquer l'attente d'empreinte ; le formulaire réservation affichait « La réservation reste confirmée » pour un `PENDING` | `dashboard/reservations/page.tsx`, `features/card-guarantee/reservation-card-guarantee.tsx`  | Confirmation impossible à comprendre, voire message contraire au statut réel             |

## 3. Source de vérité (aucune migration de schéma)

Module central : `apps/api/src/modules/reservations/reservation-confirmation-conditions.ts`.

- **Validation manuelle exigée** = audit `reservation_created.metadata.requiresManualValidation === true`
  (politique **à la création**). La configuration actuelle du restaurant n'est jamais consultée.
- **Empreinte obligatoire** = audit `reservation_created.metadata.awaitingCardGuarantee === true`
  **ou** existence d'au moins une ligne `ReservationPayment` de type `CARD_GUARANTEE`
  (`policySnapshot.type` sinon relation `policy.type`) — fallback historique.
- **Empreinte satisfaite** = au moins une ligne `CARD_GUARANTEE` `AUTHORIZED` ou `CAPTURED`.
  `REQUIRES_PAYMENT_METHOD`, `REQUIRES_ACTION`, `FAILED`, `CANCELLED`, `EXPIRED`,
  `REFUNDED`/`PARTIALLY_REFUNDED` ne sont **jamais** satisfaites.
- **Empreinte attendue / bloquante** (`awaitingGuarantee`) = `requiresCardGuarantee && !guaranteeSatisfied` :
  ligne `CARD_GUARANTEE` `REQUIRES_PAYMENT_METHOD`/`REQUIRES_ACTION` (même expirée), `FAILED`,
  `EXPIRED`, `CANCELLED` (ou `REFUNDED`), ou obligation d'audit `awaitingCardGuarantee=true`
  sans ligne satisfaite. Une ligne `CARD_GUARANTEE` suffit à démontrer l'obligation même quand
  l'audit historique ne porte pas la clé `awaitingCardGuarantee`.
- Les lignes d'un autre type (`DEPOSIT`, `PREPAYMENT`, etc.) sont ignorées pour l'empreinte.

Fonctions exportées : `resolveConfirmationConditions` (pur, testable),
`loadConfirmationConditions` (lecture transactionnelle scopée `restaurantId`),
`loadConfirmationConditionsForReservations` (version par lot bornée pour listes),
`publicCustomerStatus`, `confirmationRequirementsOf`.

Écriture à la création : le service agentique écrit désormais
`awaitingCardGuarantee: Boolean(input.awaitingCardGuarantee) && !input.isTest` dans l'audit
`reservation_created` (le service legacy l'écrivait déjà). Aucun autre créateur de réservation
n'est concerné.

## 4. Matrice des conditions de confirmation

| Cas                                                                                                              | Création               | Webhook paiement                                                                                | Confirmation manuelle                                         | Centre de décisions                                                                                                           | Statut public                                     |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Aucun prérequis                                                                                                  | `CONFIRMED` (inchangé) | sans objet                                                                                      | inchangée                                                     | aucune                                                                                                                        | `CONFIRMED`                                       |
| Validation manuelle seule                                                                                        | `PENDING`              | **aucun** type de paiement ne confirme (règle A)                                                | autorisée, une seule fois                                     | 1 décision `reservations:manual_validation:{id}`                                                                              | `AWAITING_RESTAURANT_VALIDATION` puis `CONFIRMED` |
| Empreinte seule                                                                                                  | `PENDING`              | `CARD_GUARANTEE` `AUTHORIZED`/`CAPTURED` → `CONFIRMED` automatique                              | **409 `GUARANTEE_PENDING`** avant empreinte ; autorisée après | aucune                                                                                                                        | `AWAITING_CARD_GUARANTEE` puis `CONFIRMED`        |
| Double condition — avant empreinte                                                                               | `PENDING`              | no-op non muté (`AWAITING_CARD_GUARANTEE` ou `AWAITING_MANUAL_VALIDATION`), aucune notification | **409 `GUARANTEE_PENDING`**, aucune écriture                  | 0 décision                                                                                                                    | `AWAITING_CARD_GUARANTEE`                         |
| Double condition — empreinte `AUTHORIZED`/`CAPTURED`                                                             | reste `PENDING`        | no-op non muté (`AWAITING_MANUAL_VALIDATION`)                                                   | autorisée → `CONFIRMED`, une seule notification               | **exactement 1** décision, `context.guaranteeSatisfied: true`, raison « Empreinte enregistrée, validation humaine attendue. » | `AWAITING_RESTAURANT_VALIDATION` puis `CONFIRMED` |
| Empreinte `FAILED`/`EXPIRED`/`CANCELLED` (obligation démontrée ou ligne `CARD_GUARANTEE`, même sans clé d'audit) | `PENDING`              | no-op (jamais confirmé)                                                                         | **409 `GUARANTEE_PENDING`** (jamais assimilée à satisfaite)   | 0 décision                                                                                                                    | `AWAITING_CARD_GUARANTEE`                         |
| Acompte `DEPOSIT` / prépaiement `PREPAYMENT` avec validation manuelle                                            | `PENDING`              | **ne confirme pas** (règle A)                                                                   | comportement existant conservé (hors règle B)                 | selon validation seule                                                                                                        | `AWAITING_RESTAURANT_VALIDATION`                  |
| Acompte / prépaiement sans validation manuelle                                                                   | `PENDING`              | confirmation automatique existante conservée                                                    | inchangée                                                     | aucune                                                                                                                        | `CONFIRMED` après paiement                        |

**Règle A** : si `requiresManualValidation=true`, aucun webhook de paiement n'effectue
`PENDING → CONFIRMED` (empreinte, acompte, prépaiement, autre).

**Règle B** : le blocage `409` de la confirmation manuelle ne s'applique qu'à l'empreinte
`CARD_GUARANTEE` attendue. Les acomptes/prépaiements conservent la confirmation manuelle
existante ; ce choix est volontaire et documenté ici.

## 5. Transitions avant / après

| Transition                                                      | Avant                                            | Après                                                                                                           |
| --------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Création avec validation manuelle et/ou empreinte               | `PENDING`, audit `requiresManualValidation` seul | `PENDING`, audit `requiresManualValidation` + `awaitingCardGuarantee`                                           |
| `PENDING → CONFIRMED` par le webhook (empreinte ou acompte)     | toujours confirmé                                | no-op non muté si validation humaine requise ou empreinte attendue ; confirmé sinon                             |
| `PENDING → CONFIRMED` manuelle (dashboard/API)                  | toujours acceptée                                | `409 GUARANTEE_PENDING` tant qu'une empreinte `CARD_GUARANTEE` est attendue ; acceptée sinon                    |
| `PENDING → CONFIRMED` après empreinte + validation requise      | déjà `CONFIRMED` par le webhook                  | reste `PENDING` (webhook no-op), puis confirmée manuellement                                                    |
| `PENDING → EXPIRED` (worker d'expiration)                       | expire si `PENDING`                              | inchangé ; la ligne `CARD_GUARANTEE` passe `EXPIRED` et n'est jamais satisfaite                                 |
| `CANCELLED`/`EXPIRED`/`FAILED` → `CONFIRMED` (événement tardif) | refusé par la state machine                      | inchangé : jamais réactivé ; webhook acquitté en 2xx ; `PATCH /reservations/:id` → `409` explicite (jamais 500) |

## 6. Garde-fou centralisé

`ReservationLifecycleService.transitionInTransaction`
(`apps/api/src/modules/reservations/reservation-lifecycle.service.ts`), sous le verrou
`FOR UPDATE` existant, pour toute transition `PENDING → CONFIRMED` :

1. charge les conditions dans la transaction (`loadConfirmationConditions`, scopée
   `restaurantId`) ;
2. option `confirmationAuthority?: 'manual' | 'payment' | 'system'` (défaut `manual`) ;
3. si `awaitingGuarantee` :
   - `payment` → retour non muté `confirmationBlocked: 'AWAITING_CARD_GUARANTEE'` ;
   - `manual`/`system` → `ReservationConfirmationBlockedError`
     (`code: 'GUARANTEE_PENDING'`, `statusCode: 409`, message français sans jargon bancaire) ;
4. sinon si `authority === 'payment'` et `requiresManualValidation` → retour non muté
   `confirmationBlocked: 'AWAITING_MANUAL_VALIDATION'` ;
5. sinon transition normale (audit, capacité, notification existants).

Le webhook (`applyReservationPaymentProviderEvent`) passe `confirmationAuthority: 'payment'` et
n'appelle `finalizeTransition` que si `lifecycle.mutated === true` : aucune notification ni
outbox en cas de no-op. Le résultat interne est additif
(`confirmationBlocked?: 'AWAITING_CARD_GUARANTEE' | 'AWAITING_MANUAL_VALIDATION'`,
`reservationConfirmed: false`), sans casser les appelants. Les événements dupliqués
(`providerEventId`), obsolètes (`occurredAt`) ou dont la transition de paiement est invalide
sont acquittés en 2xx (`duplicate`/`stale`/`rejected`), sans écriture ni réactivation.

`PATCH /reservations/:id` (`reservation.routes.ts`) mappe
`ReservationConfirmationBlockedError` vers `409 { error, code: 'GUARANTEE_PENDING' }` puis
`InvalidStateTransitionError`/`InvalidStateInvariantError` vers `409 { error }` explicite (sans
5xx), après les contrôles d'autorisation existants (`requireOrg`, permissions). Les autres chemins de
confirmation (Salle/Copilot, mise à jour de réservation, confirmation client) passent par le
même gateway ou n'écrivent pas `PENDING → CONFIRMED` directement.

## 7. Centre de décisions V1

`apps/api/src/modules/decisions/decision.service.ts` utilise le résolveur central (jamais la
politique actuelle) :

- `requiresManualValidation=false` → aucune décision, quel que soit l'état de l'empreinte ;
- `requiresManualValidation=true` avec `requiresCardGuarantee=true` :
  - empreinte attendue, `FAILED`, `EXPIRED` ou `CANCELLED` → aucune décision ;
  - empreinte satisfaite → exactement une décision `reservations:manual_validation:{id}`,
    action `PATCH /reservations/{id} {status:'CONFIRMED'}` et lien profond existant
    `/dashboard/reservations?reservation={id}&date={AAAA-MM-JJ}` ; contexte additif
    `guaranteeSatisfied: true` ;
- `requiresManualValidation=true` sans empreinte → décision existante inchangée
  (`context.awaitingCardGuarantee: false`) ;
- `CONFIRMED`, `CANCELLED`, `EXPIRED`, etc. → aucune décision résiduelle ;
- audit absent/illisible → aucune validation manuelle inventée (exclu).

## 8. Impacts par canal et cohérence client

| Canal / surface                                               | Évolution additive                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Connect création / rejeu idempotent                           | `customerStatus` ajouté ; `status` peut valoir `awaiting_validation` quand la réservation reste `PENDING`                                                                                                                                                          |
| Page/API publique garantie (`/public/r/:slug/card-guarantee`) | `status` étendu avec `awaiting_validation` ; `customerStatus` ajouté ; une carte enregistrée avec réservation `PENDING` n'est plus présentée « confirmée »                                                                                                         |
| Page `/garantie` (dashboard)                                  | état `awaiting_validation` → « Votre carte a bien été enregistrée. Votre demande est en attente de validation par le restaurant. »                                                                                                                                 |
| Widget (Connect + widget embarqué)                            | `status: 'awaiting_validation'` → « Votre demande est en attente de validation par le restaurant. »                                                                                                                                                                |
| Page de gestion `/r`                                          | libellés `AWAITING_CARD_GUARANTEE` (« Empreinte bancaire attendue ») et `AWAITING_RESTAURANT_VALIDATION` (« En attente de validation par le restaurant ») via `customerStatus`                                                                                     |
| MCP (`get_reservation_status`)                                | `customerStatus` additif (schéma de sortie étendu, optionnel)                                                                                                                                                                                                      |
| Voix                                                          | le service legacy utilisé par la voix ne combine pas validation manuelle et empreinte ; le fait « confirmée dès la carte enregistrée » reste exact pour ce chemin                                                                                                  |
| SMS                                                           | lien d'empreinte et expiration inchangés ; le SMS de confirmation post-empreinte n'est mis en file que si le webhook a réellement confirmé                                                                                                                         |
| Dashboard Réservations                                        | `confirmationRequirements` exposé par lot sur la liste (`requiresManualValidation`, `requiresCardGuarantee`, `guaranteeState`) ; bouton « Empreinte attendue » désactivé, puis « À valider » ; détail de fiche ; toast `GUARANTEE_PENDING` propre si contournement |
| Fiche réservation — empreinte                                 | message corrigé : pour un `PENDING`, « La réservation ne sera confirmée qu'après l'enregistrement de l'empreinte. » (plus de « reste confirmée »)                                                                                                                  |
| Salle / Service Copilot                                       | continue de lire `state` ; aucune écriture `CONFIRMED` directe hors gateway                                                                                                                                                                                        |
| E-mails / outbox / notifications                              | aucune confirmation émise tant que `state !== CONFIRMED` ; une seule notification sur mutation réelle (`mutated === true`)                                                                                                                                         |

Projection publique : `publicCustomerStatus(state, conditions)` renvoie
`AWAITING_CARD_GUARANTEE` | `AWAITING_RESTAURANT_VALIDATION` | `CONFIRMED` | `CANCELLED` |
`EXPIRED` | `FAILED` | `SEATED` | `HONORED` | `NO_SHOW`, et ne renvoie jamais `CONFIRMED`
pour une réservation `PENDING`.

## 9. Capacité, expiration et invariants

- `ACTIVE_RESERVATION_STATES = ['PENDING', 'CONFIRMED', 'SEATED']` : `PENDING` tient la
  capacité pendant l'attente d'empreinte puis pendant l'attente de validation humaine (pas de
  double allocation).
- L'expiration (`expireReservationPayments`) ne s'applique qu'à une empreinte ouverte non
  enregistrée (`PENDING → EXPIRED`, `onlyIfFromState: 'PENDING'`) ; le SMS « expiré » n'est
  émis que si la mutation a eu lieu. Une fois l'empreinte satisfaite et la validation humaine
  en attente, **aucun délai de refus automatique n'est inventé** (arbitrage résiduel).
- Annulation (restaurant ou client), refus et expiration réutilisent les mécanismes existants
  de libération (`releaseCardGuaranteeOnCancel`, `cleanUpCancelledCardGuarantee`,
  `auditConsumedHoldRelease`, invalidation de disponibilité). Aucun prélèvement ni
  remboursement automatique nouveau.
- Un événement tardif ne réactive jamais une réservation `CANCELLED`/`EXPIRED`/`FAILED`.

## 10. Demandes historiques ambiguës

| Situation                                                              | Traitement                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Audit `reservation_created` absent ou illisible                        | aucune validation manuelle inventée : exclue du centre de décisions, pas de 409 fondé sur la validation                                                                                                                                                                          |
| Pas de clé `awaitingCardGuarantee` mais ligne `CARD_GUARANTEE`         | fallback : `requiresCardGuarantee=true` (type lu dans `policySnapshot` ou `policy.type`)                                                                                                                                                                                         |
| `awaitingCardGuarantee=true` sans ligne de paiement                    | empreinte requise non satisfaite : `awaitingGuarantee=true`, confirmation manuelle bloquée, aucune expiration inventée, aucune décision                                                                                                                                          |
| Ligne `CARD_GUARANTEE` `FAILED`/`EXPIRED`/`CANCELLED` sans clé d'audit | jamais satisfaite ; `guaranteeState` explicite ; l'existence de la ligne démontre l'obligation (`requiresCardGuarantee=true`) → `awaitingGuarantee=true`, confirmation manuelle `409 GUARANTEE_PENDING`, webhook no-op, aucune décision, statut public `AWAITING_CARD_GUARANTEE` |
| Plusieurs paiements, dont un `AUTHORIZED`/`CAPTURED`                   | empreinte satisfaite dès qu'au moins une ligne `CARD_GUARANTEE` est `AUTHORIZED`/`CAPTURED`                                                                                                                                                                                      |
| Lignes `DEPOSIT`/`PREPAYMENT` seules                                   | ignorées pour l'empreinte                                                                                                                                                                                                                                                        |

## 11. Tests et résultats

### Matrice → tests

| Exigence                                                                                                                                                                                                                                         | Test(s)                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Résolveur : aucun prérequis, validation seule, empreinte seule, double condition avant/après empreinte, expiration par le temps, obligation d'audit sans ligne, fallback historique, lignes hors empreinte, audit illisible, projection publique | `reservations/__tests__/reservation-confirmation-conditions.test.ts`                                                                             |
| Lecture scopée `restaurantId` (audit + paiements)                                                                                                                                                                                                | idem, « lecture scopée restaurant »                                                                                                              |
| 409 avant empreinte, aucune mutation/notification                                                                                                                                                                                                | `reservations/__tests__/reservation-lifecycle.service.test.ts`                                                                                   |
| Empreinte expirée/échouée/annulée → toujours 409, jamais satisfaite                                                                                                                                                                              | idem                                                                                                                                             |
| Confirmation manuelle après empreinte + double clic idempotent (une seule notification)                                                                                                                                                          | idem                                                                                                                                             |
| Webhook ne franchit jamais une validation humaine requise                                                                                                                                                                                        | idem + `reservation-payments/__tests__/reservation-payment.service.test.ts` (non-régression)                                                     |
| Webhook confirme automatiquement une empreinte seule                                                                                                                                                                                             | `reservation-payment.service.test.ts` (cas symétrique) + lifecycle                                                                               |
| Webhook n'agit pas tant que l'empreinte est attendue                                                                                                                                                                                             | lifecycle                                                                                                                                        |
| Webhook dupliqué (idempotence `providerEventId`)                                                                                                                                                                                                 | `reservation-guarantee.webhook.test.ts`                                                                                                          |
| Webhook tardif après expiration → 2xx, aucune réactivation                                                                                                                                                                                       | `reservation-guarantee.webhook.test.ts`                                                                                                          |
| Expiration d'empreinte (worker)                                                                                                                                                                                                                  | `reservation-guarantee.service.test.ts`, `reservation-confirmation-conditions.test.ts`                                                           |
| Mapping HTTP `409 GUARANTEE_PENDING` après autorisation, sans donnée bancaire                                                                                                                                                                    | `reservations/__tests__/reservation.routes.test.ts`                                                                                              |
| Décisions : validation seule = 1 ; empreinte seule = 0 ; double condition ouverte = 0 ; satisfaite = 1 ; `FAILED`/`EXPIRED`/`CANCELLED` = 0 ; politique de création vs actuelle ; isolation restaurant ; permissions                             | `decisions/__tests__/decision.service.test.ts`, `decision.routes.test.ts`                                                                        |
| `confirmationRequirements` additif sur la liste réservations                                                                                                                                                                                     | `reservations/__tests__/findByRestaurant.test.ts`                                                                                                |
| Statut public de l'empreinte (`awaiting_validation`, carte enregistrée ≠ confirmée)                                                                                                                                                              | `reservation-payments/__tests__/reservation-guarantee.public.test.ts`, `connect/__tests__/card-guarantee.routes.test.ts`                         |
| Page `/garantie` : carte enregistrée + validation attendue, jamais « confirmée »                                                                                                                                                                 | `apps/dashboard/src/app/garantie/card-guarantee-view.test.tsx`                                                                                   |
| Dashboard Réservations : « Empreinte attendue » désactivé, « À valider », toast 409                                                                                                                                                              | `apps/dashboard/src/app/dashboard/reservations/page.test.tsx`                                                                                    |
| Page de gestion `/r` : attente d'empreinte / validation distinctes                                                                                                                                                                               | `apps/dashboard/src/app/r/page.test.tsx`                                                                                                         |
| Fiche réservation : plus de « reste confirmée » pour un `PENDING`                                                                                                                                                                                | `apps/dashboard/src/features/card-guarantee/card-guarantee.test.tsx`                                                                             |
| `findDaySnapshot` (retards annoncés) non régressé par la lecture des conditions                                                                                                                                                                  | `reservations/__tests__/reservation.service.test.ts`                                                                                             |
| D1 : empreinte `FAILED`/`EXPIRED`/`CANCELLED` sans clé d'audit → `awaitingGuarantee: true`, statut public `AWAITING_CARD_GUARANTEE`, 409 `GUARANTEE_PENDING` manuel, webhook no-op, 0 décision, `confirmationRequirements` Salle                 | `reservation-confirmation-conditions.test.ts`, `reservation-lifecycle.service.test.ts`, `decision.service.test.ts`, `floor-plan.service.test.ts` |
| D2 : `PATCH CONFIRMED` sur réservation `EXPIRED` → 409 explicite, jamais 5xx                                                                                                                                                                     | `reservation.routes.test.ts`                                                                                                                     |

### Commandes et résultats réels

- Tests API ciblés D1/D2 (5 fichiers : conditions, lifecycle, routes, décisions, floor-plan) :
  `pnpm exec vitest run …` → **5 fichiers, 153 tests passés**.
- Suites API élargies (`reservations`, `reservation-payments`, `decisions`, `connect`,
  `floor-plan`, `agentic-reservations`) : **104 fichiers passés, 1 371 tests passés**
  (6 fichiers / 65 tests d'intégration opt-in ignorés).
- Typecheck API (`pnpm --filter @suppernote/api typecheck`) : OK.
- Build API (`pnpm --filter @suppernote/api build`, `tsc`) : OK.
- ESLint ciblé API sur les fichiers touchés : 0 problème. Prettier : OK.
- Correctif D1/D2 du 2026-12-21 : `awaitingGuarantee = requiresCardGuarantee && !guaranteeSatisfied`
  (FAILED/EXPIRED/CANCELLED sans clé d'audit bloquants) ; `PATCH` mappe
  `InvalidStateTransitionError`/`InvalidStateInvariantError` en `409` explicite (EXPIRED → jamais 500).
- Résultats de la livraison précédente conservés ci-dessus pour l'historique (11 fichiers /
  187 tests, 104 fichiers / 1 361 tests, dashboard 4 fichiers / 98 tests, builds API/dashboard).
- Tests dashboard ciblés (`/r`, garantie, réservations, fiche empreinte) : **4 fichiers,
  98 tests passés**.
- `pnpm typecheck` : API OK, dashboard OK (0 erreur).
- `pnpm build` API (`tsc`) : OK.
- `pnpm build` dashboard : OK dans un `NEXT_DIST_DIR` isolé (`.next-build-check`, supprimé
  après vérification) pour préserver le serveur dev local sur `:3000`.
- ESLint ciblé : API 0 problème ; dashboard 0 erreur (12 avertissements préexistants
  `react-hooks/purity` sur des appels `Date.now()` de rendu, non introduits par ce lot).
- Aucun appel Stripe/SMS/e-mail/téléphone réel ; données synthétiques et doubles fournisseur
  uniquement. Vérifications UI : **fixtures et tests de composants uniquement** (états modifiés
  rejoués avec des données synthétiques) ; aucune **capture réelle** d'écran n'a été produite
  dans ce lot (pages dashboard locales derrière Clerk, sans identifiant de test). Une capture
  réelle ajoutée ultérieurement doit être nommée comme capture réelle et rester distincte des
  fixtures.

## 12. Limites et arbitrages résiduels

- **Pas de délai de refus automatique d'une validation humaine** : une demande validée par
  empreinte reste `PENDING` et bloque la capacité jusqu'à décision de l'équipe ou annulation.
  Aucun délai arbitraire n'a été inventé ; arbitrage produit ultérieur attendu.
- **Acomptes/prépaiements hors règle B** : la confirmation manuelle reste possible pendant
  l'attente d'un acompte/prépaiement (comportement existant conservé). La règle A empêche en
  revanche tout webhook de confirmer quand une validation humaine est requise.
- **Demande historique sans clé `awaitingCardGuarantee`** dont la ligne `CARD_GUARANTEE` est
  `FAILED`/`EXPIRED`/`CANCELLED` : corrigée (D1) — la ligne démontre l'obligation, donc
  `awaitingGuarantee=true`, 409 `GUARANTEE_PENDING`, statut public `AWAITING_CARD_GUARANTEE` et
  aucune décision. La confirmation manuelle n'est plus possible tant que l'empreinte n'est pas
  `AUTHORIZED`/`CAPTURED`.
- **Création legacy** (`ReservationsService.create` avec `cardGuarantee`, utilisée par la
  voix) : écrit `awaitingCardGuarantee: true` mais ne porte pas de validation manuelle ; son
  parcours « confirmée dès la carte enregistrée » reste donc exact.
- **`status` reste une projection lossy** de `state` (`PENDING/CONFIRMED`) pour compatibilité ;
  les projections publiques et décisions ajoutées lisent `state` et les conditions. Les
  lecteurs legacy restants hors périmètre n'ont pas été migrés.
- Vérifications UI distinguées explicitement (mise à jour 2026-12-21) : **captures réelles** —
  aucune dans ce lot (l'environnement local Clerk ne permet pas d'atteindre les pages) ;
  **fixtures** — tests de composants sur données synthétiques couvrant les états modifiés. Une
  capture réelle ultérieure ne remplace pas les fixtures et doit être étiquetée « capture
  réelle ».
