# « Garder ce prix » et « Garder les dates »

Le choix est enregistré sur le serveur, vaut sur tous les appareils et se retire depuis l'annonce.

## Ce qui identifie un choix

L'annonce, le type (`PRIX` ou `DATES`) et le point précis : le plat, ou **l'autre** annonce. Garder les
dates de C face à A ne dit donc rien du public que C partage avec B.

## Ce qui repose la question

| Choix | Empreinte (SHA-256, calculée par le serveur)                                           | La question revient si                                |
| ----- | -------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Prix  | plat, prix de la carte, montants écrits                                                | la carte change, ou les montants du message           |
| Dates | les deux dates, les clients visés par les deux annonces, le public de l'annonce gardée | une date change, ou ces publics changent de personnes |

L'ordre des destinataires ne compte pas. Les publics sont ceux **enregistrés sur les annonces**, pas les
éligibles du jour : une réservation ou une désinscription de plus ne repose pas la question, et reste
appliquée au départ. Le public de l'annonce qui part la première n'entre que pour sa partie commune.

## Ce qu'un choix ne fait jamais

La table n'est lue que par la lecture Studio. Consentement, désinscription, exclusions, délai de sept
jours, restrictions d'envoi, disponibilité du service et contrôles du worker sont inchangés. La campagne
n'est pas écrite : son `updatedAt` reste intact.

## Table `marketing_studio_decisions`

Migration `20261229140000_marketing_studio_decisions`, ajout seul. Clé `(campaign_id, kind, subject)`,
suppression en cascade avec la campagne. Aucune coordonnée ni identifiant de client : l'empreinte est à
sens unique, l'auteur est un hachage.

## Routes

`POST /marketing/studio/decisions` recalcule l'empreinte et répond 409 `CIRCONSTANCES_CHANGEES` si la
situation a bougé ; rejouer la demande est sans effet. `DELETE /marketing/studio/decisions` retire le
choix. Les deux sont fermées à la lecture seule, à l'équipe de service et hors des établissements pilotes.

## Retour arrière

Revenir à l'ancienne page, ou à la version précédente du serveur, laisse la table inutilisée. Elle peut
être supprimée sans toucher aux annonces.
