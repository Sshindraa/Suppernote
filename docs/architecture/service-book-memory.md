# Mémoire 01 — rythme de remplissage du carnet

> Backend, schéma additif, tests et documentation. Aucune interface Pilotage, aucune route publique,
> aucun changement du contrat `service-context`, des moteurs de réservation, de disponibilité, de
> confirmation, de paiement ou de marketing. Collecte désactivée par défaut.

## 1. Ce que le module mesure

Question : « À la même heure la veille, combien de couverts étaient déjà confirmés pour les derniers
vendredis soir comparables ? » Le module capture ce que le restaurant savait à trois échéances fixes
par service ouvert, puis compare la cible à des occurrences comparables du même établissement.

Il ne suggère ni ne déclenche aucune campagne, ne produit aucune recommandation, aucun seuil d'alerte
et ne prédit pas qu'un service se remplira spontanément. Une avance ou un retard de remplissage n'est
pas une preuve d'efficacité d'une campagne.

### Échéances

| Échéance    | Calcul                                                                              | Usage                                     |
| ----------- | ----------------------------------------------------------------------------------- | ----------------------------------------- |
| `J_MINUS_2` | Deux jours civils avant la date d'exploitation, à 16 h dans le fuseau du restaurant | Préparer une action commerciale           |
| `J_MINUS_1` | La veille civile, à 16 h dans le fuseau du restaurant                               | Comparer les carnets la veille du service |
| `H_MINUS_2` | Deux heures **réelles** avant le début résolu du service                            | Mesurer le remplissage tardif             |

`J-1 16 h` n'est pas `H-24` : ce sont trois échéances distinctes, trois lignes distinctes. Les dates
sont calculées depuis la date d'exploitation et le fuseau du restaurant, et les services proviennent
de `resolveOperatingDay` (`modules/service-context/service-resolution.ts`, fonctions publiques non
modifiées). Les changements d'heure, services après minuit, services multiples, service continu et
fermetures exceptionnelles sont donc résolus par le même socle que le contexte de service ; aucun
découpage midi/soir à heure fixe n'est supposé.

### Compteurs et règles partagées

Chaque observation contient uniquement :

- établissement, date d'exploitation, identifiant daté du service (`svc:{date}:{index}`), échéance ;
- `definitionVersion` (1), `comparisonFingerprint` et `comparisonParams` lisibles ;
- `plannedAt` (échéance théorique) et `measuredAt` (heure de la lecture effective), `delaySeconds` ;
- `confirmedReservations`, `confirmedCovers`, `pendingReservations`, `pendingCovers`.

Aucune identité, référence de réservation, de client ou de session. Pas de ventilation par canal en V1.

Les compteurs réutilisent `computeServiceIndicators` du contexte de service :

- **confirmés** : `CONFIRMED + SEATED + HONORED`, hors tests (`isTest=false`) et hors passages
  spontanés (`source=WALK_IN`) ;
- **en attente** : `PENDING`, y compris les réservations en attente de validation humaine ou
  d'empreinte bancaire (compteurs distincts) ; une réservation en attente ne gonfle jamais les
  confirmés ;
- **exclus** : `CANCELLED`, `NO_SHOW`, `FAILED`, `EXPIRED`, tests, walk-ins.

Un service ouvert sans réservation produit une ligne à zéro valable. Un service fermé (fermeture
exceptionnelle ou jour fermé) ne produit aucune ligne et n'est pas un zéro.

### Empreinte de comparaison

