# Centre de décisions — V1 (agrégation en lecture)

> Lot 1A. Aucune table, aucune écriture, aucune interface. Les endpoints sont additifs et servent un compteur et une liste cohérents, indépendants des filtres temporels de Pilotage et d'Appels.

## 1. Architecture retenue

```text
GET /decisions/summary ─┐
GET /decisions         ─┴─► decision.service.ts
                              ├─ calls        : Message (PENDING)                      → ACTION_REQUIRED
                              ├─ reservations : Reservation PENDING + audit + paiements → ACTION_REQUIRED
                              ├─ reputation   : ReputationRecoveryTask                 → ACTION_REQUIRED
                              ├─ marketing    : MarketingCampaign READY manuelle       → ACTION_REQUIRED
                              └─ floor_plan   : Service Copilot
                                   ├─ getActionableRecommendations (retard, retard annoncé) → ACTION_REQUIRED
                                   └─ getRecommendations (extrait top 3)                    → SUGGESTION
```

- **Fichiers** : `apps/api/src/modules/decisions/{decision.types.ts, decision.service.ts, decision.routes.ts}`, enregistrés dans `main.ts`. Ajout de `floor-plan/service-copilot.service.ts` : méthode `getActionableRecommendations()` (sous-ensemble non plafonné, sans calcul de tables/file d'attente/rééquilibrage).
- **Lecture seule** : chaque requête relit les sources ; aucune matérialisation, aucun cache, aucune table `Decision`. Une résolution dans le domaine d'origine (PATCH message, transition de réservation, tâche réputation, campagne planifiée/annulée) disparaît à la lecture suivante.
- **Parallélisme** : les 5 sources sont interrogées en parallèle ; chaque source fait un nombre borné de requêtes (pas de N+1 par élément). Les recommandations Copilot coûteuses (`getRecommendations`, prévision de durée) ne sont **jamais** appelées pour `/decisions/summary` ni pour la liste `ACTION_REQUIRED` ; seule la liste `SUGGESTION` les demande.
- **Contrat** : `decision.types.ts` — `Decision`, `DecisionAction`, `DecisionContext` (scalaire uniquement), `DecisionSummary`, `DecisionList`, `DecisionSourceStatus`.
- **Tri / curseur** : ordre déterministe `catégorie (ACTION_REQUIRED → SUGGESTION → INFORMATION)` puis `priorité (critical → high → medium → low)` puis `dueAt` croissant (nuls en dernier), `createdAt` croissant, `id` croissant. Curseur opaque base64url encodant ce tuple ; un élément résolu entre deux pages ne décale pas la suite.

## 2. Sources de vérité et règles d'inclusion / exclusion

Matrice complète :

| Source                             | Source de vérité                                                                  | Prérequis                                                           | Inclusion (`ACTION_REQUIRED`)                                                                                                                                                                                                                                                                                                                                                             | Exclusions explicites                                                                                                                                                                                                                                                                     | Champs dérivés                                                                                                                                                                                                                                                                                                    |
| ---------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Appels** (`calls`)               | `Message`                                                                         | Rôle autorisé (OWNER/MANAGER/ORG_MEMBER) ; aucune capability        | `Message.status = PENDING` ; identifiant stable `calls:message_pending:{id}`                                                                                                                                                                                                                                                                                                              | `DONE`, `Call.outcome=MESSAGE` sans `Message`, appels terminés/manqués/transférés sans tâche                                                                                                                                                                                              | `priority=medium` ; pas d'échéance ; contenu tronqué à 200 caractères ; `context {callId}` (aucun nom) ; actions `PATCH /calls/messages/:id {status:'DONE'}` + lien profond `/dashboard/calls?appel={callId}` (ou `/dashboard/calls`)                                                                             |
| **Réservations** (`reservations`)  | `Reservation` + `ReservationAuditLog(reservation_created)` + `ReservationPayment` | Capability `reservations.manage` ; rôle autorisé                    | `state=PENDING`, `isTest=false`, service futur, **audit de création** `metadata.requiresManualValidation === true`, et **empreinte obligatoire satisfaite** (`requiresCardGuarantee=false` ou au moins une ligne `CARD_GUARANTEE` `AUTHORIZED`/`CAPTURED`)                                                                                                                                | Test, annulée, expirée, service passé, PENDING sans validation manuelle démontrable, `requiresManualValidation` faux même si politique actuelle différente, **double condition** avant empreinte satisfaite (attente, `FAILED`, `EXPIRED` ou `CANCELLED` ; jamais assimilée à satisfaite) | `priority` : ≤4 h high (jamais critical), ≤24 h medium, sinon low ; `serviceAt=dueAt=expiresAt=startsAt ?? reservedAt` ; `PATCH /reservations/:id {status:'CONFIRMED'}` + lien profond `/dashboard/reservations?reservation={id}&date={AAAA-MM-JJ}`                                                               |
| **Réputation** (`reputation`)      | `ReputationRecoveryTask`                                                          | Capability `reputation.feedback` ; rôle OWNER ou MANAGER uniquement | `OPEN` ; `IN_PROGRESS` **sans** `assignedToHash`                                                                                                                                                                                                                                                                                                                                          | `RESOLVED`, `DISMISSED`, `IN_PROGRESS` déjà assignée, capability absente (source `disabled`), rôle autre (source `forbidden`)                                                                                                                                                             | `priority` : tâche `HIGH` → high, `NORMAL` → medium ; titre `Avis {score}/5 à traiter` ; commentaire tronqué ; `serviceAt=feedback.submittedAt`                                                                                                                                                                   |
| **Campagnes** (`marketing`)        | `MarketingCampaign`                                                               | Capability `marketing.campaigns` ; rôle autorisé                    | **Aucune en ACTION_REQUIRED en V1** : `READY` sans preuve d'approbation explicite ⇒ **SUGGESTION** (`status=READY`, `audienceCount>0`, sans automation, sans réactivation héritée, service cible non commencé/terminé)                                                                                                                                                                    | `DRAFT`, `SCHEDULED`, `SENDING`, `SENT`, `PAUSED`, `CANCELLED`, `FAILED`, automation, réactivation héritée, audience vide, `targetServiceStart` ou `targetServiceEnd` passé                                                                                                               | `priority=low` (jamais urgente à cause du service cible) ; `dueAt=null` ; `expiresAt=targetServiceStart` si présent ; aucune action d'envoi proposée (même si le flag est actif) ; lien `/dashboard/marketing` ; contexte `{campaignId, channel, audienceCount, targetServiceStart, targetServiceEnd}`            |
| **Service Copilot** (`floor_plan`) | `ServiceCopilotService`                                                           | Capability `floorPlan.copilot` ; rôle autorisé                      | **ACTION_REQUIRED consolidé** : une seule décision par réservation pour « retard / absence », via `getActionableRecommendations` (sans plafond 20/3, `isTest=false`, dernier signalement actif, récupérations les plus récentes). `reported-delay` seul → `reported_delay` ; `late-reservation` seul → `late_reservation` ; les deux → `late_reservation` avec contexte du retard annoncé | `table-soon-free`, `waiting-list-compatible`, `server-rebalance` → **SUGGESTION** ; expirées ; doublons ; réservations de test                                                                                                                                                            | Id stable `floor_plan:reservation_delay:{reservationId}:{initialStartsAt}` ; priorité max des deux recommandations ; contexte `{reservationId, minutesLate, initialStartsAt, expectedArrivalAt, reportedDelayMinutes, delayReportId}` ; lien profond réservation + action Copilot d'analyse ; aucun nom de client |

### Précisions de fiabilité

- **Réservation manuelle vs empreinte** : les conditions sont résolues par `reservation-confirmation-conditions.ts` depuis l'audit `reservation_created` (`requiresManualValidation`, `awaitingCardGuarantee`) et les lignes `ReservationPayment` de type `CARD_GUARANTEE` (statut/expiration seulement). La configuration actuelle du restaurant n'est jamais consultée. Une empreinte n'est satisfaite que par une ligne `AUTHORIZED`/`CAPTURED` ; une ligne ouverte, `FAILED`, `EXPIRED` ou `CANCELLED` n'est jamais assimilée à satisfaite. Double condition : aucune décision tant que l'empreinte n'est pas satisfaite, exactement une décision ensuite (`context.guaranteeSatisfied: true`, raison « Empreinte enregistrée, validation humaine attendue »).
- **Limite documentée** : une réservation `PENDING` sans audit de création lisible (données anciennes) n'est **pas** classée comme décision humaine ; elle est ignorée plutôt que devinée.
- **Campagne READY** : les campagnes d'automation et de réactivation héritée sont créées `READY` et envoyées par worker ; elles sont exclues. Seules les campagnes préparées manuellement (`prepareMarketingCampaign`) sans lien d'automation sont retenues.
- **Copilot** : les suggestions sont l'extrait top 3 de `getRecommendations` ; la source est marquée `partial: true` avec `reason: 'suggestions_top_3_only'`. Elles ne sont jamais comptées dans `actionRequiredCount`. Les décisions actionnables, elles, couvrent toutes les règles `late-reservation`/`reported-delay` (pas de plafond à 3).
- **Message** : un clic `tel:` n'est jamais une résolution ; seule la mutation `status=DONE` retire la décision.

### 2 bis. Validation manuelle + empreinte — résolu le 2026-12-21

**Résolu** : voir `docs/architecture/reservation-confirmation-conditions.md`. Le webhook de paiement ne confirme plus jamais une réservation dont l'audit de création exige une validation humaine (règle A) ; la confirmation manuelle renvoie `409 GUARANTEE_PENDING` tant qu'une empreinte obligatoire est attendue (règle B, sans objet pour les acomptes/prépaiements) ; le centre de décisions ne compte aucune décision avant empreinte satisfaite, puis exactement une (`reservations:manual_validation:{id}`) une fois l'empreinte `AUTHORIZED`/`CAPTURED`. Le diagnostic ci-dessous est conservé comme historique du comportement avant correctif.

Parcours constaté dans le code :

1. **Création (Connect/widget, service agentique)** : l'état initial est `PENDING` dès que `policy.requireManualValidation` **ou** `awaitingCardGuarantee` est présent (`agentic-reservations/core/reservation.service.ts:578-581`). L'audit `reservation_created` mémorise `requiresManualValidation` (ligne 670). Rien n'interdit que la politique d'exposition demande une validation manuelle **et** qu'une politique d'empreinte s'applique au même créneau : Connect calcule les deux indépendamment (`connect/connect.routes.ts` : `findCardGuaranteeTerms` puis `createReservation` avec `policy.requireManualValidation`).
2. **Paiement** : le webhook Stripe, sur `AUTHORIZED` ou `CAPTURED`, appelle `ReservationLifecycleService.transitionInTransaction(... toState:'CONFIRMED', onlyIfFromState:'PENDING')` **sans lire l'audit de création** ni `requiresManualValidation` (`reservation-payment.service.ts:969-988`). Une réservation cumulant validation manuelle + empreinte est donc confirmée par le seul paiement du client.
3. **Expiration** : `expireReservationPayments` passe `PENDING → EXPIRED` si l'empreinte non enregistrée expire (le client seul ne paie pas).
4. **Confirmation manuelle pendant l'empreinte** : l'UI propose « Confirmer » pour tout `PENDING` (`PATCH /reservations/:id {status}`). Si l'équipe confirme pendant que l'empreinte est ouverte, la réservation passe `CONFIRMED` ; l'expiration (`onlyIfFromState: PENDING`) ne s'applique plus et la ligne de paiement reste ouverte — incohérence possible.

**Conséquence pour le moteur de décisions V1** : une réservation `PENDING` avec **validation manuelle + empreinte ouverte** n'est pas comptée en `ACTION_REQUIRED`. L'attente est effectivement résolue par le client (paiement) dans le code actuel ; compter une validation humaine serait un faux signal et une action de confirmation pourrait casser la garantie. Elle n'est pas comptée comme attente client non plus (cas ambigu documenté). **Décision produit requise** : soit le webhook respecte `requiresManualValidation` (transition `PENDING → PENDING/à valider`, ou état dédié), soit l'UI/API interdit la confirmation manuelle tant que l'empreinte est ouverte, soit les deux politiques sont rendues exclusives à la création. Aucun de ces changements n'est fait dans ce lot.

### 2 ter. Consolidation des situations de salle

- `fetchReportedDelays` ne plafonne plus à 20 (`take` retiré), filtre `reservation.isTest=false`, prend la **dernière récupération** (`max(createdAt)` de `reservation_delay_recovered`, scopée restaurant + non test) pour savoir si un signalement est encore actif ; les signalements sont lus du plus récent au plus ancien et un seul par réservation est retenu (le plus récent).
- `fetchLateReservations` filtre `isTest=false` (SQL + défensif JS).
- `getActionableRecommendations` reste sans plafond et conserve exactement les règles/expirations Copilot.
- Le centre de décisions fusionne `reported-delay` + `late-reservation` d'une même réservation en **une seule** décision, avec un identifiant stable par réservation et heure initiale. La représentation suit l'état courant : retard annoncé encore valide → `reported_delay` ; réservation devenue en retard → `late_reservation` (seule ou « malgré un retard annoncé ») ; le contexte garde heure initiale, heure attendue, minutes annoncées et identifiant du signalement. Deux problèmes indépendants (deux réservations, ou réservation vs table/serveur) ne sont jamais fusionnés.
- Les contrats Service Copilot (`getRecommendations`, Salle, simulations, télémétrie) ne changent pas ; seuls des champs `metrics` optionnels ont été ajoutés (`initialStartsAt`, `expectedArrivalAt`, `delayReportId`, `reportedDelayMinutes`) et les requêtes sont plus correctes.

## 3. Priorisation (règles explicites)

- **Priorité** (`critical`, `high`, `medium`, `low`) : reprise des règles Copilot pour les retards ; validation manuelle plafonnée à `high` (jamais `critical`) ; campagne toujours `low` ; réputation `HIGH → high`, `NORMAL → medium` ; message `medium`. Aucun montant, aucun score de confiance, aucune urgence inventée. L'ancienneté n'augmente jamais la priorité (elle départage seulement à priorité égale).
- **Échéance** (`dueAt`) et **expiration** (`expiresAt`) : uniquement des dates réelles du domaine (début de service pour réservation/campagne, expiration de fenêtre pour Copilot). `null` sinon.
- **Tri** : stable et reproductible (voir §1) ; les suggestions ne passent jamais devant une intervention nécessaire.

## 4. API

Préfixe API habituel ; auth `requireOrg()` ; rôles acceptés : `OWNER`, `MANAGER`, `ORG_MEMBER`. `STAFF` et `READ_ONLY` reçoivent `403 DECISIONS_FORBIDDEN` (et `READ_ONLY` est aussi bloqué par `DIRECTION_ONLY_RULES` `/decisions`). Isolation stricte par `req.restaurantId` (jamais de paramètre de requête).

### `GET /decisions/summary`

```json
{
  "generatedAt": "2026-12-21T18:00:00.000Z",
  "timeZone": "Europe/Paris",
  "complete": true,
  "actionRequiredCount": 2,
  "priorities": [
    {
      "id": "floor_plan:reservation_delay:res-9:2026-12-21T17:30:00.000Z",
      "domain": "floor_plan",
      "type": "late_reservation",
      "category": "ACTION_REQUIRED",
      "priority": "critical",
      "title": "Réservation en retard (30 min)",
      "summary": null,
      "reason": "Le client n'est pas arrivé et le créneau a débuté il y a 30 minutes.",
      "createdAt": "2026-12-21T17:45:00.000Z",
      "serviceAt": "2026-12-21T17:30:00.000Z",
      "dueAt": null,
      "expiresAt": "2026-12-21T18:30:00.000Z",
      "source": {
        "type": "service_copilot_recommendation",
        "id": "late-reservation:res-9:2026-12-21T17:30:00.000Z"
      },
      "actions": [
        {
          "type": "link",
          "label": "Ouvrir la réservation",
          "href": "/dashboard/reservations?reservation=res-9&date=2026-12-21"
        }
      ],
      "context": {
        "reservationId": "res-9",
        "minutesLate": 30,
        "initialStartsAt": "2026-12-21T17:30:00.000Z",
        "expectedArrivalAt": null,
        "reportedDelayMinutes": null,
        "delayReportId": null
      }
    }
  ],
  "sources": [
    {
      "key": "calls",
      "availability": "empty",
      "actionRequiredCount": 0,
      "reason": null,
      "partial": false
    },
    {
      "key": "reservations",
      "availability": "available",
      "actionRequiredCount": 1,
      "reason": null,
      "partial": false
    },
    {
      "key": "reputation",
      "availability": "disabled",
      "actionRequiredCount": null,
      "reason": "capability_not_included",
      "partial": false
    },
    {
      "key": "marketing",
      "availability": "disabled",
      "actionRequiredCount": null,
      "reason": "capability_not_included",
      "partial": false
    },
    {
      "key": "floor_plan",
      "availability": "available",
      "actionRequiredCount": 1,
      "reason": null,
      "partial": false
    }
  ]
}
```

- `availability` : `available` (au moins une décision collectée), `empty` (source lue, rien à traiter), `disabled` (capability absente), `forbidden` (rôle insuffisant pour cette source), `unavailable` (lecture en échec ou entitlements indisponibles).
- Pour `disabled`/`forbidden`/`unavailable`, `actionRequiredCount` vaut `null` : aucun compteur n'est exposé, donc aucune fuite d'existence.
- `complete` vaut `false` dès qu'une source est `unavailable` : le compteur reste la somme des sources disponibles (borne basse) et l'interface ne doit pas présenter « tout est traité ».
- Le compteur n'est **pas** filtré par les périodes de Pilotage/Appels.

### `GET /decisions`

Paramètres : `category` (`ACTION_REQUIRED` par défaut ; `SUGGESTION` ; `INFORMATION` réservé, sans producteur V1), `domain` (`calls|reservations|reputation|marketing|floor_plan`), `limit` 1–100 (défaut 20), `cursor` opaque. `400 INVALID_CURSOR` si curseur altéré.

```json
{
  "generatedAt": "2026-12-21T18:00:00.000Z",
  "timeZone": "Europe/Paris",
  "complete": true,
  "total": 3,
  "count": 2,
  "data": [
    {
      "id": "calls:message_pending:msg-1",
      "domain": "calls",
      "type": "message_pending",
      "category": "ACTION_REQUIRED",
      "priority": "medium",
      "title": "Demande laissée par téléphone",
      "summary": "Merci de rappeler pour une demande spéciale.",
      "reason": "Un message laissé par un client attend un traitement humain.",
      "createdAt": "2026-12-21T17:30:00.000Z",
      "serviceAt": null,
      "dueAt": null,
      "expiresAt": null,
      "source": { "type": "message", "id": "msg-1" },
      "actions": [
        {
          "type": "api",
          "label": "Marquer comme traitée",
          "method": "PATCH",
          "path": "/calls/messages/msg-1",
          "body": { "status": "DONE" },
          "requiresConfirmation": false
        },
        { "type": "link", "label": "Ouvrir les appels", "href": "/dashboard/calls?appel=call-1" }
      ],
      "context": { "callId": "call-1" }
    }
  ],
  "pageInfo": { "limit": 2, "hasMore": true, "nextCursor": "eyJjIjoi..." },
  "sources": []
}
```

`total` est le total filtré avant curseur ; `count` la taille de la page ; `nextCursor` n'est présent que si `hasMore`.

## 4 bis. Liens profonds et résolution contextuelle

| Domaine                         | Lien profond existant dans le dashboard                                                                                                          | Ce qui reste à développer pour une résolution contextuelle complète                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Appels                          | `/dashboard/calls?appel={callId}` (ou `/dashboard/calls` si `callId` absent)                                                                     | Rien de bloquant : la page ouvre le détail de l'appel ; le message se traite par `PATCH /calls/messages/:id {status:'DONE'}`                             |
| Réservations                    | `/dashboard/reservations?reservation={reservationId}&date={AAAA-MM-JJ}` (date civile du restaurant)                                              | Panneau de décision partagé pour confirmer/annuler sans quitter le centre ; le formulaire de réservation accepte déjà `PATCH /reservations/:id {status}` |
| Salle (retard / retard annoncé) | Action Copilot conservée : `/dashboard/floor-plan?reservationId=…&delayMinutes=…&delayReportId=…&serviceDate=…` ; lien réservation en complément | Aucun pour l'analyse ; l'application du plan de retard reste dans Salle                                                                                  |
| Réputation                      | `/dashboard/reputation` (aucun paramètre d'identifiant supporté aujourd'hui)                                                                     | Lien profond vers la tâche `/dashboard/reputation?task={id}` et panneau de résolution (statut, code, note)                                               |
| Campagnes                       | `/dashboard/marketing` (aucun paramètre d'identifiant supporté aujourd'hui)                                                                      | Lien profond vers la campagne `/dashboard/marketing?campaign={id}`, écran de préparation/envoi ; aucune action d'envoi n'est exposée par le moteur       |

Chaque décision porte `source.type` + `source.id` (id de message, réservation, tâche, campagne, `occurrenceKey` Copilot) et un `context` minimal contenant les identifiants utiles (`callId`, `reservationId`, `campaignId`, `delayReportId`, `feedbackId`). Aucune URL ni capacité d'édition inexistante n'est inventée.

## 5. Permissions

| Rôle                                               | `/decisions*`                               | Effet par source                                                                                |
| -------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| OWNER / MANAGER                                    | Autorisé                                    | Toutes sources autorisées par la formule (réputation autorisée)                                 |
| ORG_MEMBER (compte historique sans rôle explicite) | Autorisé                                    | Réputation `forbidden` (route réputation réservée OWNER/MANAGER) ; autres sources selon formule |
| STAFF                                              | `403 DECISIONS_FORBIDDEN`                   | Aucune donnée servie                                                                            |
| READ_ONLY                                          | `403` (`DECISIONS_FORBIDDEN` / role policy) | Aucune donnée servie                                                                            |

Capabilities : `reservations.manage`, `reputation.feedback`, `marketing.campaigns`, `floorPlan.copilot`. Une capability absente donne `disabled` sans requête à la source (aucun compteur). Un échec du chargement des entitlements met les 4 sources concernées en `unavailable` (et `complete:false`) sans inventer de 0 ; `calls` reste servi.

## 6. Erreurs partielles

- Chaque adaptateur est exécuté dans un `try/catch` isolé : une erreur de lecture transforme uniquement sa source en `unavailable` (`reason: 'source_error'` ou `'entitlements_unavailable'`), les autres répondent normalement.
- La réponse reste `200` avec `complete:false` ; l'erreur brute n'est ni renvoyée ni journalisée (seul un log `decision summary partial` liste les clés de sources indisponibles, sans donnée personnelle).
- Aucun retour silencieux à zéro : `actionRequiredCount` n'est jamais présenté comme exhaustif quand `complete=false`.

## 7. Limites actuelles

- Aucune table décision : pas d'historique, pas d'assignation, pas de report, pas d'acquittement propre en dehors de la résolution dans le domaine source. Un message marqué `DONE` puis rouvert réapparaît (comportement voulu).
- Les réservations `PENDING` sans audit de création exploitable ne sont pas classées (ni humaines ni client) — à traiter dans un lot d'historisation si le volume est significatif.
- Les campagnes `READY` sont des **suggestions**, sans délai d'expiration générique (sauf service cible) ; une campagne générique ancienne reste visible (pas d'arbitrage de fraîcheur produit). Aucune campagne n'est `ACTION_REQUIRED` en V1 faute de preuve d'approbation explicite dans le modèle.
- Liens profonds : appels (`?appel=<callId>`), réservations (`?reservation=<id>&date=AAAA-MM-JJ`) et Salle (lien Copilot avec `reservationId`/`delayMinutes`/`delayReportId`) existent ; **réputation** et **campagnes** n'ont pas de lien profond par identifiant dans le dashboard actuel — leurs décisions pointent vers la page du module et leurs `source.id`/`context` gardent l'identifiant pour un futur panneau contextuel.
- La synthèse (`/decisions/summary`) retire le contenu et le nom du client des priorités ; la liste (`/decisions`, réservée aux rôles autorisés) conserve le contenu nécessaire au traitement.
- `IN_PROGRESS` réputation : visible seulement si aucun responsable n'est assigné ; la distinction future « travail personnel / non assigné / supervision » reste à modéliser.
- Les suggestions Copilot sont un extrait top 3 ; les suggestions de remplissage/relance ne sont pas encore intégrées (catégorie SUGGESTION extensible).
- `INFORMATION` n'a pas de producteur en V1 ; le contrat et le type existent.
- La liste charge les décisions en mémoire pour compter et trier (volumes attendus faibles : quelques dizaines à quelques milliers). Mesure locale en mémoire : ~65 ms pour 3 000 messages en summary+page (mocks, sans latence Postgres). Le benchmark PostgreSQL local isolé n'a pas pu être exécuté (serveur local accessible mais authentification refusée, aucune base isolée fournie) ; aucune mesure ne doit être présentée comme représentative de la production. Aucune pagination SQL poussée ; à revoir si une source dépasse durablement quelques milliers d'éléments ouverts.
- L'état des flags (`MARKETING_SENDS_ENABLED`) est lu au runtime ; le compteur n'est pas affecté par ce flag, seule l'action d'envoi disparaît.
- Pas de déduplication inter-sources arbitraire : seuls les identifiants identiques sont dédupliqués ; deux demandes distinctes du même client restent deux décisions.

## 8. Points d'extension

- Nouveaux adaptateurs par domaine (ex. suggestions de remplissage, `waiting_list`, `distribution`) avec le même contrat `SourceLoadResult`.
- Table `Decision` (V1.2) pour l'historique/assignation sans changer le contrat API ; le curseur et les ids sont déjà stables.
- Filtres temporels et préférences : à introduire plus tard comme critères de tri secondaires, jamais comme condition d'existence du compteur.
- Personnalisation par établissement (objectifs, seuils) : brancher dans les fonctions de priorité par source.
- UI : compteur issu de `/decisions/summary` (jamais du total d'une liste filtrée), liste sur `/decisions?category=...`, résolution via les actions du domaine.
