# Stabilisation du socle marketing avant le premier essai

Complète [`09-SELECTION-DESTINATAIRES.md`](09-SELECTION-DESTINATAIRES.md). Rien n'a été envoyé, activé
ni déployé pour l'écrire.

## Comportements à l'envoi (pour l'interface)

Vérifiés sur PostgreSQL avec un fournisseur simulé
(`marketing-send-failures.postgres.integration.test.ts` ; service complet ou passé :
`expired-service-send.test.ts`). « Reprise » veut dire « Reprendre en brouillon » : le gérant relit,
rien ne repart seul, et la reprise n'inclut ni un message accepté ni un résultat inconnu.

| Cas                                                   | Statut de la campagne                                      | Motif (`lastErrorCode`)                     | Messages                                                    | Reprise                                                   |
| ----------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------- |
| Une adresse refusée, les autres partent               | `FAILED` à la fin                                          | erreur du fournisseur                       | la refusée `FAILED`, les autres `ACCEPTED`                  | non : la personne reste à inviter dans une autre campagne |
| Refus répété du fournisseur (quota, clé, domaine)     | `PAUSED` après 3 échecs d'affilée                          | `TARGET_SERVICE_SEND_INTERRUPTED`           | 3 `FAILED` certains, le reste `PENDING`                     | oui, les refusés compris                                  |
| Résultat inconnu (délai, réponse perdue, erreur 5xx)  | `PAUSED` après 3 échecs d'affilée                          | `TARGET_SERVICE_SEND_INTERRUPTED`           | 3 `FAILED` « à vérifier », le reste `PENDING`               | oui, sans les « à vérifier »                              |
| Lecture en panne (base, registre des désinscriptions) | `PAUSED` après les 5 essais de la file (environ 75 s)      | `TARGET_SERVICE_SEND_INTERRUPTED`           | rien de consommé                                            | oui, complète                                             |
| Processus arrêté en plein envoi (redéploiement)       | reste `SENDING`, puis se clôt environ 15 minutes plus tard | `STALE_CLAIM_MANUAL_REVIEW`                 | au plus un « à vérifier » par envoi en cours, le reste part | rien à reprendre                                          |
| Heure d'envoi passée (8 h à 20 h)                     | `PAUSED`                                                   | `CAMPAIGN_OUTSIDE_HOURS`                    | le reste `PENDING`                                          | oui                                                       |
| Service complet, fermé, passé                         | `PAUSED`                                                   | `TARGET_SERVICE_FULL`, `_CLOSED`, `_ENDED`… | le reste `PENDING`                                          | oui                                                       |
| Personne écartée au dernier contrôle                  | inchangé                                                   | —                                           | `CANCELLED` avec son motif                                  | —                                                         |

Relance VIP : au lieu de `PAUSED`, elle redevient `READY` avec le même motif et se relance depuis sa page.

Compteurs : `acceptedCount` et `failedCount` de la campagne, et `delivery` + `audience.excludedBeforeSend`
du rapport, couvrent chaque destinataire une seule fois. Un échec certain ne compte pas dans les sept
jours ; un résultat inconnu compte.

Reste pour l'interface : après un processus arrêté, la campagne affiche « Envoi en cours » pendant
environ 15 minutes.

## Livraison

Fusionner sur `main` déploie le staging puis, s'il passe, la production. La fusion **est** la mise en
production.

1. Une seule PR : #939, qui contient #934, #936 et #938. #935 reste à part. Aucune migration, aucune
   dépendance, aucun réglage obligatoire.
2. Avant de fusionner, lire dans `apps/api/.env` de production, sans rien changer :
   `MARKETING_SENDS_ENABLED` absent ou `false`, `MARKETING_SENDS_ALL_RESTAURANTS` absent ; et vérifier
   qu'aucune campagne n'est `SCHEDULED` ou `SENDING`.
3. Staging : `readiness.sendsEnabled=false`, parcours brouillon et aperçu, rapport avec ses motifs. Le
   départ lui-même n'y est pas rejoué : il l'est par la recette locale.
4. Retour arrière : `bash scripts/deploy.sh --env prod --confirm-production rollback` (application
   seule, sans base). Les campagnes suspendues restent lisibles par la version précédente.
5. Fenêtre d'essai : [`marketing-email-pilot.md`](../runbooks/marketing-email-pilot.md) §5, avec
   `MARKETING_PILOT_RESTAURANT_ID` et `MARKETING_RECIPIENT_ALLOWLIST`. Tant que
   `MARKETING_SENDS_ENABLED=true`, **tout déploiement de production est refusé** : fenêtre courte,
   aucune fusion pendant ce temps, puis `false`.

## Mesures

Chiffres : [`recette-pilote/comptes/charge.md`](recette-pilote/comptes/charge.md). Rejouer :
`CHARGE=1 bash docs/studio/recette-pilote/rejouer.sh charge`. Une machine de développement, pas le
serveur.

- Le traitement coûte environ 10 ms et 42 requêtes par destinataire. Le débit est fixé par l'espacement
  entre deux e-mails (150 ms, partagé avec les confirmations) : 1 000 destinataires en 2 min 30,
  10 000 en 25 min. Rien n'a été optimisé.
- Bien avant cela, les plafonds du fournisseur s'appliquent : 40 e-mails marketing par jour
  (`MARKETING_EMAIL_DAILY_BUDGET`) sur une offre Resend de 100 par jour.
- Mémoire du worker seul : 552 Mo au plus à 10 000, sans l'espacement. La limite de
  `suppernote-workers` est de 700 Mo pour tous les workers : à mesurer sur le serveur avant de dépasser
  quelques milliers de destinataires.
- Réservations en ligne pendant un envoi de 3 000 : pas de différence mesurable.

## Parcours du restaurateur, fin à fin (28/12, PR en brouillon)

- Reprise : service passé, nouveau service, relecture cochée, puis enregistrement ; le serveur garde les
  seuls clients jamais contactés.
- Résultats : sélectionnés, écartés, acceptés, livrés, non confirmés, incertains, refusés, non envoyés,
  réservations, couverts, visites et chiffre d'affaires associé, sans jamais compter l'inconnu à 0 €.
  Le compteur de la liste ne compte plus deux fois une visite honorée ni une réservation annulée.
- « Annoncer un plat » : même sélection et mêmes exclusions que « Nouvelle campagne ».
- Anciennes dates : un jour et un repas accolés (« jeudi midi ») ou une date passée qui contredisent le
  service, sans que le même champ cite le bon, bloquent programmation et envoi (`CAMPAIGN_STALE_DATE`).
  Le brouillon s'enregistre. Un jour seul reste un avertissement. Non détecté : « ce soir », « demain ».
- Livraison : sans retour du fournisseur, « en attente » pendant 72 h, puis « suivi indisponible »
  (aussitôt sans secret de webhook). Jamais « non reçu ».
- Aperçu : l'e-mail composé par le serveur, celui qui part.
- Recette : [`comptes/parcours.md`](recette-pilote/comptes/parcours.md),
  `bash docs/studio/recette-pilote/rejouer.sh`.
- Écrans vus avec la vraie API à 375, 390, 820 et 1440, clair et sombre : aucun débordement.
- Non vérifié : vraies messageries (Gmail, Outlook, Apple Mail), retour de livraison du fournisseur,
  droits sur les photos, prix modifié après préparation.
