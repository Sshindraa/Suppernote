# Conservation des relevés : ce qu'il faut décider

> Décidé le 28 décembre : 126 jours après la date du service et effacement au retrait, purge glissante. Procédure : [conservation des relevés](../../../runbooks/service-book-memory-retention.md). Le reste de cette page est l'étude qui a précédé.

Rien n'est approuvé, supprimé, migré ni activé. Les exemples sont dans `conservation.test.ts`, sur des objets fictifs en mémoire.

## Données utiles, au minimum

Par service et par échéance : identifiant de la maison, date d'exploitation, identifiant du service, échéance, version de la définition, empreinte et paramètres de comparaison, heure prévue et heure réelle de lecture, couverts confirmés, couverts en attente. Aucun nom, aucune coordonnée, aucune réservation individuelle.

La capture écrit aussi le nombre de réservations et le retard en secondes (`service-book-memory.capture.ts`). La règle de décision ne lit pas le nombre de réservations : il pourrait être retiré si l'on veut réduire.

## Durée

| Conservation           | Effet                                                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 6 semaines             | Jamais plus de 6 références : aucune comparaison.                                                                                 |
| 8 semaines (56 jours)  | 8 références seulement si aucun relevé n'a manqué. Un seul trou : constat descriptif.                                             |
| 12 semaines (84 jours) | Tolère 4 trous. La lecture ne remonte pas plus loin (`service-book-memory.read.ts`) : au-delà, un relevé ne sert plus à la règle. |

84 jours est donc un plafond d'utilité pour la règle, et 56 jours un plancher sans marge. Ni l'un ni l'autre n'est une durée approuvée. La constante de 24 mois (`SERVICE_BOOK_TARGET_RETENTION_MONTHS`) et la proposition « 30 jours après la dernière occasion » ne le sont pas davantage.

## Avec six semaines d'évaluation

Il faut 8 à 12 semaines de collecte avant la première évaluation, puis 6 semaines : 14 à 18 semaines au total.

|                                    | Glissante, 84 jours                       | Purge en fin de pilote                               |
| ---------------------------------- | ----------------------------------------- | ---------------------------------------------------- |
| Données gardées à un instant donné | 12 semaines au plus                       | jusqu'à 18 semaines                                  |
| Relevés des 6 semaines évaluées    | encore là à la fin                        | encore là à la fin                                   |
| Code nécessaire                    | une purge planifiée, qui n'existe pas     | une suppression unique et vérifiée, qui n'existe pas |
| Risque                             | une purge mal bornée casse la comparaison | les données restent si personne ne clôt le pilote    |

Ordre de grandeur : deux services par jour donnent au plus 6 lignes par jour et par maison, soit 504 sur 84 jours.

## Retrait d'une maison

1. Retirer son identifiant de `SERVICE_BOOK_MEMORY_RESTAURANT_IDS` et redémarrer le process des workers. Si c'était le dernier, la liste vide ne relève plus personne.
2. Avec un accord explicite, supprimer ses seules lignes, en comptant avant et après.
3. Ses références sont perdues : un retour repart de zéro.

À vérifier avant de promettre un effacement : les sauvegardes de base gardent les lignes supprimées jusqu'à leur propre expiration. La suppression d'un établissement efface aussi ses relevés (clé étrangère `ON DELETE CASCADE`).

## Décisions qui restent à vous

- Durée retenue, et son point de départ (date du service ou fin du pilote).
- Glissante ou purge en fin de pilote.
- Qui déclenche la suppression, et dans quel délai après un retrait.
