# Recette du pilote : invitation et rythme

État au 28 décembre 2026, branche `codex/studio-pilote-marketing`, départ `dd261b79`. Rien n'est commité, déployé, activé ni envoyé.

## Verdicts

| Question                                                            | Verdict                                                                                                                                                                                             |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ouvrir un essai e-mail limité à des adresses de test consentantes ? | **Oui, sur staging, après livraison des quatre corrections ci-dessous et de l'[isolement de l'essai](ESSAI-ISOLE.md).** Pas avec le code de `main` au 28 décembre. La production se décide ensuite. |
| Démarrer les relevés du rythme pour un établissement volontaire ?   | **Pas encore.** Le relevé est fiable et fermé par défaut, mais la durée de conservation n'est pas décidée et aucune purge n'existe.                                                                 |

Les deux essais sont indépendants. Un gérant peut préparer et programmer son annonce sans aucun relevé du rythme : c'est l'état de la recette complète.

## Rejouer

```bash
bash docs/studio/recette-pilote/rejouer.sh
```

Ajoutez `chaine`, `concurrence`, `departs`, `essai`, `reprise`, `rapport` ou `rythme` pour une seule partie ; `CHARGE=1 … charge` mesure de 100 à 10 000 destinataires (quelques minutes, hors du passage ordinaire). Il faut Postgres 16, Redis, Node et les paquets du dépôt. Le script crée une base et un Redis neufs sur des ports libres, puis les efface. Il ne lit aucun `.env`. Les comptes attendus et observés sont réécrits dans [`comptes/`](comptes/).

## Ce que la recette prouve, et ce qu'elle simule

C'est une **simulation technique** : aucun e-mail n'est parti et aucun gérant n'a participé. L'**essai technique** reste à faire avec de vraies boîtes de test. L'**essai humain** viendra ensuite : un gérant qui relit et lance seul.

| Réel (code du produit)                                                                                                                            | Simulé                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Routes du gérant, accord des clients, file et programme d'envoi, retours signés, lien suivi, réservation publique, Salle, rapport, désinscription | Resend (serveur local), l'heure, la connexion du gérant (mode démo), la création des restaurants                                          |
| Collecteur du rythme, sa file, sa lecture, le lecteur de l'arbitre, la base et ses verrous                                                        | Les réservations du carnet et le changement d'horaires (écrits en base), les heures de passage, la coupure du programme d'envoi, la purge |

Toute connexion hors de la machine est bloquée et comptée : 0 tentative.

## Matrice des preuves

| Sujet                     | Résultat observé                                                                                                                                  | Détail                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Chaîne complète à 17 €    | 6 clients, 5 accords, 5 e-mails acceptés, 4 livrés, 1 rejeté, 3 clics, 3 réservations par le lien, 1 annulée, 1 absence, **1 visite honorée**     | [`chaine`](comptes/chaine.md)   |
| Réservation directe       | Une personne invitée qui réserve sans le lien n'est pas comptée                                                                                   | `chaine`                        |
| Désabonnement             | Pris en compte entre la programmation et l'envoi ; ouvrir le lien ne suffit pas, il faut confirmer                                                | `chaine`                        |
| Double retour             | Compté une fois ; les retours tardifs ne font pas reculer un message livré                                                                        | `chaine`                        |
| Autre établissement       | 0 message, 0 lien, 0 conversion, rapport illisible (404)                                                                                          | `chaine`                        |
| Service devenu impossible | Fermeture, délai de réservation dépassé, page dépubliée ou absence de plan avec lien : 0 e-mail et le motif correct                               | [`departs`](comptes/departs.md) |
| 11, 1 et 16               | 11 acceptés, 1 à vérifier, 16 non envoyés ; la reprise n'écrit qu'aux 16                                                                          | `departs`                       |
| Panne                     | Les 3 personnes restantes reçoivent un e-mail, l'envoi incertain n'est pas rejoué                                                                 | `departs`                       |
| Réglage d'envoi           | Coupé : programmation refusée (503) et aucun départ. Après 75 secondes d'essais, l'annonce est suspendue et ne repart pas seule                   | `departs`                       |
| Relevés fermés            | Réglage coupé, liste absente, vide, illisible ou inconnue : 0 relevé                                                                              | [`rythme`](comptes/rythme.md)   |
| Première comparaison      | Sans incident, **9e semaine, à J−2 16 h** (56 jours). Avec une fermeture et une semaine manquée, 11e semaine. Constat descriptif dès 4 références | `rythme`                        |
| Changement d'horaires     | L'historique repart de zéro                                                                                                                       | `rythme`                        |
| Établissement témoin      | 0 relevé ; une voisine à 40 couverts ne change pas la médiane                                                                                     | `rythme`                        |
| Échéances                 | Le collecteur garde J−2, J−1 et H−2. L'arbitre ne lit que J−2 et H−2. Il n'est branché à aucun écran                                              | `rythme`                        |

