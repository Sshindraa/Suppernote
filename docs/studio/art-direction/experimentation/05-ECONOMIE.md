# Coût pour 100, 1 000 et 10 000 maisons

**Ce sont des estimations.** Les volumes de texte viennent des fichiers produits (environ 3,3 caractères par jeton). La production n'a pas été mesurée : mon banc d'essai consomme environ 70 000 jetons par essai à cause de l'outillage d'agent, ce qui n'est pas représentatif.

## Hypothèses

- Claude Sonnet 5.6 : 2 $ le million de jetons en entrée, 10 $ en sortie. Avec Claude Opus 5.6, environ le double.
- 2 000 jetons de consignes techniques en plus par appel.
- Sortie facturée à 2,5 fois le texte visible, pour la réflexion du modèle.
- Une reprise pour un tiers des maisons en B et C (observé : 4/12 en B, 0/12 en C), 1 sur 12 en A.
- En B et C, une relecture de l'image par un modèle (non testée ici).
- Les pièces courantes remplissent les gabarits sans modèle. **Deux nouvelles compositions par maison et par mois** sont écrites par le modèle.

## Par maison

|                                          | A      | B      | C      |
| ---------------------------------------- | ------ | ------ | ------ |
| Création de l'identité et de 3 pièces    | 0,01 $ | 0,16 $ | 0,15 $ |
| Nouvelle composition, relecture comprise | 0      | 0,07 $ | 0,06 $ |
| Première année (24 compositions)         | 0,01 $ | 1,8 $  | 1,6 $  |

La mémoire des voisines ajoute environ 0,01 $ à la création.

## Modèle, première année

| Maisons | A     | B        | C        | B si 8 compositions par mois |
| ------- | ----- | -------- | -------- | ---------------------------- |
| 100     | 1 $   | 180 $    | 160 $    | 680 $                        |
| 1 000   | 10 $  | 1 800 $  | 1 600 $  | 6 800 $                      |
| 10 000  | 100 $ | 18 000 $ | 16 000 $ | 68 000 $                     |

## Travail humain

Mesuré : après une reprise, aucune pièce ne restait en échec au contrôle. Mais les juges ont vu des défauts que le contrôle laisse passer. Hypothèse prudente : une maison sur dix demande 20 minutes d'un directeur artistique à la création (B et C), à 60 $ de l'heure.

| Maisons | Heures à la création | Coût     |
| ------- | -------------------- | -------- |
| 100     | 3 h                  | 200 $    |
| 1 000   | 33 h                 | 2 000 $  |
| 10 000  | 330 h                | 20 000 $ |

Deux autres charges, non chiffrées : l'entretien de l'expertise (hypothèse : 1 à 2 jours d'expert par mois, à peu près indépendant du nombre de maisons) et, en A, le dessin de nouvelles compositions à mesure que les maisons se ressemblent.

**À retenir : le temps humain pèse autant ou plus que le modèle. Le bon levier est la qualité des contrôles, pas un modèle moins cher.**

Non compris : développement, hébergement, rendu des images, polices, droits photo, photographe, temps du restaurateur.
