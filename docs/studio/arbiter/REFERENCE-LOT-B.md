# Référence : résultats du lot B, avant le lot B.1

Figés le 22/12 avec `arbiter.ts` `2d91a339`, `readers.ts` `f8bb4427`. Données fictives.

| #   | Avis                    | Motif                         |
| --- | ----------------------- | ----------------------------- |
| 1   | Ne rien faire           | `MOINS_DE_QUATRE_COMPARABLES` |
| 2   | Solliciter              | `DEMANDE_DU_GERANT`           |
| 3   | Ne rien faire           | `MOINS_DE_QUATRE_COMPARABLES` |
| 4   | Solliciter              | `DEMANDE_DU_GERANT`           |
| 5   | Ne rien faire           | `CONSTAT_DESCRIPTIF`          |
| 6   | Ne rien faire           | `CONSTAT_DESCRIPTIF`          |
| 7   | Ne rien faire           | `CONSTAT_DESCRIPTIF`          |
| 8   | Ne rien faire           | `CONSTAT_DESCRIPTIF`          |
| 9   | Ne rien faire           | `DANS_LE_RYTHME`              |
| 10  | Ne rien faire           | `RELIQUAT_SANS_HABITUE`       |
| 11  | Solliciter              | `SOUS_LE_RYTHME`              |
| 12  | Solliciter              | `DEMANDE_DU_GERANT`           |
| 13  | Ne rien faire           | `MOINS_DE_QUATRE_COMPARABLES` |
| 14  | Ne rien faire           | `MOINS_DE_QUATRE_COMPARABLES` |
| 15  | Solliciter              | `DEMANDE_DU_GERANT`           |
| 16  | Solliciter              | `DEMANDE_DU_GERANT`           |
| 17  | Ne rien faire           | `CONSTAT_DESCRIPTIF`          |
| 18  | Solliciter              | `DEMANDE_DU_GERANT`           |
| 19  | Ne rien faire           | `CONSTAT_DESCRIPTIF`          |
| 20  | Solliciter              | `DEMANDE_DU_GERANT`           |
| 21  | Ne rien faire           | `DANS_LE_RYTHME`              |
| 22  | Ne rien faire           | `DANS_LE_RYTHME`              |
| 23  | Vérifier la réservation | `DELAI_A_CONFIRMER`           |
| 24  | Solliciter              | `DEMANDE_DU_GERANT`           |
| 25  | Ne rien faire           | `MOINS_DE_QUATRE_COMPARABLES` |
| 26  | Ne rien faire           | `MOINS_DE_QUATRE_COMPARABLES` |
| 27  | Solliciter              | `DEMANDE_DU_GERANT`           |
| 28  | Ne rien faire           | `MOINS_DE_QUATRE_COMPARABLES` |
| 29  | Ne rien faire           | `CONSTAT_DESCRIPTIF`          |
| 30  | Ne rien faire           | `CONSTAT_DESCRIPTIF`          |
| 31  | Ne rien faire           | `CONSTAT_DESCRIPTIF`          |
| 32  | Ne rien faire           | `CONSTAT_DESCRIPTIF`          |
| 33  | Solliciter              | `DEMANDE_DU_GERANT`           |
| 34  | Ne rien faire           | `OBJECTIF_AUTRE`              |
| 35  | Ne rien faire           | `OBJECTIF_AUTRE`              |
| 36  | Ne rien faire           | `SERVICE_COMPLET`             |

| Cas limite                                                         | Avis                    | Motif                     |
| ------------------------------------------------------------------ | ----------------------- | ------------------------- |
| Cantine 17/12, restriction d’intention inconnue                    | Vérifier la réservation | `DELAI_A_CONFIRMER`       |
| Cantine 17/12, sans aucun blocage                                  | Solliciter              | `OFFRE_A_CONFIRMER`       |
| Cantine 17/12, restriction voulue                                  | Ne rien faire           | `RYTHME_A_REMESURER`      |
| Carmelo 10/12, 61 contacts sur 86 déjà visés                       | Ne rien faire           | `RELIQUAT_SANS_HABITUE`   |
| Carmelo 10/12, chevauchement inconnu (campagne en pause)           | Ne rien faire           | `CHEVAUCHEMENT_INCERTAIN` |
| Carmelo 17/12, SMS envoyé à tous la veille (personne à solliciter) | Ne rien faire           | `PERSONNE_A_SOLLICITER`   |
| Carmelo 17/12, envoi dès le mardi 16 h au lieu du mercredi         | Ne rien faire           | `RELIQUAT_SANS_HABITUE`   |
| Carmelo 17/12, envoi le mercredi une minute plus tôt               | Ne rien faire           | `RELIQUAT_SANS_HABITUE`   |
| Carmelo 10/12, un seul habitué du jeudi parmi les 25               | Solliciter              | `SOUS_LE_RYTHME`          |
| Table 17/12, objectif « bons cadeaux » expiré                      | Attendre                | `PROGRESSION_HABITUELLE`  |
| Cantine 12/11, plat retiré après approbation                       | Solliciter              | `ANNONCE_A_RETIRER`       |
| Table 24/12, service complet                                       | Ne rien faire           | `SERVICE_COMPLET`         |
| Carmelo 17/12, relevé J−2 manquant                                 | Ne rien faire           | `RELEVE_ABSENT`           |
| Carmelo 17/12, 27 couverts : la semaine à 24 décide                | Ne rien faire           | `DANS_LE_RYTHME`          |
| Cantine 24/12, sans la demande de fermeture (veille de fête)       | Solliciter              | `OFFRE_A_CONFIRMER`       |
