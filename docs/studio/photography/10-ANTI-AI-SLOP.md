# 10 — Défauts d'artifice

Pour chaque défaut : le reconnaître, le prévenir, ce qu'une machine peut détecter, ce que l'humain regarde, quand rejeter sans discussion. « Auto : non fiable » veut dire qu'aucune détection n'a été construite ni testée ici.

| Défaut                   | Reconnaître                                   | Prévenir                          | Détection auto                                | Revue humaine                    | Rejet définitif                               |
| ------------------------ | --------------------------------------------- | --------------------------------- | --------------------------------------------- | -------------------------------- | --------------------------------------------- |
| Brillance huileuse       | reflets identiques partout                    | pas de « glacé » demandé          | part de zones très claires (faible)           | comparer au plat réel            | sur un aliment mat                            |
| Saturation               | rouges et verts fluo                          | pas d'étalonnage « appétit »      | histogramme de saturation (faisable)          | cuisson crédible ?               | couleur qui change la cuisson                 |
| Ingrédient inventé       | herbe, graine, sauce absente de la fiche      | `facts` fermés                    | vision + liste d'ingrédients (non fiable)     | liste contre image               | **toujours**                                  |
| Fausse vapeur            | volutes identiques, plat froid vapeur         | interdite à la génération         | non fiable                                    | le plat fume-t-il ?              | vapeur ajoutée                                |
| Matière plastique        | surface lisse sans grain                      | montrer l'original en référence   | non fiable                                    | zoom                             | sur le sujet                                  |
| Lumière incohérente      | deux directions, objets éclairés différemment | une source déclarée               | non fiable                                    | suivre les ombres                | sujet et fond discordants                     |
| Ombres impossibles       | objet flottant, ombre absente                 | composition avec ombre de contact | non fiable                                    | base des objets                  | flottement visible                            |
| Perspective déformée     | assiette elliptique contre table à plat       | même angle pour fond et sujet     | non fiable                                    | bords de table                   | sur le sujet                                  |
| Vaisselle incohérente    | deux services différents, assiette d'emprunt  | vaisselle réelle seulement        | comparaison de références (non fiable)        | est-ce leur assiette ?           | **toujours**                                  |
| Couverts déformés        | dents fusionnées                              | éviter les couverts générés       | non fiable                                    | zoom                             | **toujours**                                  |
| Mains                    | doigts, articulations                         | mains réelles seulement           | non fiable                                    | zoom                             | **toujours**                                  |
| Portion trompeuse        | plus haute, plus pleine que servie            | ne jamais générer le sujet        | comparaison de surface du plat (faisable)     | la cuisine confirme              | **toujours**                                  |
| Motifs répétés           | pois, grains clonés                           | —                                 | auto-corrélation (faisable, non testée)       | zoom sur les textures            | visible à taille réelle                       |
| Faux flou                | contour découpé, flou uniforme                | pas de flou ajouté                | non fiable                                    | bord du sujet                    | halo                                          |
| Symétrie excessive       | disposition au cordeau                        | ne pas la demander                | faible                                        | paraît posé ?                    | —                                             |
| Cuisine trop parfaite    | inox vierge, rien qui traîne                  | photos réelles                    | non                                           | est-ce leur cuisine ?            | cuisine inventée                              |
| Fond générique           | marbre, bois sombre de banque d'images        | surfaces de la bible              | comparaison aux maisons voisines (non fiable) | reconnaît-on la maison ?         | fond qui n'existe pas présenté comme la salle |
| Accessoires sans rapport | huile, épices, fleurs décoratives             | liste fermée                      | non fiable                                    | chaque objet a-t-il une raison ? | produit non proposé                           |
| Identité interchangeable | pourrait être n'importe où                    | constantes de la bible            | ressemblance entre maisons (à construire)     | test sans nom ni couleur         | —                                             |
| Séduisant mais faux      | très belle image, autre plat                  | contrôle des faits avant le goût  | non                                           | la maison : « c'est chez moi ? » | **toujours**                                  |

## Ce qui compte

Les défauts grossiers disparaissent des modèles récents. Le cas dangereux est l'image **crédible et fausse** (babka, truffe de la démo, [01](01-PHOTOGRAPHIC-RESEARCH.md) C) : seuls les faits la démasquent. D'où l'ordre : faits et droits, puis artifices, puis goût. Et la seule prévention sûre est de **ne pas générer le sujet**.
