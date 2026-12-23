# 11 — Contrôle qualité

Quatre portes, dans l'ordre. Une porte ratée arrête tout : une belle image ne rachète ni un droit ni un fait.

| Porte              | Vérifie                                                                                 | Qui                                             | En cas d'échec                       |
| ------------------ | --------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------ |
| 1. Faits et droits | les cinq contrôles de [09](09-IMAGE-FIDELITY.md)                                        | code, déterministe                              | image écartée, raison affichée       |
| 2. Technique       | netteté, zones brûlées, exposition, taille par support                                  | code, sur l'appareil                            | correction, nouvelle prise, ou texte |
| 3. Artifices       | table de [10](10-ANTI-AI-SLOP.md), seulement pour toute image transformée par un modèle | modèle de vision **et** humain                  | rejet                                |
| 4. Direction       | la bible : constantes, interdits, différence avec les voisines                          | relecture critique indépendante, puis la maison | autre proposition ou typographie     |

## Seuils techniques (hypothèses)

| Mesure                                            | Refus                                                          | Alerte                                                                 |
| ------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------- |
| netteté (variance du laplacien, réduction 512 px) | < 25                                                           | < 120                                                                  |
| pixels brûlés                                     | > 6 %                                                          |                                                                        |
| luminance moyenne                                 |                                                                | < 70                                                                   |
| largeur utile après cadrage, par format           | agrandissement > 1,15 (voir [04](04-IMAGE-DECISION-ENGINE.md)) |                                                                        |
| correction proposée seulement si                  |                                                                | luminance < 90, dominante > 0,04 ou < −0,03, blancs ternes (p99 < 215) |

À étalonner sur au moins 200 photos réelles notées par deux personnes. Les valeurs actuelles viennent de 7 images avec flou simulé.

## Test de petite taille

Afficher à 360 px de large et en vignette 120 px : reconnaît-on le sujet en une seconde ? Le titre reste-t-il lisible hors de la photo ?

## Validation humaine

La maison valide **avant publication**, sur le rendu final, avec l'original à portée pour toute image corrigée. Pour une transformation générative future : comparaison obligatoire, zones modifiées signalées, et une case « c'est bien ce que nous servons ».

## Indicateurs à suivre en pilote

Part des propositions gardées telles quelles ; retours à l'original ; refus et motifs ; temps de la demande à la validation ; photos demandées, prises, ignorées ; **tromperies constatées (objectif : zéro)**. Les notes d'un modèle ne sont jamais présentées comme une préférence de clients.
