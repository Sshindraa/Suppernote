# Changements depuis le lot B

> Généré par le test de rejeu. Données fictives. La référence est `REFERENCE-LOT-B.md`.

## Comptes sur les 36 cas

| Nature                           | Lot B.1 |
| -------------------------------- | ------- |
| contrôle de réservation          | 0       |
| réponse au gérant                | 10      |
| alerte spontanée (observation)   | 0       |
| attente                          | 1       |
| abstention faute de données      | 20      |
| silence, pas d’occasion ou refus | 5       |

Interventions sur 36 : lot B 12, lot B.1 11, liste actuelle 21, silence systématique 0.
Même avis que la liste actuelle : 15 sur 36.

## Verdicts changés : 3

### 11. Carmelo, jeudi 17/12

Avant : Solliciter (`SOUS_LE_RYTHME`). Après : Ne rien faire (données insuffisantes, `AFFINITE_INCONNUE`).

Preuves : Réservation à la réception du message : acceptée, simulée le 16/12 10:00 pour 2 personnes le 17/12, créneaux 19:00 à 20:00 ; Réservation à l’heure habituelle : acceptée, simulée le 17/12 12:00 pour 2 personnes le 17/12, créneaux 19:00 à 20:00 ; Public autorisé : 86 libres sur 86, 0 protégés, 0 incertains ; Public pertinent : affinité inconnue ; Confirmés au relevé J−2 : 19 ; Comparables à J−2 : 8, de 24 à 46, médiane 37 ; Fin estimée à H−2 : 22.5, contre un minimum H−2 de 35 ; Une simulation ne réserve rien. Après le 17/12 19:30, il refuse.

### 23. La Cantine du Coin, jeudi 17/12

Avant : Vérifier la réservation (`DELAI_A_CONFIRMER`). Après : Ne rien faire (données insuffisantes, `HABITUDE_EN_LIGNE_INCONNUE`).

Preuves : Réservation à la réception du message : refusée par le délai, simulée le 17/12 10:30 pour 2 personnes le 17/12, créneaux 12:00 à 13:00 ; Réservation à l’heure habituelle : refusée par le délai, simulée le 17/12 10:30 pour 2 personnes le 17/12, créneaux 12:00 à 13:00 ; Délai de réservation en ligne : 24 h ; Réservations tardives passées : en ligne 0 services sur 8, autres canaux 8 ; Public autorisé : 140 libres sur 140, 0 protégés, 0 incertains ; Public pertinent : affinité inconnue.

### 35. La Table des Saules, jeudi 17/12

Avant : Ne rien faire (`OBJECTIF_AUTRE`). Après : Attendre (attente, `PROGRESSION_HABITUELLE`).

Preuves : Réservation à la réception du message : acceptée, simulée le 16/12 10:00 pour 2 personnes le 17/12, créneaux 19:00 à 20:00 ; Réservation à l’heure habituelle : acceptée, simulée le 17/12 12:00 pour 2 personnes le 17/12, créneaux 19:00 à 20:00 ; Public autorisé : 0 libres sur 64, 64 protégés, 0 incertains ; Public pertinent : affinité inconnue ; Objectif prioritaire : bons cadeaux ; Confirmés au relevé J−2 : 6 ; Comparables à J−2 : 8, de 8 à 15, médiane 11.5 ; Fin estimée à H−2 : 12, contre un minimum H−2 de 12 ; Une simulation ne réserve rien. Après le 17/12 19:30, il refuse ; Fragile : La fin estimée (12) atteint tout juste le minimum observé à H−2 (12) : un couvert de moins et le verdict change.

## Même verdict, motif différent : 2

- 10. Carmelo 10/12 : `RELIQUAT_SANS_HABITUE` devient `AFFINITE_INCONNUE`.
- 34. La Table des Saules 10/12 : `OBJECTIF_AUTRE` devient `DANS_LE_RYTHME`.

## Contre-exemples (comptés à part)

