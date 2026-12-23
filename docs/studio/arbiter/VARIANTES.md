# Variantes appariées

> Généré par le test de rejeu. Données fictives. Mêmes volumes et mêmes règles : un seul fait change d’une ligne à l’autre.

## Carmelo, jeudi 17/12 (sans demande)

| Fait nouveau                           | Décision                                                   | Reste inconnu                                                      | Pourquoi                                                                        |
| -------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Historique non rattaché                | Ne rien faire (données insuffisantes, `AFFINITE_INCONNUE`) | Qui vient le jeudi.                                                | Le carnet est bas, mais rien ne dit à qui ce soir convient.                     |
| Réservations rattachées, sans présence | Ne rien faire (données insuffisantes, `AFFINITE_INCONNUE`) | Si ces personnes sont venues.                                      | Une réservation confirmée n’est pas une visite.                                 |
| Présences établies, deux jeudis        | Solliciter (occasion, `SOUS_LE_RYTHME`)                    | Si ces sept contacts reviendront ; ce que les 79 autres préfèrent. | Rythme bas et sept habitués libres : invitation pour eux seuls, en observation. |

## La Cantine, jeudi 17/12 (sans demande)

| Fait nouveau              | Décision                                                         | Reste inconnu                                        | Pourquoi                                                                                |
| ------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Canal non renseigné       | Ne rien faire (données insuffisantes, `CANAL_INDETERMINE`)       | Si ces huit services tardifs sont passés par le web. | Silence : l’habitude n’est ni montrée ni écartée.                                       |
| Téléphone, appel rattaché | Ne rien faire (pas d’occasion, `HABITUDE_EN_LIGNE_NON_OBSERVEE`) | Si ces clients utiliseraient un lien web.            | Silence : aucune réservation tardive web observée.                                      |
| Web, attesté              | Vérifier la réservation (occasion, `DELAI_A_CONFIRMER`)          | Si le délai de 24 h est voulu.                       | Une question : des clients réservaient tard sur le lien, que le délai refuse désormais. |

## La Cantine, jeudi 17/12 (invitation demandée)

| Fait nouveau              | Décision                                                   | Reste inconnu                  | Pourquoi                                                                                |
| ------------------------- | ---------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------- |
| Canal non renseigné       | Vérifier la réservation (occasion, `DELAI_BLOQUE_LE_LIEN`) | Si le délai de 24 h est voulu. | Une question : l’invitation demandée mènerait à un refus, quel que soit le canal passé. |
| Téléphone, appel rattaché | Vérifier la réservation (occasion, `DELAI_BLOQUE_LE_LIEN`) | Si le délai de 24 h est voulu. | Une question : l’invitation demandée mènerait à un refus, quel que soit le canal passé. |
| Web, attesté              | Vérifier la réservation (occasion, `DELAI_BLOQUE_LE_LIEN`) | Si le délai de 24 h est voulu. | Une question : l’invitation demandée mènerait à un refus, quel que soit le canal passé. |

## La Table, jeudi 17/12 (cadence de 30 jours dans les deux cas)

| Fait nouveau                     | Décision                                         | Reste inconnu                                          | Pourquoi                                                                                     |
| -------------------------------- | ------------------------------------------------ | ------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Objectif « bons cadeaux »        | Attendre (attente, `PROGRESSION_HABITUELLE`)     | Si la fin de semaine suivra la progression habituelle. | Silence envers le gérant : attente. De toute façon aucun contact n’est libre avant le 31/12. |
| Objectif et remplissage suspendu | Ne rien faire (pas d’occasion, `OBJECTIF_AUTRE`) | Quand la suspension sera levée plus tôt que prévu.     | Silence : le gérant l’a demandé.                                                             |
