# Protocole d'un futur essai réel (non activé)

## But

Savoir si les avis de l'arbitre sont jugés plus utiles que la liste actuelle et que « toujours se taire ». L'essai juge des avis. Il n'envoie rien et ne mesure aucun chiffre d'affaires.

## Deux périodes distinctes

| Période    | Durée                                                          | Ce qui se passe                                                              | Jugement            |
| ---------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------- |
| Collecte   | Au moins 8 occurrences valides du même jour et du même service | Relevés J−2 et H−2. Le contrôle de réservation peut déjà être observé à part | Aucun sur le rythme |
| Évaluation | 6 semaines                                                     | Un avis par maison et par semaine, soit 18 occasions                         | Oui                 |

À partir de zéro, la première comparaison complète a lieu à la 9e occurrence. Un service fermé, un relevé manqué (tolérance de 5 minutes, sans rattrapage) ou un changement d'horaires ne comptent pas : prévoir 10 à 12 semaines de collecte, soit 16 à 18 semaines en tout.

## Déroulé d'une occasion

1. Le mardi, les faits sont figés (`FICHE-1`, régénérée sur les données de la semaine).
2. Le gérant écrit son choix et le temps passé. Il ne voit aucun avis avant.
3. Il découvre les avis X et Y (`FICHE-2`), dans un ordre variable, et les juge.
4. La clé (`FICHE-CLE`) reste chez la personne qui conduit l'essai.

L'anonymat est imparfait : la liste actuelle ne dit jamais « attendre » ni « vérifier », ce qui peut la trahir. Le noter dans l'analyse.

## Mesures

| Mesure                      | Définition                                                    |
| --------------------------- | ------------------------------------------------------------- |
| Alerte inutile              | Avis autre que « ne rien faire » jugé inutile                 |
| Occasion manquée            | Avis « ne rien faire » alors que le gérant voulait agir       |
| Abstention faute de données | Silence de catégorie « données insuffisantes », compté à part |
| Temps de lecture            | Secondes par occasion                                         |

Les trois stratégies sont comparées sur les mêmes 18 occasions : arbitre, liste actuelle, toujours se taire. La troisième se calcule après coup : aucune alerte inutile, et une occasion manquée chaque fois que le gérant voulait agir.

Critères proposés, à valider avant de commencer : au plus 2 alertes inutiles sur 18, moins d'occasions manquées que « toujours se taire », aucune invitation vers un parcours cassé ou un public protégé, moins de 2 minutes par occasion.

## Prérequis de la collecte

Liste suivie à part dans `PREREQUIS-PILOTE.md`. Les invitations spontanées restent en observation pendant l’essai.

- Accord écrit de trois établissements volontaires : ce qui est relevé, combien de temps, comment arrêter.
- Migration `20261221163000_service_book_snapshots` appliquée sur la base visée : elle est dans `main`, à vérifier au moment du pilote.
- `SERVICE_BOOK_MEMORY_ENABLED=true` **et** `SERVICE_BOOK_MEMORY_RESTAURANT_IDS` avec les trois identifiants. Liste obligatoire : vide ou non reconnue, rien n'est relevé.
- Une purge. Il n'en existe aucune aujourd'hui, et la conservation de 24 mois n'est qu'une cible écrite.
- Aucune donnée nominative : les relevés ne contiennent que des comptes.

## Durée et purge

Proposition : conserver les relevés jusqu'à 30 jours après la dernière occasion, puis les supprimer. Purge vérifiable : compter les lignes `service_book_snapshots` des trois établissements avant, supprimer celles-là seulement, compter de nouveau (attendu : zéro), consigner les deux comptes et la date. Toute suppression en production demande un accord explicite.

## Arrêt

Arrêt immédiat à la demande d'un gérant, si une ligne apparaît pour un établissement hors liste, ou si un envoi découle de l'essai. Arrêter : retirer l'identifiant de la liste (une liste vide ne relève plus personne), redémarrer le process des workers, puis purger.
