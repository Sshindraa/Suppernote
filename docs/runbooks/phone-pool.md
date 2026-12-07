# Pool de numéros Telnyx — opérations

Le pool `telnyx_numbers` contient les numéros Suppernote réservés (`FREE`, `ASSIGNED`, `QUARANTINE`). Une création de restaurant réserve une ligne libre dans la transaction PostgreSQL, puis vérifie la ligne via `checkPhoneLine` après le commit. Si le pool est vide ou Telnyx indisponible, l’inscription reste réussie et le restaurant conserve son numéro provisoire avec `LINE_PENDING` ; aucun numéro n’est promis côté API.

## Préparation

La commande se lance depuis la racine du monorepo. Les variables sont lues depuis `apps/api/.env` par Node ; ne les affichez pas et ne les recopiez pas dans une commande ou un ticket. `add` nécessite `TELNYX_API_KEY` et `TELNYX_CONNECTION_ID`. L’absence de `TELNYX_CONNECTION_ID` provoque un refus explicite : `TELNYX_APP_ID` n’est pas un substitut.

```zsh
pnpm --filter @suppernote/api ops:phone-pool -- status
```

Cette commande affiche l’inventaire et ses compteurs. `status --check` vérifie chaque ligne `FREE` par les contrôles Telnyx, sans appel téléphonique :

```zsh
pnpm --filter @suppernote/api ops:phone-pool -- status --check
```

## Réapprovisionnement

Après avoir confirmé dans Telnyx que le numéro Suppernote existe et est `active`, la commande suivante le lie à l’application d’appel indiquée par `TELNYX_CONNECTION_ID`, puis l’ajoute au pool en `FREE` :

```zsh
pnpm --filter @suppernote/api ops:phone-pool -- add <NUMERO_E164_ACTIF>
```

Plusieurs numéros E.164 peuvent être ajoutés dans le même geste. La vérification de disponibilité dans Telnyx précède toute écriture ; un numéro déjà utilisé par un restaurant, attribué ou en quarantaine est refusé. La création est idempotente pour une entrée `FREE` existante.

**Important :** `TELNYX_CONNECTION_ID` est absent de la production mesurée le 7 décembre 2026. La carte ops `t_8d4aca62` porte son ajout après confirmation de Hamza. Ne lancez pas `add` en production avant cette étape ; n’utilisez jamais le numéro du pilote déjà en service pour réapprovisionner le pool.

## Quarantaine et backfill

`release` ne libère qu’une ligne `QUARANTINE` sans restaurant associé, après vérification opérateur de son état chez Telnyx :

```zsh
pnpm --filter @suppernote/api ops:phone-pool -- release <NUMERO_E164>
```

`import-assigned` est une commande de backfill idempotente des lignes déjà reliées à un restaurant mais absentes du pool. Elle n’a pas été exécutée dans cette carte et ne doit pas être lancée sur une base partagée sans plan de migration et confirmation explicite.

```zsh
pnpm --filter @suppernote/api ops:phone-pool -- import-assigned
```

## Garde de base

Toutes les commandes qui écrivent (`add`, `release`, `import-assigned`) refusent une `DATABASE_URL` dont l’hôte n’est ni `localhost` ni `127.0.0.1`, sauf présence explicite de `--confirm-production`. Cette exception est un garde technique, pas une autorisation d’opérer : toute écriture distante requiert l’approbation du responsable et un changement de carte dédié. `status` est en lecture seule et ne requiert pas le drapeau.

Pour la recette locale, réserver une base PostgreSQL jetable nommée `sokar_phone_pool`, appliquer les migrations avec `prisma migrate deploy`, puis lancer :

```zsh
PHONE_POOL_TEST_DATABASE_URL='postgresql://<local-user>@localhost:5432/sokar_phone_pool' \
  pnpm --filter @suppernote/api exec vitest run \
  src/modules/provisioning/__tests__/phone-pool.integration.test.ts
```

Le test vérifie les réservations concurrentes, l’épuisement, l’idempotence, les contraintes d’unicité et les commandes `status`/`add` avec Telnyx simulé. Il garde une vérification d’hôte et de nom de base et supprime ses fixtures après chaque scénario. Aucun achat ni appel téléphonique n’est effectué.
