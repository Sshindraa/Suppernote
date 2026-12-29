# Recette de staging et premier e-mail réel

État au 28/12/2026 au soir. Branche de la PR 939 (`20bf9aab`) déployée sur **staging seulement** ; la
production reste sur `main`. Aucun envoi, aucune activation. Depuis la recette : restaurant pilote posé
sur staging, processus de staging recréés (même liste de test pour l'API et les workers), deux défauts
d'écran corrigés et vérifiés.

## Prérequis lus (états seuls, aucune valeur)

| Contrôle                                                     | Staging                                                                                        | Production                    |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ----------------------------- |
| Verrou global des envois                                     | configuré : fermé                                                                              | absent : fermé par défaut     |
| Ouverture à tous les restaurants                             | absent                                                                                         | absent                        |
| Restaurant pilote                                            | configuré (La Cantine du Coin)                                                                 | absent                        |
| Liste blanche marketing                                      | configuré                                                                                      | configuré                     |
| Liste blanche générale de test                               | configuré, mais **ne couvre pas** la liste marketing                                           | absent                        |
| Expéditeur marketing                                         | configuré                                                                                      | configuré                     |
| Clé du fournisseur                                           | configuré (limitée à l'envoi)                                                                  | configuré (limitée à l'envoi) |
| Secret de désinscription, attribution, registre d'opposition | configuré                                                                                      | configuré                     |
| Liens de désinscription et de réservation                    | configuré : pointent cet environnement                                                         | configuré                     |
| Secret du webhook                                            | configuré                                                                                      | configuré                     |
| Webhook déclaré chez Resend                                  | non vérifiable avec la clé ; **aucun retour e-mail jamais enregistré** (4 acceptés, 0 délivré) | non vérifiable                |
| Campagnes programmées ou en cours, automatisations actives   | aucune                                                                                         | aucune                        |

DNS de `news.suppernote.com` : DKIM, SPF et retour présents ; DMARC `p=none` hérité du domaine.

## Parcours rejoué, envois fermés (La Cantine du Coin, données fictives)

| Étape                                                        | Résultat                                                                                          |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Préparer une invitation au dîner du 30/12                    | OK                                                                                                |
| Choix automatique                                            | 11 sur 12, motif de l'écarté affiché                                                              |
| Retirer un client puis passer au 31/12                       | OK, le retrait est conservé                                                                       |
| Enregistrer, rouvrir le brouillon                            | données intactes en base ; l'écran affiche « Écrire un message libre » sans le service ni la date |
| Aperçu du message                                            | OK                                                                                                |
| Disponibilités (« Remplir un service », page de réservation) | OK : lundi fermé, 28 places le 30/12, créneaux ouverts par le lien                                |
| Rapports existants (Chez Suppernote)                         | OK ; « 0 délivrés » partout, faute de retour du fournisseur                                       |

Les deux défauts d'écran vus pendant la recette (brouillon rouvert sans objectif ni date, boutons d'envoi
actifs alors que les envois sont fermés) sont corrigés. Le brouillon d'essai « dîner du jeudi 31 décembre »
reste sur la Cantine.

## Ce qu'il manque pour le premier e-mail

1. Une adresse de test **créée pour cet essai**, sans votre nom : staging est une démo publique, tout ce
   qu'on saisit dans l'application y est lisible sans connexion.
2. Les réglages de staging ci-dessous (environ 5 minutes).
3. Dans l'application : un client d'essai à cette adresse, et l'adresse du gérant de la Cantine
   (aujourd'hui fictive) remplacée par la vôtre.
4. Pour voir la livraison et les rebonds, pas pour recevoir : le webhook chez Resend.

Coût : 0 €. L'offre gratuite Resend couvre 100 e-mails par jour et 3 000 par mois
([tarifs](https://resend.com/pricing)) ; l'offre réellement souscrite n'a pas été vérifiée. Le plafond de
l'application est de 40 e-mails marketing par jour.

Risque : le message peut arriver dans les indésirables (domaine créé en novembre 2026, essai du 23/12 en
indésirables). Staging est public : pendant la fenêtre, un visiteur peut déclencher un envoi, mais
seulement vers les adresses autorisées.

## Ouverture (dans l'ordre ; aucune fusion sur `main` pendant la fenêtre, elle redéploierait staging)

Webhook (facultatif mais conseillé), dans Resend : `https://api-staging.suppernote.com/marketing/webhooks/resend`,
événements `email.sent`, `delivered`, `bounced`, `complained`, `failed`, `suppressed`, sans `opened` ni
`clicked`. Son secret va dans `RESEND_WEBHOOK_SECRET` du `.env` de staging, saisi directement sur le serveur.

Sur le serveur (`ssh suppernote`, session neuve) :

```bash
cd /opt/suppernote-staging && git log --oneline -1   # doit citer 20bf9aab
cp -p apps/api/.env apps/api/.env.avant-essai
nano apps/api/.env
#   (MARKETING_PILOT_RESTAURANT_ID est déjà posé)
#   MARKETING_RECIPIENT_ALLOWLIST=<adresses de test>
#   EMAIL_TEST_ALLOWLIST=<les mêmes adresses>
#   MARKETING_SENDS_ENABLED=true
pm2 delete suppernote-staging-api suppernote-staging-workers
pm2 start infra/ecosystem.staging.config.js --only suppernote-staging-api,suppernote-staging-workers
pm2 save
```

`delete` puis `start` est nécessaire : un simple redémarrage garderait l'ancienne liste de test figée.

Dans [le tableau de bord de staging](https://staging.suppernote.com/dashboard/marketing), établissement
La Cantine du Coin :

1. Réglages : adresse du gérant = votre adresse de test.
2. Sur `/book/la-cantine-du-coin-essai`, réservez avec l'adresse de test en cochant la case e-mail, puis
   **annulez** la réservation (sinon le client est « attendu » et écarté).
3. Fiche du client : étiquette `pilote-email`. Segments : « Pilote e-mail » sur cette étiquette.
4. Nouvelle campagne « Remplir un service » sur un soir ouvert, « Choisir un groupe moi-même » =
   « Pilote e-mail ». Effectif attendu : le nombre d'adresses de test, sinon arrêtez.
5. « M'envoyer un test » : premier e-mail, liens sans effet.
6. « Envoyer » entre 8 h et 20 h : la vraie invitation. Ouvrez-la, suivez le lien de réservation puis le
   lien de désinscription ; lisez le rapport.

## Arrêt immédiat (au moindre doute)

```bash
cd /opt/suppernote-staging && sed -i 's/^MARKETING_SENDS_ENABLED=.*/MARKETING_SENDS_ENABLED=false/' apps/api/.env && pm2 delete suppernote-staging-api suppernote-staging-workers && pm2 start infra/ecosystem.staging.config.js --only suppernote-staging-api,suppernote-staging-workers && pm2 save
```

## Fermeture (aussitôt après)

```bash
cd /opt/suppernote-staging && mv apps/api/.env.avant-essai apps/api/.env
pm2 delete suppernote-staging-api suppernote-staging-workers
pm2 start infra/ecosystem.staging.config.js --only suppernote-staging-api,suppernote-staging-workers
pm2 save
```

Si le secret du webhook a été changé, le reporter après la restauration. Vérifier ensuite : bandeau
« Envois désactivés » sur la page Marketing. Remettre l'adresse du gérant de la Cantine et effacer le
client d'essai (l'adresse reste sinon lisible sur la démo).
