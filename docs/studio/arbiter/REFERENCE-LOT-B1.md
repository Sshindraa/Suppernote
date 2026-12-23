# Référence : les décisions du lot B.1

> Figée avant le lot B.2. Données fictives. Ne pas régénérer.

## 36 situations

| #   | Maison              | Semaine | Jeudi | Avis          | Motif                         | Lien       |
| --- | ------------------- | ------- | ----- | ------------- | ----------------------------- | ---------- |
| 1   | Carmelo             | 1       | 08/10 | Ne rien faire | `MOINS_DE_QUATRE_COMPARABLES` | utilisable |
| 2   | Carmelo             | 2       | 15/10 | Solliciter    | `DEMANDE_DU_GERANT`           | utilisable |
| 3   | Carmelo             | 3       | 22/10 | Ne rien faire | `MOINS_DE_QUATRE_COMPARABLES` | utilisable |
| 4   | Carmelo             | 4       | 29/10 | Solliciter    | `DEMANDE_DU_GERANT`           | utilisable |
| 5   | Carmelo             | 5       | 05/11 | Ne rien faire | `CONSTAT_DESCRIPTIF`          | utilisable |
| 6   | Carmelo             | 6       | 12/11 | Ne rien faire | `CONSTAT_DESCRIPTIF`          | utilisable |
| 7   | Carmelo             | 7       | 19/11 | Ne rien faire | `CONSTAT_DESCRIPTIF`          | utilisable |
| 8   | Carmelo             | 8       | 26/11 | Ne rien faire | `CONSTAT_DESCRIPTIF`          | utilisable |
| 9   | Carmelo             | 9       | 03/12 | Ne rien faire | `DANS_LE_RYTHME`              | utilisable |
| 10  | Carmelo             | 10      | 10/12 | Ne rien faire | `AFFINITE_INCONNUE`           | utilisable |
| 11  | Carmelo             | 11      | 17/12 | Ne rien faire | `AFFINITE_INCONNUE`           | utilisable |
| 12  | Carmelo             | 12      | 07/01 | Solliciter    | `DEMANDE_DU_GERANT`           | utilisable |
| 13  | La Cantine du Coin  | 1       | 08/10 | Ne rien faire | `MOINS_DE_QUATRE_COMPARABLES` | utilisable |
| 14  | La Cantine du Coin  | 2       | 15/10 | Ne rien faire | `MOINS_DE_QUATRE_COMPARABLES` | utilisable |
| 15  | La Cantine du Coin  | 3       | 22/10 | Solliciter    | `DEMANDE_DU_GERANT`           | utilisable |
| 16  | La Cantine du Coin  | 4       | 29/10 | Solliciter    | `DEMANDE_DU_GERANT`           | utilisable |
| 17  | La Cantine du Coin  | 5       | 05/11 | Ne rien faire | `CONSTAT_DESCRIPTIF`          | utilisable |
| 18  | La Cantine du Coin  | 6       | 12/11 | Solliciter    | `DEMANDE_DU_GERANT`           | utilisable |
| 19  | La Cantine du Coin  | 7       | 19/11 | Ne rien faire | `CONSTAT_DESCRIPTIF`          | utilisable |
| 20  | La Cantine du Coin  | 8       | 26/11 | Solliciter    | `DEMANDE_DU_GERANT`           | utilisable |
| 21  | La Cantine du Coin  | 9       | 03/12 | Ne rien faire | `DANS_LE_RYTHME`              | utilisable |
| 22  | La Cantine du Coin  | 10      | 10/12 | Ne rien faire | `DANS_LE_RYTHME`              | utilisable |
| 23  | La Cantine du Coin  | 11      | 17/12 | Ne rien faire | `HABITUDE_EN_LIGNE_INCONNUE`  | bloque     |
| 24  | La Cantine du Coin  | 12      | 24/12 | Solliciter    | `DEMANDE_DU_GERANT`           | utilisable |
| 25  | La Table des Saules | 1       | 08/10 | Ne rien faire | `MOINS_DE_QUATRE_COMPARABLES` | utilisable |
| 26  | La Table des Saules | 2       | 15/10 | Ne rien faire | `MOINS_DE_QUATRE_COMPARABLES` | utilisable |
| 27  | La Table des Saules | 3       | 22/10 | Solliciter    | `DEMANDE_DU_GERANT`           | utilisable |
| 28  | La Table des Saules | 4       | 29/10 | Ne rien faire | `MOINS_DE_QUATRE_COMPARABLES` | utilisable |
| 29  | La Table des Saules | 5       | 05/11 | Ne rien faire | `CONSTAT_DESCRIPTIF`          | utilisable |
| 30  | La Table des Saules | 6       | 12/11 | Ne rien faire | `CONSTAT_DESCRIPTIF`          | utilisable |
| 31  | La Table des Saules | 7       | 19/11 | Ne rien faire | `CONSTAT_DESCRIPTIF`          | utilisable |
| 32  | La Table des Saules | 8       | 26/11 | Ne rien faire | `CONSTAT_DESCRIPTIF`          | utilisable |
| 33  | La Table des Saules | 9       | 03/12 | Solliciter    | `DEMANDE_DU_GERANT`           | utilisable |
| 34  | La Table des Saules | 10      | 10/12 | Ne rien faire | `DANS_LE_RYTHME`              | utilisable |
| 35  | La Table des Saules | 11      | 17/12 | Attendre      | `PROGRESSION_HABITUELLE`      | utilisable |
| 36  | La Table des Saules | 12      | 24/12 | Ne rien faire | `SERVICE_COMPLET`             | bloque     |

