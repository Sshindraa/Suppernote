# 19 — Feuille de route

Proposition. Rien ne démarre sans l'accord de Hamza. Chaque étape a une porte de sortie. Durées non estimées : elles dépendent de qui réalise.

| Étape                                  | Contenu                                                                                       | Passe si                                                                                                                     | Sinon                                      |
| -------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| **0. Preuve** (sans code produit)      | 5 restaurateurs volontaires prennent des photos avec le prototype ; galerie jugée à l'aveugle | la majorité obtient une photo utilisable en moins d'une minute ; B n'est pas jugée moins fidèle que A                        | revoir le guidage avant tout développement |
| **1. Bibliothèque et droits**          | `PhotoAsset`, droits par support, envoi de fichier, original conservé, plat et version        | aucun usage sans droit possible, tests à l'appui                                                                             | ne pas aller plus loin                     |
| **2. Photographe de poche**            | demande, appareil natif, mesures, correction, recadrage, validation                           | photos gardées, retours à l'original rares                                                                                   | simplifier                                 |
| **3. Décision dans Studio**            | les six états de [15](15-UX-AND-INTERACTIONS.md), repli typographique                         | les propositions sont le plus souvent gardées telles quelles                                                                 | ajuster les règles                         |
| **4. Bibles et variation**             | bible par maison, différence entre voisines, demandes de photo espacées                       | le test sans nom ni couleur distingue les maisons                                                                            |                                            |
| **5. Génération bornée** (facultative) | fond ou extension, pixels du plat intacts ; illustration                                      | les critères fixés dans [16](16-EXPERIMENTAL-PROTOCOL.md) ; avis juridique ; conditions fournisseur écrites ; budget accepté | ne pas l'ajouter                           |

## Ce qu'il faut décider, et quand

1. **Maintenant** : accepter que la V1 ne génère rien.
2. **Étape 0** : trouver les cinq restaurateurs.
3. **Avant l'étape 1** : avis juridique sur les droits et la déclaration d'un geste.
4. **Avant l'étape 5** : budget d'essai (environ 6 à 65 $ de calcul) et refus d'entraînement écrit.

## Ne pas construire

Sélecteur de styles ou de modèles ; éditeur de photo ; crédits visibles ; génération de plats ; application native avant que le web ait montré ses limites ; note esthétique automatique présentée au restaurateur.