| Cas                                                                | Lot B                                         | Lot B.1                                                             |
| ------------------------------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------- |
| Cantine 17/12, demandée, envoi jeudi 10 h 30, intention inconnue   | nouveau                                       | Vérifier la réservation (occasion, `DELAI_BLOQUE_LE_LIEN`)          |
| Cantine 17/12, demandée, envoi jeudi 10 h 30, délai voulu          | nouveau                                       | Solliciter (occasion, `INFORMATION_SANS_LIEN`)                      |
| Cantine 17/12, demandée, envoi mercredi 10 h 30                    | nouveau                                       | Solliciter (occasion, `DEMANDE_DU_GERANT`)                          |
| Cantine 17/12, restriction d’intention inconnue                    | Vérifier la réservation (`DELAI_A_CONFIRMER`) | Ne rien faire (données insuffisantes, `HABITUDE_EN_LIGNE_INCONNUE`) |
| Cantine 17/12, mêmes réservations tardives faites en ligne         | nouveau                                       | Vérifier la réservation (occasion, `DELAI_A_CONFIRMER`)             |
| Cantine 17/12, réservations tardives prises au téléphone           | nouveau                                       | Ne rien faire (données insuffisantes, `HABITUDE_EN_LIGNE_INCONNUE`) |
| Cantine 17/12, restriction voulue                                  | Ne rien faire (`RYTHME_A_REMESURER`)          | Ne rien faire (pas d’occasion, `LIEN_BLOQUE`)                       |
| Cantine 17/12, sans aucun blocage                                  | Solliciter (`OFFRE_A_CONFIRMER`)              | Ne rien faire (données insuffisantes, `AFFINITE_INCONNUE`)          |
| Carmelo 10/12, 61 contacts sur 86 déjà visés                       | Ne rien faire (`RELIQUAT_SANS_HABITUE`)       | Ne rien faire (données insuffisantes, `AFFINITE_INCONNUE`)          |
| Carmelo 10/12, aucun habitué du jeudi parmi les 25                 | nouveau                                       | Ne rien faire (pas d’occasion, `AUCUN_HABITUE_LIBRE`)               |
| Carmelo 10/12, un seul habitué du jeudi parmi les 25               | Solliciter (`SOUS_LE_RYTHME`)                 | Solliciter (occasion, `SOUS_LE_RYTHME`)                             |
| Carmelo 10/12, sept habitués du jeudi parmi les 25                 | nouveau                                       | Solliciter (occasion, `SOUS_LE_RYTHME`)                             |
| Carmelo 17/12, personne de protégé, sept habitués, heure supposée  | nouveau                                       | Solliciter (occasion, `SOUS_LE_RYTHME`)                             |
| Carmelo 17/12, sept habitués, envoi déclaré mercredi 09:59         | nouveau                                       | Attendre (attente, `PUBLIC_DEJA_SOLLICITE`)                         |
| Carmelo 17/12, sept habitués, envoi déclaré mercredi 10:00         | nouveau                                       | Solliciter (occasion, `SOUS_LE_RYTHME`)                             |
| Carmelo 17/12, sept habitués, envoi déclaré mercredi 10:01         | nouveau                                       | Solliciter (occasion, `SOUS_LE_RYTHME`)                             |
| Carmelo 17/12, sept habitués, aucune heure d’envoi                 | nouveau                                       | Ne rien faire (données insuffisantes, `HEURE_D_ENVOI_ABSENTE`)      |
| Carmelo 17/12, envoi dès le mardi 16 h                             | nouveau                                       | Ne rien faire (données insuffisantes, `AFFINITE_INCONNUE`)          |
| Carmelo 17/12, envoi le mercredi une minute plus tôt               | Ne rien faire (`RELIQUAT_SANS_HABITUE`)       | Ne rien faire (données insuffisantes, `AFFINITE_INCONNUE`)          |
| Table 17/12, remplissage explicitement suspendu                    | nouveau                                       | Ne rien faire (pas d’occasion, `OBJECTIF_AUTRE`)                    |
| Table 17/12, suspension expirée                                    | nouveau                                       | Attendre (attente, `PROGRESSION_HABITUELLE`)                        |
| Carmelo 10/12, chevauchement inconnu (campagne en pause)           | Ne rien faire (`CHEVAUCHEMENT_INCERTAIN`)     | Ne rien faire (données insuffisantes, `CHEVAUCHEMENT_INCERTAIN`)    |
| Carmelo 17/12, SMS envoyé à tous la veille (personne à solliciter) | Ne rien faire (`PERSONNE_A_SOLLICITER`)       | Ne rien faire (pas d’occasion, `PERSONNE_A_SOLLICITER`)             |
| Cantine 12/11, plat retiré après approbation                       | Solliciter (`ANNONCE_A_RETIRER`)              | Solliciter (occasion, `ANNONCE_A_RETIRER`)                          |
| Table 24/12, service complet                                       | Ne rien faire (`SERVICE_COMPLET`)             | Ne rien faire (pas d’occasion, `SERVICE_COMPLET`)                   |
| Carmelo 17/12, relevé J−2 manquant                                 | Ne rien faire (`RELEVE_ABSENT`)               | Ne rien faire (données insuffisantes, `RELEVE_ABSENT`)              |
| Carmelo 17/12, 27 couverts : la semaine à 24 décide                | Ne rien faire (`DANS_LE_RYTHME`)              | Ne rien faire (pas d’occasion, `DANS_LE_RYTHME`)                    |
| Cantine 24/12, sans la demande de fermeture (veille de fête)       | Solliciter (`OFFRE_A_CONFIRMER`)              | Ne rien faire (données insuffisantes, `AFFINITE_INCONNUE`)          |
