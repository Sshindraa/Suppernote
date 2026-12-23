# Résultats du banc hors ligne (données fictives)

Produit par `banc.test.ts`, à ne pas modifier à la main. Jeudi 18 mars 2027, heures de Paris, 2 personnes sauf mention. « Reste pour réserver » donne le premier et le dernier créneau encore ouverts.

## A. La réservation est-elle encore possible ?

| Cas                       | Instant      | Faits connus                                                  | Reste pour réserver               | Verdict simulé                                 | Preuve manquante                               |
| ------------------------- | ------------ | ------------------------------------------------------------- | --------------------------------- | ---------------------------------------------- | ---------------------------------------------- |
| A1 déjeuner, délai 24 h   | mer. 16 h 15 | page publique active, créneaux 12 h à 14 h                    | aucune                            | Réservation devenue impossible                 | le lien n’a pas été appelé pour de vrai        |
| A2 dîner, délai 24 h      | mer. 16 h 15 | tables libres sur les 8 créneaux                              | 19:00 : 2 h 45 ; 22:30 : 6 h 15   | Possible, mais 2 h 45 pour le créneau de 19 h  | que le client lise à temps                     |
| A3 dîner, groupe de 6     | mer. 16 h 15 | aucune table seule pour 6, combinaisons non comptées en ligne | aucune                            | Réservation impossible en ligne pour ce groupe | si la maison rapproche des tables au téléphone |
| A4 déjeuner, délai 30 min | mer. 16 h 15 | tables libres                                                 | 12:00 : 19 h 15 ; 14:00 : 21 h 15 | Possible                                       | que le client lise à temps                     |
| A5 dîner, délai 30 min    | mer. 16 h 15 | tables libres                                                 | 19:00 : 26 h 15 ; 22:30 : 29 h 45 | Possible                                       | que le client lise à temps                     |
| A6 dîner complet          | mer. 16 h 15 | toutes les tables prises sur la soirée                        | aucune                            | Absence de besoin (complet)                    | aucune                                         |

## B. À l’échéance de référence (observation seule)

| Cas                   | Instant      | Faits connus                                                              | Reste pour réserver               | Verdict simulé                                                 | Preuve manquante                                            |
| --------------------- | ------------ | ------------------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------- |
| B1 dîner J−2          | mar. 16 h 15 | 6 confirmés, minimum 14 sur 8 jeudis, fin estimée sous le minimum H−2     | 19:00 : 26 h 45 ; 22:30 : 30 h 15 | Retard établi à J−2, consigné sans proposition                 | qu’une invitation changerait quelque chose                  |
| B2 dîner J−1          | mer. 16 h 15 | 10 confirmés, minimum 18 sur 8 jeudis                                     | 19:00 : 2 h 45 ; 22:30 : 6 h 15   | Retard établi à J−1 (règle adaptée, non branchée)              | la normale après 16 h                                       |
| B3 dîner J−2 puis J−1 | mer. 16 h 15 | 6 confirmés mardi, 20 mercredi (minimum 18)                               | 19:00 : 26 h 15 ; 22:30 : 29 h 45 | Absence de besoin : agir mardi aurait sollicité pour rien      | aucune                                                      |
| B4 déjeuner J−2       | mar. 16 h 15 | 6 confirmés (minimum 8), la progression habituelle rejoint le minimum H−2 | 12:00 : 19 h 45 ; 14:00 : 21 h 45 | Attendre, en sachant que la fenêtre en ligne sera fermée à J−1 | que les réservations naturelles arriveront cette semaine-là |
| B5 déjeuner J−1       | mer. 16 h 15 | 6 confirmés (minimum 12), délai 24 h                                      | aucune                            | Réservation devenue impossible, malgré le retard               | aucune                                                      |
| B6 dîner J−1          | mer. 16 h 15 | 14 confirmés et 5 en attente (minimum 18)                                 | 19:00 : 26 h 15 ; 22:30 : 29 h 45 | Absence de besoin pour l’instant : attendre les confirmations  | le sort des demandes                                        |
| B7 dîner J−1          | mer. 16 h 15 | 10 confirmés, 7 références J−1 (8 existent à J−2)                         | 19:00 : 26 h 15 ; 22:30 : 29 h 45 | Comparaison impossible                                         | une huitième mesure à J−1                                   |
| B8 dîner J−1          | mer. 16 h 15 | capture tentée à 16 h 06, hors des 5 min                                  | 19:00 : 26 h 15 ; 22:30 : 29 h 45 | Comparaison impossible                                         | le relevé de mercredi 16 h, jamais reconstitué              |

## C. Relecture à 16 h 14, avant un envoi simulé à 16 h 15 (dîner, retard établi à 16 h)

| Cas                                | Instant      | Faits connus               | Reste pour réserver             | Verdict simulé                  | Preuve manquante                                 |
| ---------------------------------- | ------------ | -------------------------- | ------------------------------- | ------------------------------- | ------------------------------------------------ |
| C1 retard disparu                  | mer. 16 h 14 | 18 confirmés               | 19:00 : 2 h 45 ; 22:30 : 6 h 15 | Absence de besoin : retenu      | aucune                                           |
| C2 lecture absente                 | mer. 16 h 14 | le carnet ne répond pas    | 19:00 : 2 h 45 ; 22:30 : 6 h 15 | Comparaison impossible : retenu | une lecture récente                              |
| C3 conditions réunies en apparence | mer. 16 h 14 | 12 confirmés               | 19:00 : 2 h 45 ; 22:30 : 6 h 15 | Aucun veto, observation seule   | la normale à 16 h 14 : F.1 retiendrait cet envoi |
| C4 demandes en attente             | mer. 16 h 14 | 10 confirmés, 8 en attente | 19:00 : 2 h 45 ; 22:30 : 6 h 15 | Retenu                          | le sort des demandes                             |

## D. Annonce demandée et invitation de remplissage, mêmes faits (dîner, mer. 16 h 14)

| Cas                           | Invitation de remplissage | Annonce demandée   |
| ----------------------------- | ------------------------- | ------------------ |
| service rempli entre-temps    | retenue                   | retenue            |
| prix modifié                  | retenue                   | retenue            |
| droit photo retiré            | retenue                   | retenue            |
| lien indisponible             | retenue                   | retenue            |
| public déjà sollicité         | retenue                   | retenue            |
| reprise après l’heure validée | retenue                   | retenue            |
| retard disparu                | retenue                   | rien ne s’y oppose |
| lecture du carnet absente     | retenue                   | rien ne s’y oppose |

SIMULÉ (règle reprise de F.1, sauf le complet et les 168 h) : une retenue ne repart jamais seule. Le produit actuel fait autrement : son worker envoie une campagne programmée même après son heure (`marketing-campaign.worker.ts`, commentaire « avant ou après sa date »).
