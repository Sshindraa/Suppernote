# Conservation des relevés du carnet

Les relevés (`service_book_snapshots`) ne portent que des comptes par service. Ils se gardent
**126 jours après la date locale du service**, et un établissement retiré perd tous les siens. Les
réservations ne sont jamais touchées. État livré : collecte coupée, purge coupée.

## Réglages

| Réglage                             | Effet                                                                                              |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| `SERVICE_BOOK_MEMORY_PURGE_MODE`    | `off` (défaut), `simulate` (journalise les volumes), `delete` (efface)                             |
| `SERVICE_BOOK_MEMORY_WITHDRAWN_IDS` | Établissements retirés. `""` = aucun. **Ligne absente ou illisible : rien n'est relevé ni effacé** |
| `SERVICE_BOOK_MEMORY_ENABLED`       | Collecte. Indépendante de la purge : la couper ne suspend pas les effacements dus                  |

La purge tourne chaque jour à 4 h, heure de Paris, dans le processus des tâches de fond. Un échec, même
sur un seul établissement, fait échouer la tâche (`SERVICE_BOOK_PURGE_INCOMPLETE`) après avoir traité les
autres ; la rejouer est sûr.

Un changement de réglage demande de recharger ce processus.

## Ouvrir la purge

1. Poser `SERVICE_BOOK_MEMORY_WITHDRAWN_IDS=""` (ou la liste) et `SERVICE_BOOK_MEMORY_PURGE_MODE=simulate`.
2. Compter sans attendre la nuit, depuis `apps/api` :

   ```bash
   pnpm --filter @suppernote/api ops:service-book-purge
   ```

3. Relire les volumes, établissement par établissement. `concerned` compte les relevés à effacer.
4. Après accord, passer à `delete`.

## Retirer un établissement

1. Ajouter son identifiant à `SERVICE_BOOK_MEMORY_WITHDRAWN_IDS` et recharger. La collecte s'arrête pour
   lui, même s'il reste dans la liste autorisée : le retrait l'emporte.
2. **Reporter la liste dans la copie hors serveur** (ci-dessous).
3. Simuler puis effacer, sans attendre la nuit : `ops:service-book-purge`, puis la même commande avec
   `--confirm`.

## Conserver la liste hors du serveur

La liste ne vit ni dans la base ni dans les sauvegardes : restaurer la base ne doit pas faire oublier un
retrait. Elle se perdrait avec le serveur, dont le fichier de réglages n'est pas sauvegardé.

- Tenir une copie dans le gestionnaire de mots de passe du responsable (note « Suppernote, retraits de la
  mémoire du carnet ») : une ligne par retrait, avec la date, l'identifiant et la demande d'origine.
- Ne jamais la mettre dans le dépôt Git : il est public.
- La mettre à jour le jour même de chaque retrait. Elle ne fait que grandir.

## Après la restauration d'une sauvegarde

Une sauvegarde ancienne ramène des relevés expirés et ceux d'établissements retirés depuis.

1. Avant de relancer les processus : `SERVICE_BOOK_MEMORY_ENABLED=false`.
2. Recopier la liste des retraits depuis la copie hors serveur, et la comparer à celle du serveur.
3. Simuler avec `ops:service-book-purge`, relire, puis effacer avec `--confirm` après accord.
4. Relancer la simulation : elle ne doit plus rien trouver. La collecte peut alors rouvrir.

Un retour à une version antérieure à cette purge n'applique plus les retraits : couper la collecte avant.

## Ce qui est vérifié

Tests unitaires et PostgreSQL jetable : rejeu, deux passages simultanés, reprise après échec partiel,
changements d'heure, isolation, retrait prioritaire, lignes restaurées, réservations intactes, script en
simulation puis avec `--confirm`. Non essayé : un serveur réel et une vraie restauration de production.
