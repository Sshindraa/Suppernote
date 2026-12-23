# Maison Book et apprentissage

Exemple : `houses/carmelo/maison-book.example.json`. Aucune base de données à ce stade.

## Cinq natures, qui ne se transforment pas l'une en l'autre

| Nature               | Exemple                          | Durée                                       | Peut devenir règle ?               |
| -------------------- | -------------------------------- | ------------------------------------------- | ---------------------------------- |
| `fait_commercial`    | Tagliolini à la truffe jeudi     | Expire au service                           | Non                                |
| `identite_durable`   | Nom du plat intact, vouvoiement  | Jusqu'à retrait                             | Déjà une règle                     |
| `preference_travail` | « Titres plus petits »           | Jusqu'à retrait, par personne ou par maison | Oui, sur demande explicite         |
| `ressource_visuelle` | Photo autorisée pour l'e-mail    | Selon le droit                              | Non                                |
| `hypothese_creative` | « Le damier parle aux habitués » | Revue à date                                | Seulement après validation humaine |

## Chaque entrée porte

valeur, nature, maison, source, confiance (`faible`, `moyenne`, `forte`), statut (`observe`, `propose`, `valide`), date, validité, périmètre, supports, exceptions, qui peut modifier, comment supprimer.

## Règles

- Une observation reste une observation. Aucun passage automatique en règle.
- Une exception s'applique à une création et ne change pas la règle.
- « Oublier » retire la règle pour la suite ; les créations approuvées restent figées.
- Ouvertures, clics et réservations ne prouvent aucune préférence artistique.
- Aucune fuite entre maisons, y compris d'un même groupe.
- Un droit retiré exclut la ressource et signale les créations qui l'utilisent.

## Parcours du restaurateur

Maquette : `prototypes/parcours-restaurateur.html`. Aucun questionnaire.

1. Une première invitation est déjà composée.
2. « Est-ce que cela vous ressemble ? » : Oui, Presque, Pas vraiment.
3. Toucher un élément pour le changer, ou écrire « plus calme », « sans photo ».
4. Après un changement : « Cette fois seulement » (défaut) ou « Pour les prochaines ».
5. « Ce que je retiens » : la liste, en phrases, avec « Oublier ».
6. « Continuer sans personnaliser » est toujours là.

Jamais à l'écran : prompt, modèle, fournisseur, coût interne, réglage de génération.
