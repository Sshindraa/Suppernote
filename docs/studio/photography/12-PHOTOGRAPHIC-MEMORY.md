# 12 — Mémoire photographique

Propre à chaque maison, sans mélange entre maisons. Elle répond à des questions, elle ne stocke pas « un style ».

## Questions auxquelles elle doit répondre

| Question                                                           | Données nécessaires                               |
| ------------------------------------------------------------------ | ------------------------------------------------- |
| Quelles photos montrent ce plat, dans sa version actuelle ?        | sujet, identifiant et version du plat             |
| Lesquelles ai-je le droit d'utiliser sur ce support, aujourd'hui ? | droits par support, expiration, crédit, auteur    |
| Lesquelles ont déjà été envoyées, quand, à qui ?                   | usages datés par campagne                         |
| Qu'est-ce que la maison a refusé, et pourquoi ?                    | refus avec motif court                            |
| Qu'a-t-elle préféré ?                                              | choix entre propositions, datés, avec leur portée |
| Que manque-t-il ?                                                  | plats à l'affiche sans photo valable              |
| Puis-je demander une photo maintenant ?                            | dernière demande, refus, heures de service        |
| D'où vient cette image et qu'a-t-on fait dessus ?                  | original, transformations, version                |

## Enregistrement d'une image (proposition)

```
asset_id, restaurant_id
original: fichier intact, empreinte, date de prise de vue, appareil si présent
origin: originale | corrigee | retouchee | reconstruction_assistee | generee | illustration | creation_conceptuelle
parent_id: version dont elle dérive
subject: plat | salle | facade | geste | equipe | produit
dish_id, dish_version
transforms: [{type, paramètres, outil, version, date}]
provenance_marks: C2PA ou métadonnées du fournisseur, conservées telles quelles
rights: {email, instagram, story, affiche, site} → allowed | refused | unknown
rights_holder, credit, expires_at, people_consent
validated_by, validated_at
rejected: {motif, date} | null
uses: [{campaign_id, support, date}]
```

`unknown` se comporte comme `refused` (règle C.2). Une version corrigée hérite des droits de son original, jamais l'inverse.

## Ce qui s'apprend, et comment

| Signal                                                    | Ce qu'on en déduit                          | Ce qu'on n'en déduit pas                                       |
| --------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------- |
| « Utiliser la version originale »                         | ne pas corriger les couleurs de cette image | que la maison refuse toute correction (attendre la répétition) |
| Photo refusée avec motif « ce n'est plus notre assiette » | retirer les images de cette vaisselle       |                                                                |
| Demande de photo ignorée deux fois                        | espacer, puis cesser de demander            | que la maison ne veut pas d'images                             |
| Ouvertures ou clics                                       | rien sur la photo (trop de facteurs)        |                                                                |

La maison peut voir ce qui est retenu d'elle et l'effacer. La suppression d'une image retire aussi ses dérivés.

## Demander sans harceler

Une demande par quinzaine au plus, jamais pendant le service, seulement pour un plat à l'affiche et disponible, avec une phrase et « Sans photo ». Deux silences : pause d'un mois. Ces chiffres sont des hypothèses.

## Essai disponible

[`decide.mjs`](experiments/decision/decide.mjs) consomme déjà droits, version du plat, récence, refus et délai de demande. Aucune base n'existe : le schéma actuel `RestaurantImage` ne porte ni droits, ni provenance, ni plat ([18](18-TECHNICAL-ARCHITECTURE.md)).
