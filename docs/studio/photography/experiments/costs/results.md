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

### Détail : 1 000 restaurants, hebdomadaire, moyen

0 {
analysis: 103.92,
storage: 45.67,
ops: 0.21,
human: 173.2,
gen: 0,
genHuman: 0,
variable: 323,
running: 2100,
total: 2423
}
0.2 {
analysis: 103.92,
storage: 45.67,
ops: 0.21,
human: 173.2,
gen: 342.94,
genHuman: 1732,
variable: 2397.93,
running: 2100,
total: 4497.93
}

### Image générée exploitable (calcul + contrôle automatique + revue humaine)

bas machine 0.056 humain 1.00 total 1.06
moyen machine 0.396 humain 2.00 total 2.40
haut machine 3.500 humain 4.00 total 7.50
