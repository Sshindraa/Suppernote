# 03 — Ce qui est perdu aujourd'hui : 5 lacunes prioritaires et mesures minimales

> Classement par valeur pour une décision, impossibilité de reconstituer le passé, fréquence, coût de collecte,
> risque de confidentialité et qualité attendue. Aucune collecte n'est proposée sans consommateur identifié.
> Pas de noms, téléphones, transcriptions ni textes libres dans le suivi analytique. Les rétentions sont à arbitrer.

## Classement

| Rang | Lacune                                                                      | Pourquoi ce rang                                                                                                                               | Reconstructible ?            | Fréquence                   | Coût | Confidentialité                           | Qualité attendue             |
| ---: | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | --------------------------- | ---- | ----------------------------------------- | ---------------------------- |
|    1 | **Instantané du carnet par service** (confirmés à T−24 h / T−2 h)           | Décision directe « campagne ou pas » (cas A) ; chaque service passé sans instantané est perdu ; coût très faible (agrégats)                    | **Non** pour le passé        | 1–2 services/jour           | S    | Faible (compteurs)                        | Élevée (fait exact à T)      |
|    2 | **Demande non servie** (créneau demandé, disponibilité, alternative, issue) | Détecte la demande perdue (cas C) ; aucune trace aujourd'hui hors liste d'attente ; volume élevé                                               | **Non** pour le passé        | Chaque recherche/refus      | M    | Moyen (identifiant de session pseudonyme) | Moyenne (session ≠ personne) |
|    3 | **Anciennes valeurs des modifications de réservation**                      | Conditionne la reconstruction à une date passée (cas A, 03/04/06/27) ; le legacy n'écrit que des noms de champs                                | Partiel (MCP/lien seulement) | Chaque modification         | S    | Faible (dates, tailles)                   | Élevée si complété           |
|    4 | **Historique des horaires, fermetures et fuseau**                           | Conditionne la définition des « services comparables » (01–04, 26, 36) ; une modif réécrit tout le passé                                       | **Non**                      | Rare                        | S    | Faible                                    | Élevée                       |
|    5 | **Issue des offres de liste d'attente / récupération**                      | Apprend quelles libérations trouvent preneur (29, 09) ; sans offre tracée, impossible de distinguer « pas de demande » et « personne prévenu » | Partiel (entrée + statut)    | Chaque promotion/expiration | M    | Moyen (id pseudonyme)                     | Moyenne                      |

