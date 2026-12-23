# La treizième maison : bilan

**Recommandation : ne rien demander avant la première proposition.** Poser la question de la photo seulement après « Ça ne nous ressemble pas », avec « Continuer sans photo ». La ressemblance ressentie par un gérant reste une question ouverte : aucun humain n'a jugé.

- [Parcours du gérant](parcours.html)
- [Test à l'aveugle](test-aveugle.html), et sa [recette](RECETTE.md)

## Ce qui a été fait

Maison fictive, « La Remise » (aucun dossier volontaire n'existait sur le Mac), et « Chez Odette » pour rejouer avec un autre nom. Protocole et règle de décision écrits avant de générer. Le créateur ne recevait que les faits publiables. Les quatre premières propositions ont été figées (empreintes) avant d'écrire le détail du gérant sur le disque. Détail 1 : une photo, décrite en mots, d'une balance de marchand et de ses poids. Détail 2 : « Alors, on vous voit à midi ? ».

L'isolement tient à des contextes séparés et à des consignes, pas à un bac à sable.

## Le premier jet

![Premiers jets](images/1-premiers-jets.png)

Le nom dicte l'idée : « La Remise » donne deux fois des vantaux, « Chez Odette » deux fois un feston de bistrot.

## La reprise et le second jet

![Reprise](images/2-reprise-et-second-jet.png)

Une seule pièce sur dix avait un défaut détecté (« purée » coupé à 390 px). Une reprise l'a corrigé. Ce défaut ne se voit qu’à 390 px. À droite, « La Remise » au premier et au second jet : le second ajoute « Poussez la porte, la table est au bout. », une affirmation inventée sur la salle que le programme ne voit pas.

## Ce que le détail change

![Avec la balance](images/3-avec-la-balance.png)
![Avec la phrase](images/4-avec-la-phrase.png)

La balance est suivie quel que soit le nom. La phrase du gérant donne un titre, mais l'image vient encore du nom. La même balance donne trois fois « La juste mesure » ou presque : risque que deux voisins se ressemblent.

Trois juges-modèles, paires à offre et format identiques, noms masqués :

| Comparaison avec la version sans détail | « vient d'une maison précise »                               | « je l'enverrais »    |
| --------------------------------------- | ------------------------------------------------------------ | --------------------- |
| Balance (4 paires)                      | 10 voix sur 12                                               | 5 sur 12              |
| Phrase (2 paires)                       | 3 sur 6                                                      | 3 sur 6               |
| Témoin : deux jets sans détail          | le second jet 3/3 pour La Remise, « aucune » 3/3 pour Odette | le second jet 6 sur 6 |

Les juges disent correctement, 30 fois sur 30, quelle annonce a reçu quel détail ou aucun : il se voit. Mais il ne rend pas l'annonce plus « envoyable », et changer de jet pèse autant que changer d'entrée. La règle fixée d'avance demandait les deux tiers sur les deux questions : elle n'est pas atteinte. Ces trois juges répondent presque toujours pareil, comptez-les comme un seul avis.

## La maison reprise de mémoire, sur trois supports

![Trois supports](images/5-trois-supports.png)

Un nouveau créateur, avec seulement la direction et la pièce approuvées, a produit la publication du midi, la story de fermeture (21 h, sans horaires habituels) et l'e-mail du 21 janvier (plat long, prix non confirmé : rien n'est dit). Aucun plat ni prix précédent repris. La direction retenue est le premier jet, comme fixé d'avance, même si les juges préféraient le second.

## Défauts encore visibles

- Story : la date est écrite deux fois et la fermeture annoncée trois fois.
- Publication : « céleri » reste seul sur sa ligne.
- « 17 € Plat / du jour » passe à la ligne au milieu sur « Chez Odette ».
- L'objet dit « formule à 17 € » alors que la pièce dit « Plat du jour ». C'est la règle d'objet existante de Studio, reprise telle quelle. Je ne l'ai pas modifiée.

## Protections

|                                           | Cas                                                                                                                                                                                                      |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vu par le programme                       | statut interne, ancien montant (objet compris), horaires habituels sur une fermeture, plat d'un autre jour, réservation promise sans lien, mot coupé, heure coupée, motif sur le titre, contraste faible |
| Bloqué ou « à compléter » avant rédaction | date sans offre, deux offres, deux fermetures, heure hors service                                                                                                                                        |
| Refusé par une règle                      | photo d'une autre maison, retirée ou non autorisée sur le support ; texte du gérant signalé sans être modifié                                                                                            |
| Échappe au programme                      | libellé de prix mal coupé, affirmation inventée sur la salle, heure et unité dans deux blocs, date en double                                                                                             |

Un relecteur-modèle isolé a vu les quatre défauts de la dernière ligne. Il a aussi signalé des problèmes sur les quatre pièces « propres », dont de fausses alertes (ma liste de faits abrégeait les plats). C'est un signal utile, pas une barrière. Après un échec : une reprise, puis une version typographique sobre. Aucun contrôle ne vaut accord humain.

## Chiffres

- Gestes : accepter 1 ; garder le style 1 de plus ; corriger un prix 3 et la saisie ; demander une autre proposition 4.
- Reprises automatiques : 1. Intervention manuelle sur une création : 1 (la phrase sur la salle retirée de la seconde proposition du parcours).
- Corrections de mon banc : 2 (collision de style sur le nom, fausse alerte « texte recouvert »).
- Modèle : 20 exécutions d'agents, environ 62 000 à 82 000 tokens chacune, contexte de l'outil compris. Coût en euros et coût en production : inconnus. Aucune génération d'image, aucun appel à un fournisseur ajouté.
- Tests : 25 sur les protections, 8 sur le parcours et le test à l'aveugle à 375, 390, 820 et 1440 px. 33 sur 33 passent, sur Chromium dans le cloud.

## Limites

Maison et photo fictives. Juges et relecteur sont des modèles. Deux jets par cas, c'est peu. Pas de téléphone réel, pas de Safari, pas de client de messagerie réel. Le banc (`banc.zip`) est archivé tel quel : ses chemins sont ceux de la machine cloud.

## Suite proposée

Faire la recette avec un gérant. Pour juger la ressemblance, il faut refaire les pièces avec **sa** maison et, avec son accord, sa photo. Ensuite seulement, essayer « deux jets, un relecteur choisit », puisque l'écart entre jets est fort.
