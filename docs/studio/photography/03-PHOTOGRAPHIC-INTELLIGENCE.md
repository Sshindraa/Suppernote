# 03 — Intelligence photographique

Ce que Studio doit savoir faire, et où chaque capacité vit. Objectif : le restaurateur voit une proposition juste, jamais un atelier.

## Ce qui fait l'expertise

Elle n'est pas dans un modèle d'image. Elle tient en cinq couches possédées par Suppernote :

1. **La connaissance de la maison** (bibles, [houses/](houses/), [12](12-PHOTOGRAPHIC-MEMORY.md)) : ce qu'elle montre, ce qu'elle refuse, ses droits.
2. **La décision** ([04](04-IMAGE-DECISION-ENGINE.md)) : quoi faire de cette demande, avec une raison lisible.
3. **La prise de vue guidée** ([13](13-MOBILE-PHOTOGRAPHER.md)) : obtenir une bonne matière en moins d'une minute.
4. **La transformation bornée** ([09](09-IMAGE-FIDELITY.md)) : corriger sans changer ce qui est promis.
5. **Le contrôle** ([10](10-ANTI-AI-SLOP.md), [11](11-QUALITY-CONTROL.md)) : refuser.

Un fournisseur d'images, s'il y en a un un jour, se branche sous la couche 4 et ne possède rien des autres.

## Les six situations du brief

| Situation                                  | Réponse par défaut                                                        | Limite                                                      | Si l'on va plus loin                                                                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Photos professionnelles disponibles** | choisir la bonne, recadrer par format, ne rien retoucher                  | crédit et droits par support ; ne pas répéter la même image | jamais de « amélioration » d'une photo de photographe sans son accord                                                                                            |
| **B. Photos ordinaires au téléphone**      | correction classique, recadrage                                           | voir le tableau ci-dessous                                  | la retouche commerciale demande validation et n'existe pas en V1                                                                                                 |
| **C. Photo du plat inutilisable**          | redemander ; à défaut, typographie                                        | flou, zones brûlées, plat coupé : rien à « récupérer »      | une reconstruction invente des détails : hors V1. Si un jour testée : original affiché à côté, zones inventées signalées, validation explicite, mention publique |
| **D. Photos de la maison, pas du plat**    | ambiance, geste vérifié, matière, illustration déjà dessinée, typographie | ne jamais légender comme le plat                            | —                                                                                                                                                                |
| **E. Aucune photo**                        | composition typographique, illustration de la maison                      | pas d'image qui simule un document                          | concept photoréaliste : refusé ; illustration manifestement dessinée : possible                                                                                  |
| **F. Nouvelle photo indispensable**        | une demande courte, au bon moment                                         | une fois ; pas pendant le service ; « Sans photo » accepté  | —                                                                                                                                                                |

Formulation de F : « Pour présenter la blanquette de jeudi, une photo de l'assiette près de la fenêtre suffira. »

### B. Correction ou modification commerciale ?

| Correction (automatique, réversible)                       | Modification commerciale (jamais automatique)  |
| ---------------------------------------------------------- | ---------------------------------------------- |
| balance des blancs, exposition, niveaux                    | ajouter, retirer ou déplacer un aliment        |
| netteté légère, bruit                                      | grossir la portion, remplir l'assiette         |
| rotation, redressement, recadrage qui garde le plat entier | changer la vaisselle, la table, le fond        |
|                                                            | changer la cuisson, la couleur d'un ingrédient |
|                                                            | ajouter vapeur, brillance, gouttes             |
|                                                            | effacer une imperfection **du plat**           |

Cas limite : effacer une miette sur la nappe ou un objet étranger au bord. Non prévu en V1 ; le recadrage le fait presque toujours.

La balance des blancs est elle-même une limite : si elle change la couleur perçue d'une cuisson ou d'une sauce, on revient à l'original. **[Mesuré]** elle a abîmé une image d'ambiance ([01](01-PHOTOGRAPHIC-RESEARCH.md) A7), d'où un mode « ambiance » qui ne touche pas aux couleurs.

## Ce que nos prototypes savent faire aujourd'hui

| Capacité                                              | État                          | Mesure ou limite                                                 |
| ----------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------- |
| Netteté, exposition, zones brûlées, dominante, taille | fonctionne sur l'appareil     | 13–51 ms sur 7 images 960 px, **MacBook Air, pas un téléphone**  |
| Correction et recadrage                               | fonctionne                    | 10–16 ms ; n'invente aucun pixel                                 |
| Choix de la plus nette parmi plusieurs                | fonctionne                    | netteté seulement, pas la composition                            |
| Décision parmi les images de la maison                | moteur de référence, 13 tests | métadonnées saisies à la main                                    |
| Reconnaître le plat, le désordre, la composition      | **non fait**                  | demanderait un modèle de vision (coût en [17](17-COST-MODEL.md)) |

Seuils de netteté étalonnés sur 7 images avec flous simulés : rejet sous 25, doute sous 120. Trop peu pour être fiables ; à refaire avec de vraies photos floues de restaurants.