Écartés de ce top 5 (pas de consommateur démontré ou valeur trop faible aujourd'hui) : temps de remise en état d'une table,
télémétrie de consultation du dashboard, catégorisation des messages, capacité cuisine, préférences de notification.
Ils restent des déclarations à recueillir (statut E dans la matrice) avant toute collecte.

## Lacune 1 — Instantané du carnet par service

- **Plus petit changement** : agrégat périodique (pas d'événement par réservation).
- **Producteur** : worker planifié existant (`shared/queue/workers/`, scheduler type `evening-report`), scopé `restaurantId`.
- **Moment** : à échéances fixes en heure locale du restaurant, par service résolu (ex. J-2 18 h et J-1 16 h ; heures à valider par le fondateur), **avant** le service ; jamais après.
- **Attributs minimaux** : `restaurantId`, `dateExploitation`, `serviceId` (`svc:{date}:{index}`), `échéance` (`J-2`/`J-1`), `confirmedReservations`, `confirmedCovers`, `pendingReservations`, `pendingCovers` (séparés), `byChannelCounts` (5 groupes), `configHash` (horaires + fermetures + fuseau), `computedAt`. Aucun identifiant client.
- **Déduplication** : clé unique `(restaurantId, dateExploitation, serviceId, échéance)` — un upsert idempotent par échéance ; rejouer ne change rien.
- **Portée** : `restaurantId` uniquement.
- **Conservation à arbitrer** : 2 ans (couvre saisonnalité et comparaisons annuelles) ou selon la politique de rétention ; pas de suppression automatique avant arbitrage.
- **Accès** : rôles direction (`OWNER`, `MANAGER`, `ORG_MEMBER`) comme `service-context` et `decisions`.
- **Test de qualité** : injecter un jeu de réservations (confirmée, annulée, passée à 5, créée après T, test, walk-in, promue de liste d'attente) à l'instant T et vérifier le mini-cas **6** ; vérifier qu'aucune ligne créée après T n'entre ; vérifier la stabilité du `serviceId` et du `configHash`.
- **Premier consommateur** : Pilotage « rythme de remplissage » (comparaison à la même échéance sur services comparables) ; puis suggestions de remplissage et rapports du soir.

## Lacune 2 — Demande non servie (téléphone, widget, site public, MCP)

- **Plus petit changement** : nouvel événement applicatif minimal (réutiliser le point existant d'émission `emitConnectEvent` et le panneau d'instrumentation), sans stocker le texte de recherche.
- **Producteur** : API — handler `GET /public/r/:slug/availability`, `POST /public/r/:slug/hold` (échec `no_table_available`), outil voix équivalent dans `voice/stream/manager.ts`, outil MCP `check_availability` ; au moment de la réponse.
- **Attributs minimaux** : `restaurantId`, `occurredAt`, `source` (`connect_site`, `widget`, `book`, `voice`, `mcp`), `dateSouhaitee`, `heureSouhaitee`, `partySize`, `disponible` (booléen pour ce créneau), `alternativeProposee` (booléen ou heure la plus proche proposée), `issue` (`reservation_confirmee`, `liste_attente`, `hold_expire`, `abandon`, `inconnue`), `sessionPseudo` (aléa opaque éphémère, pas de cookie durable ni d'IP en clair).
- **Déduplication** : clé `(restaurantId, sessionPseudo, dateSouhaitee, heureSouhaitee, partySize, résultat)` avec fenêtre courte (ex. 5 min) ou comptage par session ; ne jamais fusionner deux sessions.
- **Portée** : `restaurantId` uniquement.
- **Conservation à arbitrer** : 90 jours pour le détail, agrégats hebdomadaires au-delà ; le jeton de session expire avec la fenêtre (24 h max).
- **Accès** : direction uniquement ; jamais dans le prompt d'un LLM ni dans une liste nominative.
- **Test de qualité** : une recherche disponible non réservée → `disponible=true, issue=abandon` ; une recherche indisponible → `disponible=false` + alternative ; deux requêtes identiques dans la même session → une seule ligne ; même créneau depuis deux sessions → deux lignes ; aucune donnée de téléphone/texte.
- **Premier consommateur** : Pilotage « demande non servie par créneau » ; aide au paramétrage de la liste d'attente et des alternatives. **Ne pas assimiler une recherche à un client perdu** : l'écran doit dire « recherches sans réservation », pas « clients perdus ».

## Lacune 3 — Anciennes valeurs des modifications de réservation

- **Plus petit changement** : réutilisation de la trace existante (`ReservationAuditLog` `reservation_created` / `reservation_fields_changed`), enrichie de valeurs minimales.
- **Producteur** : `ReservationService.update` (chemin legacy) et `AgenticReservationService.createReservation`/`modifyReservation` — au moment de la mutation.
- **Attributs minimaux** : à la création, ajouter `reservedAt` (instant prévu) et `startsAt` au `metadata` de `reservation_created` ; à chaque modification de capacité/date, ajouter `previousStartsAt`, `previousPartySize`, `newStartsAt`, `newPartySize` (déjà présents sur le chemin MCP : `reservation.service.ts:1052-1053`) et `changedFields`. Aucun nom, téléphone, note.
- **Déduplication** : journal append-only, une ligne par transaction (pas de clé nécessaire) ; ne jamais modifier une ligne passée.
- **Portée** : via `reservationId` → `restaurantId` (les requêtes doivent filtrer par `reservation.restaurantId`).
- **Conservation à arbitrer** : durée de l'audit (à documenter) ; au minimum 12–24 mois.
- **Accès** : mêmes règles que l'audit réservation aujourd'hui (direction + rôles autorisés) ; pas de nouvel accès public.
- **Test de qualité** : modifier une taille en legacy → l'audit contient l'ancienne et la nouvelle ; modification de date via MCP → idem ; création → `reservedAt` présent ; vérifier absence de PII dans le JSON.
- **Premier consommateur** : reconstruction du carnet à une échéance (cas A) et courbes de remplissage ; sans ce correctif, tout calcul futur de courbe restera biaisé.

## Lacune 4 — Historique des horaires, fermetures et fuseau

- **Plus petit changement** : réutiliser l'écriture des réglages restaurant (route de mise à jour) pour créer un événement d'historique (ou une colonne version/hash horodatée) — pas de nouvelle table lourde.
- **Producteur** : `restaurant.routes.ts` (mise à jour `openingHours`, `closures`, `timezone`) ; au moment de l'enregistrement.
- **Attributs minimaux** : `restaurantId`, `occurredAt`, `effectiveFrom` (date locale), `configHash`, horaires normalisés (heures d'ouverture par jour + fermetures), fuseau ; `actorHash` optionnel (pas de nom).
- **Déduplication** : une ligne par changement réel (comparer avant/après) ; clé `(restaurantId, occurredAt, configHash)` ou id d'événement.
- **Portée** : `restaurantId`.
- **Conservation à arbitrer** : historique complet ou 5 ans ; pas de purge avant décision.
- **Accès** : direction ; lecture pour les calculs internes.
- **Test de qualité** : modifier un horaire → l'ancien est conservé ; fermeture exceptionnelle ajoutée pour une date passée → l'historique le signale ; fuseau modifié → `configHash` change ; service passé résolu avec la config de l'époque (ou marqué « config modifiée »).
- **Premier consommateur** : `service-resolution` pour marquer « horaires différents aujourd'hui » dans toutes les vues historiques par service.

## Lacune 5 — Issue des offres de liste d'attente et récupération

- **Plus petit changement** : événement minimal sur la liste d'attente (complète `WaitingListEntry` sans changer son cycle de vie) + réutilisation de `reservation_cancelled`.
- **Producteur** : `WaitingListService` (`promoteEntry`, `expireEntry`, `cancelByStaff`, `cancelByToken`) et le worker de notification de promotion ; au moment de l'envoi de l'offre et de sa résolution.
- **Attributs minimaux** : `restaurantId`, `entryId` (pseudonyme interne), `slotStart`, `partySize`, `offreEnvoyeeAt`, `issue` (`acceptee`, `refusee`, `expiree`, `annulee_par_equipe`, `promue`), `reservationId` si promue ; lien `cancellationReservationId` seulement si un créneau libéré a déclenché la proposition.
- **Déduplication** : une issue terminale par `entryId` ; clé d'idempotence `waiting-list:{entryId}:{issue}`.
- **Portée** : `restaurantId`.
- **Conservation à arbitrer** : 12 mois glissants (détail), agrégats au-delà.
- **Accès** : direction et salle (`STAFF` autorisé comme aujourd'hui pour la liste d'attente, sans export nominatif).
- **Test de qualité** : promotion → issue `promue` + `reservationId` ; expiration sans action → `expiree` ; annulation staff → `annulee_par_equipe` ; pas de notification → pas d'`offreEnvoyeeAt` ; aucune donnée de téléphone dans l'événement.
- **Premier consommateur** : Pilotage « récupération des annulations » (29, 09) ; levier pour régler les fenêtres de proposition.

## Réutilisation vs agrégat vs événement

| Lacune                   | Réutilisation d'une trace                         | Agrégat périodique           | Nouvel événement      | Choix                  |
| ------------------------ | ------------------------------------------------- | ---------------------------- | --------------------- | ---------------------- |
| 1 Instantané carnet      | Impossible (pas de trace as-of)                   | **Oui**                      | Non nécessaire        | Agrégat                |
| 2 Demande non servie     | Compteurs Prometheus sans attributs → insuffisant | Non (perte du créneau)       | **Oui**               | Événement              |
| 3 Anciennes valeurs      | **Extension de l'audit existant**                 | Non                          | Pas de nouvelle table | Réutilisation enrichie |
| 4 Horaires/fermetures    | Config courante seulement                         | Option (snapshot journalier) | **Événement court**   | Événement              |
| 5 Offres liste d'attente | `WaitingListEntry` partiel                        | Non                          | **Oui (léger)**       | Événement              |

## Limites et points à confirmer avant toute collecte

- **Consommateurs externes** : l'absence de consommateur dans ce dépôt ne prouve pas l'absence d'un système externe. En particulier,
  le topic outbox `crm` (`CUSTOMER_PROFILES_MERGED`) est émis sans consommateur interne (`outbox-crm-topic-diagnosis.md`) ; confirmer
  avec l'exploitant avant de conclure qu'il est orphelin. Les 5 lacunes ci-dessus n'ajoutent aucun topic outbox.
- **Rétention et base légale** : durées proposées à arbitrer (données pseudonymes de session pour la lacune 2, `entryId` pour la 5) ;
  aucune donnée personnelle dans les agrégats 1, 3, 4.
- **Volume** : peu d'essais en production (essais créés à la main), donc les comparaisons resteront séquentielles et à effectifs affichés.
- **Non-objectif** : pas de refonte d'architecture, pas de nouveau bus, pas de collecte de transcriptions ni de texte libre analytique.