## 28 contre-exemples

| Cas                                                                | Avis                    | Motif                        | Lien         |
| ------------------------------------------------------------------ | ----------------------- | ---------------------------- | ------------ |
| Cantine 17/12, demandée, envoi jeudi 10 h 30, intention inconnue   | Vérifier la réservation | `DELAI_BLOQUE_LE_LIEN`       | bloque       |
| Cantine 17/12, demandée, envoi jeudi 10 h 30, délai voulu          | Solliciter              | `INFORMATION_SANS_LIEN`      | bloque       |
| Cantine 17/12, demandée, envoi mercredi 10 h 30                    | Solliciter              | `DEMANDE_DU_GERANT`          | utilisable   |
| Cantine 17/12, restriction d’intention inconnue                    | Ne rien faire           | `HABITUDE_EN_LIGNE_INCONNUE` | bloque       |
| Cantine 17/12, mêmes réservations tardives faites en ligne         | Vérifier la réservation | `DELAI_A_CONFIRMER`          | bloque       |
| Cantine 17/12, réservations tardives prises au téléphone           | Ne rien faire           | `HABITUDE_EN_LIGNE_INCONNUE` | bloque       |
| Cantine 17/12, restriction voulue                                  | Ne rien faire           | `LIEN_BLOQUE`                | bloque       |
| Cantine 17/12, sans aucun blocage                                  | Ne rien faire           | `AFFINITE_INCONNUE`          | utilisable   |
| Carmelo 10/12, 61 contacts sur 86 déjà visés                       | Ne rien faire           | `AFFINITE_INCONNUE`          | utilisable   |
| Carmelo 10/12, aucun habitué du jeudi parmi les 25                 | Ne rien faire           | `AUCUN_HABITUE_LIBRE`        | utilisable   |
| Carmelo 10/12, un seul habitué du jeudi parmi les 25               | Solliciter              | `SOUS_LE_RYTHME`             | utilisable   |
| Carmelo 10/12, sept habitués du jeudi parmi les 25                 | Solliciter              | `SOUS_LE_RYTHME`             | utilisable   |
| Carmelo 17/12, personne de protégé, sept habitués, heure supposée  | Solliciter              | `SOUS_LE_RYTHME`             | utilisable   |
| Carmelo 17/12, sept habitués, envoi déclaré mercredi 09:59         | Attendre                | `PUBLIC_DEJA_SOLLICITE`      | utilisable   |
| Carmelo 17/12, sept habitués, envoi déclaré mercredi 10:00         | Solliciter              | `SOUS_LE_RYTHME`             | utilisable   |
| Carmelo 17/12, sept habitués, envoi déclaré mercredi 10:01         | Solliciter              | `SOUS_LE_RYTHME`             | utilisable   |
| Carmelo 17/12, sept habitués, aucune heure d’envoi                 | Ne rien faire           | `HEURE_D_ENVOI_ABSENTE`      | inverifiable |
| Carmelo 17/12, envoi dès le mardi 16 h                             | Ne rien faire           | `AFFINITE_INCONNUE`          | utilisable   |
| Carmelo 17/12, envoi le mercredi une minute plus tôt               | Ne rien faire           | `AFFINITE_INCONNUE`          | utilisable   |
| Table 17/12, remplissage explicitement suspendu                    | Ne rien faire           | `OBJECTIF_AUTRE`             | utilisable   |
| Table 17/12, suspension expirée                                    | Attendre                | `PROGRESSION_HABITUELLE`     | utilisable   |
| Carmelo 10/12, chevauchement inconnu (campagne en pause)           | Ne rien faire           | `CHEVAUCHEMENT_INCERTAIN`    | utilisable   |
| Carmelo 17/12, SMS envoyé à tous la veille (personne à solliciter) | Ne rien faire           | `PERSONNE_A_SOLLICITER`      | utilisable   |
| Cantine 12/11, plat retiré après approbation                       | Solliciter              | `ANNONCE_A_RETIRER`          | utilisable   |
| Table 24/12, service complet                                       | Ne rien faire           | `SERVICE_COMPLET`            | bloque       |
| Carmelo 17/12, relevé J−2 manquant                                 | Ne rien faire           | `RELEVE_ABSENT`              | utilisable   |
| Carmelo 17/12, 27 couverts : la semaine à 24 décide                | Ne rien faire           | `DANS_LE_RYTHME`             | utilisable   |
| Cantine 24/12, sans la demande de fermeture (veille de fête)       | Ne rien faire           | `AFFINITE_INCONNUE`          | utilisable   |