`comparisonParams` contient `weekday` (jour de semaine local de la date d'exploitation), `openingTime`,
`closingTime`, `crossesMidnight`, `durationMinutes`, `timezone`. L'empreinte SHA-256 porte sur ces
seuls paramètres. Elle exclut la date brute, l'index du service, les fermetures non pertinentes et la
configuration complète du restaurant. Deux vendredis soir 19 h–23 h dans le même fuseau partagent donc
la même empreinte, même si l'index a changé après réorganisation des horaires ; un service à 19 h–22 h 30
n'est pas comparable à un 19 h–23 h.

## 2. Capture et vérité historique

- **Lecture cohérente** : une transaction `RepeatableRead` par observation, avec une seule lecture
  `reservation.findMany` bornée à `[service.start, service.end[` et aux états utiles, indexée par
  `(restaurant_id, reserved_at)`. Aucun balayage complet des réservations.
- **Heure de mesure** : `measuredAt` est pris juste avant la lecture effective des réservations ;
  `delaySeconds = measuredAt − plannedAt`. Une lecture à 16 h 04 est enregistrée à 16 h 04, pas à 16 h.
- **Tolérance** : `SERVICE_BOOK_CAPTURE_TOLERANCE_SECONDS = 300` (5 min). Au-delà, la mesure est
  manquée (`missed`), aucune ligne n'est écrite et le passé n'est jamais reconstitué depuis l'état courant.
- **Détection du trou** : une échéance dépassée de 5 min à 10 min (fenêtre d'un tick) sans ligne
  incrémente `missed` et loggue un avertissement. Au-delà (panne plus longue), le trou reste détectable
  en lecture : la cible renvoie `MESURE_MANQUANTE` et n'entre pas dans les comparables — jamais un zéro.
- **Atomicité et immutabilité** : unicité `(restaurant_id, service_id, deadline)`, insertion seule
  (`create`), jamais de `update`. Un rejeu ou une exécution concurrente renvoie `duplicate` (ou code
  `P2002` intercepté) sans remplacer les chiffres. La migration ajoute un trigger SQL qui refuse tout
  `UPDATE` ; `DELETE` reste possible pour la purge.
- **Activation** : le scheduler `service-book-memory-5min` (`*/5 * * * *`) est enregistré au boot, mais
  le worker ne fait rien tant que `SERVICE_BOOK_MEMORY_ENABLED != true`. Le flag est `false` par défaut.
- **Liste d'établissements obligatoire, fermée par défaut** : `SERVICE_BOOK_MEMORY_RESTAURANT_IDS`
  absente, vide, faite de séparateurs, contenant un joker ou une seule entrée qui n'est ni un UUID ni
  un identifiant d'organisation Clerk (`org_…`) : aucune lecture. Il n'existe pas de mode « tous ». Les
  doublons sont retirés et seuls les établissements actifs listés sont relevés. Le passage renvoie
  `DISABLED`, `UNUSABLE_ALLOWLIST`, ou `idle` = `NO_ACTIVE_RESTAURANT` / `NO_SERVICE_DUE`.
  `runDueServiceBookCaptures` appelé directement sans liste exploitable lève
  `SERVICE_BOOK_ALLOWLIST_UNUSABLE`.
- **Coût par établissement** : un tick lit la configuration des restaurants actifs (une requête
  mutualisée) et ne lit les réservations que pour une échéance due. Pour deux services ouverts par
  jour : 6 observations/jour au plus, soit ~6 lectures ciblées + 6 insertions, plus une vérification
  d'existence par échéance et une vérification d'empreinte précédente. Aucune lecture de réservation
  pour un jour fermé ou sans échéance due.
- **Rétention du pilote** : 126 jours après la date locale du service (`SERVICE_BOOK_RETENTION_DAYS`).
  La tâche quotidienne `service-book-memory-purge-daily` l'applique, réglée par
  `SERVICE_BOOK_MEMORY_PURGE_MODE` et coupée par défaut. Procédure :
  [conservation des relevés](../runbooks/service-book-memory-retention.md).
- **Retrait** : un établissement de `SERVICE_BOOK_MEMORY_WITHDRAWN_IDS` n'est plus relevé, même s'il
  reste autorisé, et la purge efface tous ses relevés. La liste vit hors de la base.
- **Compteurs techniques** (`suppernote_service_book_snapshot_collections_total{outcome}`) :
  `success` (relevé écrit), `late` (sous-ensemble de `success` avec `delaySeconds > 0` et dans la
  tolérance), `missed` (échéance hors tolérance), `duplicate` (rejeu/collision), `error` (échec
  technique). Aucun label de restaurant ni de donnée personnelle.

### Configuration entre deux échéances

Chaque instantané est conservé tel quel. Si les horaires changent entre J−2 et J−1, le second relevé
porte une nouvelle empreinte et `configurationChangedOnService` est vrai à la capture ; la lecture
signale `configurationChangedOnTargetService` et ne mélange pas les empreintes dans les comparables ou
la progression. Un service supprimé ou dont l'index a disparu renvoie `SERVICE_DEPLACE` en lecture.

### Fichiers

- `apps/api/src/modules/service-book-memory/service-book-memory.constants.ts`
- `apps/api/src/modules/service-book-memory/service-book-memory.deadlines.ts`
- `apps/api/src/modules/service-book-memory/service-book-memory.capture.ts`
- `apps/api/src/modules/service-book-memory/service-book-memory.read.ts`
- `apps/api/src/modules/service-book-memory/service-book-memory.runner.ts`
- `apps/api/src/modules/service-book-memory/service-book-memory.worker.ts`
- `apps/api/src/modules/service-book-memory/index.ts`
- `packages/database/prisma/migrations/20261221163000_service_book_snapshots/migration.sql`
- `packages/database/prisma/schema.prisma` (modèle `ServiceBookSnapshot`, enum `ServiceBookDeadline`)

## 3. Lecture comparative (service interne)

`ServiceBookMemoryReadService.compare({ restaurantId, operatingDate, serviceId, deadline, now? })`
ou `getServiceBookComparison(...)`. Aucune route publique : Pilotage V2 peut l'importer côté serveur.
La cible est **toujours** un relevé déjà capturé à cette échéance ; le service ne lit jamais les
réservations en direct et n'oppose jamais un carnet de 19 h à une historique de 16 h.

### Politique V1

- Compare au même établissement, même empreinte, même échéance, même `definitionVersion` ;
- fenêtre de 12 semaines avant la date cible, 8 occurrences valides les plus récentes ;
- expose le nombre de comparables, la médiane (moyenne des deux valeurs centrales si pair), l'écart
  `target.confirmedCovers − médiane`, les valeurs utilisées, min/max, l'instant de référence
  (`plannedAt`, `measuredAt`, `delaySeconds`) et le motif d'indisponibilité éventuel ;
- seuils : `< 4` → `HISTORIQUE_INSUFFISANT` ; `4–7` → `CONSTAT_DESCRIPTIF` ; `>= 8` →
  `COMPARAISON_COMPLETE` ; cible absente → `MESURE_MANQUANTE` avec `missingReason`
  (`SERVICE_FERME`, `SERVICE_DEPLACE`, `MESURE_PAS_ENCORE_DUE`, `COLLECTE_ABSENTE`,
  `HORAIRES_INDISPONIBLES`, `RESTAURANT_INTROUVABLE`) ;
- à partir de 8 comparables seulement : `progression` calcule les variations entre échéances
  (`J_MINUS_2 → J_MINUS_1`, `J_MINUS_1 → H_MINUS_2`) sur les services comparables disposant des
  **deux** relevés ; les paires incomplètes sont ignorées (jamais complétées par zéro) ; chaque
  variation est calculée service par service avant la médiane ;
- aucun champ de recommandation, aucun seuil d'alerte, aucune conclusion « campagne ».

### Exemple de sortie typée (Pilotage)

```json
{
  "restaurantId": "rest_...",
  "operatingDate": "2026-12-25",
  "serviceId": "svc:2026-12-25:1",
  "deadline": "J_MINUS_1",
  "status": "COMPARAISON_COMPLETE",
  "missingReason": null,
  "target": {
    "serviceId": "svc:2026-12-25:1",
    "operatingDate": "2026-12-25",
    "deadline": "J_MINUS_1",
    "definitionVersion": 1,
    "comparisonFingerprint": "64-hex…",
    "comparisonParams": {
      "weekday": 5,
      "openingTime": "19:00",
      "closingTime": "23:00",
      "crossesMidnight": false,
      "durationMinutes": 240,
      "timezone": "Europe/Paris"
    },
    "plannedAt": "2026-12-24T15:00:00.000Z",
    "measuredAt": "2026-12-24T15:01:12.000Z",
    "delaySeconds": 72,
    "confirmedReservations": 14,
    "confirmedCovers": 42,
    "pendingReservations": 2,
    "pendingCovers": 5
  },
  "reference": {
    "plannedAt": "2026-12-24T15:00:00.000Z",
    "measuredAt": "2026-12-24T15:01:12.000Z",
    "delaySeconds": 72
  },
  "comparables": {
    "count": 8,
    "windowWeeks": 12,
    "maxOccurrences": 8,
    "values": [
      {
        "operatingDate": "2026-12-18",
        "serviceId": "svc:2026-12-18:1",
        "measuredAt": "2026-12-17T15:00:00.000Z",
        "confirmedReservations": 13,
        "confirmedCovers": 38,
        "pendingReservations": 1,
        "pendingCovers": 2
      }
    ],
    "medianConfirmedCovers": 38,
    "medianPendingCovers": 4,
    "gapConfirmedCovers": 4,
    "minConfirmedCovers": 30,
    "maxConfirmedCovers": 46
  },
  "progression": [],
  "configurationChangedOnTargetService": false
}
```

### Exemple de texte restaurateur

> Vendredi 25 décembre, service du soir : **42 couverts confirmés** jeudi à 16 h (relevé à 16 h 01),
> contre **38 en médiane** sur les 8 derniers vendredis comparables (fourchette 30 à 46).

### Cas où il faut rester silencieux

- `status = HISTORIQUE_INSUFFISANT` (< 4 comparables) : « Historique insuffisant : 3 services
  comparables au maximum sur les 12 dernières semaines » — pas de médiane mise en avant, aucune
  recommandation.
- `status = MESURE_MANQUANTE` : « Relevé manquant pour ce service à cette échéance (collecte absente) »
  ou « Service fermé / déplacé » — jamais afficher 0.
- `configurationChangedOnTargetService = true` : signaler que les horaires ont changé entre deux
  échéances et ne pas comparer les relevés d'empreintes différentes.
- Aucune comparaison d'un carnet en direct avec un relevé d'une autre échéance.

### Comment évaluer plus tard ATTENDRE / EXAMINER

Ces sorties ne sont pas implémentées dans ce lot. Lorsque l'historique réel sera suffisant (plusieurs
mois de relevés), les évaluer par backtest sur des services passés : pour chaque service S, calculer
la comparaison avec uniquement les occurrences antérieures à S (même fenêtre de 12 semaines), puis
mesurer l'erreur médiane absolue entre la médiane prédite et le relevé final à l'échéance, la
proportion de services où la sortie aurait changé une décision, et la stabilité par jour/service. Un
seuil éventuel devra être fixé sur ces données et par le restaurateur, pas a priori. Une comparaison
avec témoin de campagne (`fill-service` / `HOLDOUT_RATE`) peut mesurer l'effet d'une action, pas
seulement le rythme.

## 4. Activation et arrêt

État livré : **code prêt, collecte inactive, historique vide**.

1. Relire et appliquer la migration additive `20261221163000_service_book_snapshots` sur la base
   cible (non appliquée ici ; sauvegarde et revue SQL selon les règles du dépôt). Régénérer le client
   Prisma (`pnpm db:generate`).
2. Poser la liste des retraits (`""` s'il n'y en a aucun) et simuler la purge, selon
   [la procédure de conservation](../runbooks/service-book-memory-retention.md).
3. Activer explicitement : `SERVICE_BOOK_MEMORY_ENABLED=true` **et**
   `SERVICE_BOOK_MEMORY_RESTAURANT_IDS=<ids>` (obligatoire). Redémarrer le process workers
   (les schedulers sont inscrits au boot ; le worker no-op tant que le flag est faux).
4. Vérifier les premiers relevés (capture due, lecture `HISTORIQUE_INSUFFISANT` puis
   `CONSTAT_DESCRIPTIF` après 4 comparables, `COMPARAISON_COMPLETE` après 8).
5. **Arrêt** : repasser `SERVICE_BOOK_MEMORY_ENABLED=false` (le scheduler continue de ticker sans
   effet, aucune ligne n'est écrite ; les lignes existantes restent immuables). Aucun redémarrage
   de l'API n'est nécessaire, seul le process workers lit le flag.

Statuts distincts :

- **code prêt** : modules, migration, tests, doc présents ; typecheck/lint/tests ciblés verts ;
- **collecte active** : flag activé + migration appliquée + worker en marche — **pas fait ici** ;
- **historique suffisant** : au moins 4 comparables valides (constat), 8 pour comparaison et
  progression ; vide au départ.

## 5. Dépendances et limites

- `service-context` est encore **non commité** dans le working tree ; ce module réutilise ses exports
  publics (`resolveOperatingDay`, `computeServiceIndicators`, `isWalkInReservation`, `parseServiceId`,
  `restaurantWallTimeToInstant`, `ResolvedService`) sans les modifier. Si ces exports changent, adapter
  les imports ; ne pas dupliquer la résolution des services.
- **Pilotage V2** (autre agent) n'est pas modifié ici ; le service de lecture est le point de branchement.
  Une carte Pilotage pourra appeler `getServiceBookComparison` côté serveur, sans nouvelle route
  publique.
- La migration n'est appliquée à aucune base partagée ; un test SQL sur base jetable locale vérifie
  l'unicité, le trigger anti-`UPDATE` et les contraintes `CHECK`.
- Profondeur historique **inconnue** (pas d'accès base dans ce lot) ; aucun backfill historique
  volontaire. Le premier relevé chacune des trois échéances démarre l'historique.
- Le test de la contrainte en conditions Prisma réelles (client généré) n'a pas été exécuté sur base
  partagée ; il l'a été en SQL direct sur base jetable.
