# 16 — Protocole expérimental

## Ce qui existe déjà

Galerie locale : [`experiments/galerie/index.html`](experiments/galerie/index.html) (Internet nécessaire : les photos viennent de Wikimedia Commons).

- 7 cas en aveugle : **A** original, **B** correction classique, **E** composition typographique ; ordre mélangé ; trois questions.
- « Photo ou fabriquée ? » : 7 images.
- Atelier : mesures, temps, recadrages.

Les réponses restent dans le navigateur. **Aucun résultat de personne n'a été recueilli.** Les variantes **C** (retouche générative) et **D** (génération) n'ont pas été produites.

## Question et hypothèses

« Que faut-il faire d'une photo ordinaire pour donner envie sans tromper ? »

- H1 : B est préférée à A sur « envie de manger » sans perdre en « c'est le vrai plat ».
- H2 : C et D gagnent en attrait et perdent en fidélité ; au moins une D sur cinq contient un fait faux.
- H3 : pour une information de service, E est préférée.

## Matière

Au moins 5 maisons réelles volontaires (les profils : trattoria, cantine du midi, gastronomique, brasserie, petite cuisine), 8 plats ou scènes chacune, photos prises par elles, droits écrits. **Pas de donnée de client final.**

## Variantes

|     | Contenu                                                  | Condition                     |
| --- | -------------------------------------------------------- | ----------------------------- |
| A   | original recadré au format                               | libre                         |
| B   | correction classique                                     | libre                         |
| C   | fond ou abords modifiés par IA, pixels du plat d'origine | **budget et accord de Hamza** |
| D   | image générée à partir de la fiche                       | **idem** ; jamais publiée     |
| E   | typographie sans photo                                   | libre                         |

Pour C et D : mêmes 40 sources, 2 fournisseurs, 3 tentatives ; on garde **toutes** les sorties, rejets compris. Budget estimatif : 40 × 2 × 3 × 2 variantes = 480 images, soit environ 6 à 65 $ de calcul aux tarifs de [07](07-PROVIDER-COMPARISON.md), à vérifier par estimation d'API avant lancement. Prérequis : entraînement refusé par écrit, accord de sous-traitance.

## Juges

1. **Le restaurateur** (fidélité : « est-ce votre plat, votre salle ? »), seul juge des faits, avec la cuisine.
2. **30 à 50 personnes du public**, réparties, sans savoir la variante.
3. **Deux professionnels de l'image** pour la qualité et la singularité.

Un modèle peut pré-trier les artifices ; ses notes ne comptent pas comme préférence.

## Critères

| Critère                             | Mesure                                                      |
| ----------------------------------- | ----------------------------------------------------------- |
| envie de manger ; envie de réserver | choix forcé par paires, puis note 1 à 5                     |
| authenticité                        | « cette photo a-t-elle été prise là-bas ? »                 |
| fidélité plat et maison             | oui/non par le restaurateur, motif                          |
| qualité ; singularité               | note par les professionnels ; test sans nom                 |
| lisibilité petite taille            | sujet reconnu à 120 px en 2 s                               |
| cohérence                           | 6 créations d'une même maison, puis mélangées avec d'autres |
| risque de tromperie                 | nombre de faits faux par image                              |
| coût par image exploitable          | dépense totale ÷ images acceptées                           |
| temps restaurateur                  | chronométré, de la demande à la validation                  |

## Décisions fixées d'avance

- Une variante avec **un seul** fait faux non détecté par le contrôle est éliminée des usages documentaires.
- C n'entre au produit que si elle bat B d'au moins 15 points en choix forcé **et** garde 100 % de fidélité sur les images acceptées **et** coûte moins de 0,50 $ par image exploitable.
- D reste exclue pour le plat, quel que soit son score.
- Si B ne bat pas A, la correction devient facultative.

## Statistiques et limites

Choix par paires : à 100 jugements par comparaison, un écart de 50 à 65 % se détecte raisonnablement ; en dessous, ne pas conclure. Une préférence déclarée n'est pas une réservation : un essai commercial demanderait un protocole distinct.

## Galerie corrigée (lot E.8)

[`experiments/galerie-v2/index.html`](experiments/galerie-v2/index.html). L'ancienne reste comme référence : la photo corrigée y était en première position dans les **7 cas sur 7** (vérifié), ce qui peut biaiser.

- **Deux questions séparées** : « quelle photo donne le plus envie ? » (original et correction, même cadrage) et « quelle invitation publieriez-vous ? » (original, corrigée, typographique ; même format, mêmes faits, même identité).
- **Positions contrebalancées** ([`balance.js`](experiments/galerie-v2/balance.js), 6 tests) : sur 6 cas, chaque variante occupe chaque position autant de fois pour un participant ; sur 6 participants, autant de fois pour un cas. Même numéro, même ordre.
- Correspondance non affichée avant « Révéler », réponses figées ensuite.
- Fidélité : « Impossible à juger » par défaut ; les autres réponses demandent d'avoir vu l'assiette.
- Trois maisons d'essai fictives (Les Tilleuls, Comptoir Marceau, Chez Noor) ; les photos viennent d'ailleurs et sont signalées. Ni Carmelo ni La Cantine.

Viser un multiple de 6 participants. Essai terrain : [fiche](experiments/fiche-essai-terrain.md).