« Accepté » veut dire pris en charge par Resend. « Livré » veut dire remis à la messagerie, pas lu. Une réservation est attribuée si elle passe par le lien. Une visite compte quand la Salle a installé puis terminé la table. Rien de cela ne prouve que l'invitation a causé la visite.

## Quatre défauts reproduits puis corrigés

La même recette, rejouée sur le code de départ, échoue sur ces quatre points et sur eux seuls : [`avant-corrections`](comptes/avant-corrections.md).

| Défaut sur `dd261b79`                                                                                            | Correction                                                                |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Une plainte pour spam reçue après la livraison était ignorée. La personne restait invitée                        | La plainte est enregistrée et la personne est écartée des envois suivants |
| Une liste d'adresses de test réduite à une virgule laissait partir tous les e-mails, en s'annonçant active       | Une liste illisible n'autorise personne                                   |
| Une page de réservation dépubliée après la programmation n'arrêtait pas l'envoi. Le lien répondait 404           | L'envoi s'arrête, motif « Les réservations pour ce service sont closes. » |
| Une réponse perdue de Resend était classée « non envoyée ». À la reprise, la même personne recevait deux e-mails | Le résultat devient « à vérifier » et la personne n'est pas rappelée      |

Resend [ne signale une plainte qu'après une livraison](https://resend.com/docs/webhooks/event-types) et [ne garantit pas l'ordre des retours](https://resend.com/changelog/webhook-event-visibility) : le premier défaut touchait donc le cas normal.

## Limites reproduites, non corrigées

- **Texte périmé.** Un brouillon repris ne part plus sans nouveau service relu ([lot 2](REPRISE.md)), mais le texte lui-même n'est pas vérifié.
- **Prix et photo.** Un brouillon repris plus tard n'est pas comparé à la carte publiée, et le droit d'utiliser une photo n'est pas enregistré. Constat de l'agent chargé de l'invitation, non rejoué ici. Pendant l'essai, relisez le prix juste avant l'envoi et n'utilisez que vos propres photos.
- **Disponibilité.** Elle est vérifiée pour deux couverts. Un groupe de quatre peut recevoir l'annonce sans pouvoir réserver.
- **Revenu.** Une réservation web n'a pas de montant. Le rapport le dit désormais (`revenueCoverage`, [lot 3](REVENU-ET-TEST.md)), mais l'écran affiche encore 0 € : ne lisez pas ce chiffre pendant le pilote.
- **Hors essai.** Les envois demandent `MARKETING_SENDS_ALL_RESTAURANTS=true` ; une liste d'adresses absente ne filtre alors rien. Pendant un essai, elle ferme tout.
- **Annonce sans service visé.** Le contrôle de la page dépubliée ne s'y applique pas. Le pilote utilise une annonce qui vise un service.

## Essai e-mail

| Prérequis prouvés ici                                                   | Vérifications externes restantes                                                                                             | Responsable                    |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Liste d'adresses, désabonnement, plainte, retours, reprise, attribution | Corrections relues, fusionnées et déployées                                                                                  | Hamza décide, un agent exécute |
| Réglage coupé : aucun départ                                            | Domaine `news.suppernote.com`, retours signés et secrets, étapes A1 à A6 du [guide](../../runbooks/marketing-email-pilot.md) | Hamza                          |
|                                                                         | Accord de 3 ou 4 testeurs, dont Hamza ; adresses gardées hors du dépôt                                                       | Hamza                          |
|                                                                         | Aucune autre annonce programmée ni automatisation active                                                                     | Hamza, dans le tableau de bord |

**Respecter le verrou.** Le profil de production refuse tout déploiement si `MARKETING_SENDS_ENABLED=true` figure dans le fichier de réglages. Il ne bloque pas un envoi. Il lit le fichier, pas les réglages du programme en cours. Le profil reste inchangé, et l'essai tient dans une fenêtre courte :

1. Aucun déploiement en cours. Poser l'établissement et la liste d'adresses, recharger l'API et le programme d'envoi, vérifier `pilot=THIS_RESTAURANT`.
2. Ouvrir les envois, envoyer une annonce à la liste, contrôler les boîtes.
3. Couper, recharger les deux programmes, vérifier `sendsEnabled=false`, puis lancer `DEPLOY_ENV=prod pnpm verify:product-gates` sur le serveur.

Pendant l'essai, une annonce d'un autre restaurant est retenue, sans perdre de destinataire. Coupez les envois **avant** de retirer la ligne de l'essai.

**Arrêt immédiat** si une adresse hors liste est appelée, si une personne reçoit deux e-mails, si un désinscrit est rappelé, si un envoi reste « à vérifier » ou si les retours n'arrivent pas.

**Marche arrière.** Couper le réglage, recharger, puis annuler les annonces encore programmées. Un e-mail parti ne se rappelle pas. Une désinscription ou une plainte ne s'efface jamais.

## Relevés du rythme

| Prérequis prouvés ici                                                           | Vérifications externes restantes                                  | Responsable                    |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------ |
| Fermé par défaut, borné à la liste, établissements séparés                      | Durée de conservation (arbitrage 2), puis purge écrite et essayée | Hamza décide, un agent écrit   |
| Relevés immuables, sans nom ni coordonnée                                       | Accord écrit de l'établissement volontaire                        | Hamza et le restaurateur       |
| Retrait : plus aucun relevé ; effacement de ses seules lignes, sans autre effet | Table présente sur la base visée ; horaires et fermetures à jour  | Un agent, puis le restaurateur |

Le verrou de livraison **ignore** ce réglage : seule la liste protège.

**Conservation proposée, non décidée : 126 jours après la date du service.** La comparaison lit 84 jours au plus. Six semaines d'évaluation ajoutent 42 jours. Dans la simulation, une purge à 84 jours efface 9 relevés à la fin de l'évaluation et l'avis ne peut plus être revérifié. À 126 jours, il reste vérifiable. À 56 jours, une semaine manquée suffit à perdre la comparaison. Les sauvegardes gardent les lignes effacées jusqu'à leur propre expiration.

**Arrêt** si un relevé apparaît pour un établissement hors liste, si l'établissement retire son accord, ou si plus de quatre semaines manquent sur douze.

**Marche arrière.** Retirer l'établissement de la liste et recharger le programme de relevé. Avec son accord, effacer ses lignes en les comptant avant et après.

Pendant le pilote, le rythme reste une observation : aucun message au gérant n'en découle.

## Trois arbitrages pour Hamza

1. **Livrer les quatre corrections, puis ouvrir une fenêtre d'essai ?** Recommandé : oui, sur staging d'abord, puis une fenêtre courte en production, sans toucher au profil de livraison.
2. **Garder les relevés 126 jours, avec effacement au retrait ?** Recommandé : oui. La purge s'écrit ensuite, avant tout relevé réel.
3. **Reprise d'une annonce expirée.** Décidé le 28 décembre : elle sert de modèle et exige un nouveau service, relu. Voir le [lot 2](REPRISE.md).
