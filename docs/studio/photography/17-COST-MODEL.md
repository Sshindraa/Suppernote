# 17 — Modèle de coût

Calcul reproductible : [`experiments/costs/costs.mjs`](experiments/costs/costs.mjs) (`node costs.mjs`). Dollars par mois, hors taxes. **Ce n'est pas un prix de vente.**

## Ce qui est publié et ce qui est supposé

| Publié (lu le 22/12/2026)                                                                                    | Valeur                                                |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| Analyse par modèle de vision ([Claude Sonnet 5.6](https://platform.claude.com/docs/en/about-claude/pricing)) | 2 $ / 10 $ par million de jetons                      |
| Stockage ([Cloudflare R2](https://developers.cloudflare.com/r2/pricing/))                                    | 0,015 $ par Go-mois (0,0185 en 2027), sortie gratuite |
| Image générée ([07](07-PROVIDER-COMPARISON.md))                                                              | 0,013 / 0,054 / 0,151 $ (bas, moyen, haut)            |

| Hypothèse                                     | Bas         | Moyen       | Haut          |
| --------------------------------------------- | ----------- | ----------- | ------------- |
| Images analysées par création                 | 1           | 2           | 4             |
| Jetons par image (entrée / sortie)            | 1 800 / 300 | 3 000 / 600 | 6 000 / 1 200 |
| Poids d'un original (Mo), 2 dérivés, 24 mois  | 3           | 5           | 12            |
| Créations revues par un humain Suppernote     | 0,5 %       | 2 %         | 8 %           |
| Minutes par revue, à 30 $/h                   | 2           | 4           | 8             |
| Essais par image générée / taux d'acceptation | 2 / 70 %    | 3 / 50 %    | 6 / 30 %      |
| Exploitation fixe par mois / par restaurant   | 100 / 0,02  | 500 / 0,10  | 1 500 / 0,40  |
| Développement et maintenance amortis par mois | 500         | 1 500       | 4 000         |

Le traitement classique est fait sur l'appareil : coût de calcul nul. La colonne « Total » ajoute l'exploitation et le développement ; la colonne « Variable » non. Non chiffrés : construction initiale, acquisition, assistance commerciale, temps du restaurateur (objectif : moins d'une minute par photo), shooting éventuel.

### V1 sans génération

| Restaurants | Fréquence     | Variable bas | Variable moyen | Variable haut | Par restaurant (moyen, variable) | Par création (moyen, variable) | Total moyen avec exploitation |
| ----------: | ------------- | -----------: | -------------: | ------------: | -------------------------------: | -----------------------------: | ----------------------------: |
|           1 | mensuelle     |        0.015 |          0.075 |          0.47 |                            0.075 |                          0.075 |                         2 000 |
|           1 | hebdomadaire  |        0.064 |           0.32 |          2.02 |                             0.32 |                          0.075 |                         2 000 |
|           1 | 3 par semaine |         0.19 |           0.97 |          6.07 |                             0.97 |                          0.075 |                         2 001 |
|           1 | quotidienne   |         0.44 |           2.24 |            14 |                             2.24 |                          0.075 |                         2 002 |
|         100 | mensuelle     |         1.48 |           7.46 |            47 |                            0.075 |                          0.075 |                         2 017 |
|         100 | hebdomadaire  |         6.40 |             32 |           202 |                             0.32 |                          0.075 |                         2 042 |
|         100 | 3 par semaine |           19 |             97 |           607 |                             0.97 |                          0.075 |                         2 107 |
|         100 | quotidienne   |           44 |            224 |         1 400 |                             2.24 |                          0.075 |                         2 234 |
|       1 000 | mensuelle     |           15 |             75 |           467 |                            0.075 |                          0.075 |                         2 175 |
|       1 000 | hebdomadaire  |           64 |            323 |         2 021 |                             0.32 |                          0.075 |                         2 423 |
|       1 000 | 3 par semaine |          192 |            970 |         6 067 |                             0.97 |                          0.075 |                         3 070 |
|       1 000 | quotidienne   |          444 |          2 238 |        14 002 |                             2.24 |                          0.075 |                         4 338 |
|      10 000 | mensuelle     |          148 |            746 |         4 667 |                            0.075 |                          0.075 |                         3 746 |
|      10 000 | hebdomadaire  |          640 |          3 230 |        20 209 |                             0.32 |                          0.075 |                         6 230 |
|      10 000 | 3 par semaine |        1 922 |          9 697 |        60 674 |                             0.97 |                          0.075 |                        12 697 |
|      10 000 | quotidienne   |        4 437 |         22 379 |       140 017 |                             2.24 |                          0.075 |                        25 379 |

### avec génération sur 20 % des créations

| Restaurants | Fréquence     | Variable bas | Variable moyen | Variable haut | Par restaurant (moyen, variable) | Par création (moyen, variable) | Total moyen avec exploitation |
| ----------: | ------------- | -----------: | -------------: | ------------: | -------------------------------: | -----------------------------: | ----------------------------: |
|           1 | mensuelle     |         0.23 |           0.55 |          1.97 |                             0.55 |                           0.55 |                         2 001 |
|           1 | hebdomadaire  |         0.98 |           2.40 |          8.52 |                             2.40 |                           0.55 |                         2 002 |
|           1 | 3 par semaine |         2.94 |           7.20 |            26 |                             7.20 |                           0.55 |                         2 007 |
|           1 | quotidienne   |         6.78 |             17 |            59 |                               17 |                           0.55 |                         2 017 |
|         100 | mensuelle     |           23 |             55 |           197 |                             0.55 |                           0.55 |                         2 065 |
|         100 | hebdomadaire  |           98 |            240 |           852 |                             2.40 |                           0.55 |                         2 250 |
|         100 | 3 par semaine |          294 |            720 |         2 557 |                             7.20 |                           0.55 |                         2 730 |
|         100 | quotidienne   |          678 |          1 661 |         5 900 |                               17 |                           0.55 |                         3 671 |
|       1 000 | mensuelle     |          226 |            554 |         1 967 |                             0.55 |                           0.55 |                         2 654 |
|       1 000 | hebdomadaire  |          979 |          2 398 |         8 516 |                             2.40 |                           0.55 |                         4 498 |
|       1 000 | 3 par semaine |        2 938 |          7 199 |        25 567 |                             7.20 |                           0.55 |                         9 299 |
|       1 000 | quotidienne   |        6 780 |         16 614 |        59 002 |                               17 |                           0.55 |                        18 714 |
|      10 000 | mensuelle     |        2 260 |          5 538 |        19 667 |                             0.55 |                           0.55 |                         8 538 |
|      10 000 | hebdomadaire  |        9 785 |         23 979 |        85 159 |                             2.40 |                           0.55 |                        26 979 |
|      10 000 | 3 par semaine |       29 378 |         71 993 |       255 674 |                             7.20 |                           0.55 |                        74 993 |
|      10 000 | quotidienne   |       67 797 |        166 139 |       590 017 |                               17 |                           0.55 |                       169 139 |

## Lecture

- **Sans génération**, le variable moyen reste sous 1 $ par restaurant et par mois jusqu'à trois créations par semaine. La revue humaine et l'analyse dominent ; le stockage est secondaire.
- **Avec génération sur une création sur cinq**, le variable est multiplié par environ 7. La cause n'est pas le prix de l'image : à 1 000 restaurants hebdomadaires, le calcul de génération et son contrôle font 343 $, la **relecture humaine obligatoire 1 732 $**.
- Une image générée exploitable coûte environ 1 $ (bas), 2,40 $ (moyen), 7,50 $ (haut), dont l'essentiel est humain.
- En dessous de quelques milliers de restaurants, **le coût est le développement et l'exploitation**, pas les images.

## Par campagne et par restaurant

Une campagne = une création en une à quatre déclinaisons : les recadrages sont gratuits, donc coût par campagne = coût par création (0,075 $ au moyen sans génération). Coût par restaurant : colonne dédiée des tableaux.

## Leviers

Analyse sur l'appareil d'abord ; n'appeler un modèle de vision que si la décision en dépend ; analyser une image une seule fois et garder le résultat ; modèle plus léger (Haiku 5.5) pour le tri, à évaluer ; traitement par lot à −50 % quand rien ne presse ; réduire la conservation des dérivés ; pas de revue humaine sur les corrections classiques.

## Ce qui invaliderait le modèle

Un taux de revue humaine bien plus haut, des vidéos (non modélisées), ou un taux d'acceptation des images générées inférieur à 30 %. Aucun de ces paramètres n'a été mesuré.
