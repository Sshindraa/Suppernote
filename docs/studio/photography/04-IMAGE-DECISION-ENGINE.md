# 04 — Moteur de décision

Implémentation de référence : [`experiments/decision/decide.mjs`](experiments/decision/decide.mjs), version **e1.1** (lot E.8), fonction pure, sans réseau ni modèle. Tests : [`decide.test.mjs`](experiments/decision/decide.test.mjs), 26/26. Sorties conservées : [avant correction](experiments/decision/e8-avant.txt) et [après](experiments/decision/e8-apres.txt). Non branchée à l'application.

## Entrées

| Entrée           | Exemple                                                                                         | Source prévue                    |
| ---------------- | ----------------------------------------------------------------------------------------------- | -------------------------------- |
| maison           | `houseId`, obligatoire                                                                          | session authentifiée             |
| intention        | faim, venir, confiance, partager, revenir, savoir-faire, information                            | l'invitation Studio              |
| sujet            | plat (identifiant **et version**), salle, façade, geste, équipe                                 | carte du jour                    |
| support et ratio | e-mail 3:2, publication 4:5, story 9:16, affiche                                                | campagne                         |
| images           | maison, provenance, origine, droits **par support**, qualité et dimensions, expiration, retrait | mémoire photographique           |
| demande de photo | plat disponible avant l'envoi, service en cours, dernière demande, refus                        | réservations et réponses passées |

## Qui peut afficher quoi (`refusal`)

Une image n'est utilisée que si **tout** est vérifié : même maison (un identifiant absent ne vaut rien), provenance connue (`prise_dans_la_maison`, `fournie_par_photographe`, `importee_par_la_maison`), origine documentaire (`original`, `corrigee`, ou dessin pour le sujet `illustration`), ni refusée ni retirée, non expirée (une date d'expiration sans date du jour compte comme expirée), droit `allowed` pour ce support. La règle vaut pour le plat, la façade, la salle, l'équipe, le geste et l'illustration. Un plat ne correspond que si identifiant et version sont **présents et égaux** des deux côtés.

## Correction et cadrage sont deux étapes (`framing`)

1. Le cadrage est examiné pour le format demandé : identique, recadrage (le plat tient **et** les pixels restants suffisent) ou cadre entier dans une composition adaptée. Sans dimensions connues, ou si même le cadre entier est trop petit, l'image est écartée.
2. La correction s'ajoute ensuite : `corriger` porte `fixes` **et** `framing`.

Tailles de référence : 1200×800, 1080×1350, 1080×1920, 2480×3508 ; agrandissement toléré 1,15. Hypothèses.

## Résolution gardée (`keptSize`)

L'admissibilité se calcule sur les pixels réellement conservés. Une copie bornée à 1600 px rendait une verticale 2160×3840 trop petite pour une story (900×1600). La copie gardée est désormais la plus petite réduction qui couvre encore chaque format demandé (grand côté borné à 3600 px), et jamais un agrandissement. Les mesures de netteté et de lumière restent faites sur 1600 px : les seuils ne bougent pas.

## Brouillons (`resolveDraft`)

À chaque retour et à chaque changement de support, l'image principale, les variantes et les miniatures sont relues. Ce qui n'est plus permis s'affiche en typographie avec un signal sur le seul contenu concerné. **Le brouillon enregistré n'est pas modifié** (règle C.2).

## Ce que la production devra faire côté serveur

Ce moteur croit les champs qu'on lui passe : c'est un banc, pas une sécurité. Il ne démontre aucune fuite en production, où cette bibliothèque n'existe pas. Le jour venu, le serveur devra :

- déduire la maison de la session, jamais d'un champ envoyé par le navigateur ;
- ne lire les images qu'avec un filtre `restaurant_id` dans la requête, et vérifier l'appartenance de chaque identifiant reçu ;
- relire droits, expiration et version du plat au rendu **et au moment de l'envoi** ;
- servir fichiers et miniatures par des liens courts liés à la maison, et les invalider au retrait ;
- couvrir par des tests d'accès croisé entre deux maisons.

## Décisions

`conserver`, `recadrer`, `corriger`, `demander_photo`, `illustrer`, `typographie` sont actives. Chaque sortie garde `fallback: typographie`. `generer_concept` existe mais est désactivée. **Retoucher** et **Recomposer** (au sens d'inventer des zones) ne sont pas implémentées. **Recomposer la mise en page** autour d'une photo entière est rendu par `conserver` avec `layout: photo_entiere_dans_la_composition`. **Renoncer** à l'image est `typographie` : c'est une réussite, pas un échec.

## Ordre des règles

1. Information de service → façade autorisée, sinon texte. Jamais un plat.
2. Chercher les images du bon sujet (et de la bonne version du plat), autorisées **pour ce support**, non refusées, non expirées, non générées, sans défaut irrécupérable (floue, brûlée, trop petite).
3. Classer : pas utilisée depuis 14 jours, validée par la maison, puis le moins de corrections.
4. Si une image passe : corriger → recadrer si le sujet reste entier → sinon adapter la composition → sinon conserver.
5. Sinon, pour une intention de nourriture : demander une photo si le plat est disponible avant l'envoi, hors service, pas de demande depuis 14 jours, pas de refus.
6. Sinon, pour venir, savoir-faire, confiance : salle, geste ou équipe, **sans légende de plat**.
7. Sinon, illustration de la maison, sinon typographie.

## Explicabilité

Chaque sortie contient la version de la politique, la décision, au plus deux actions et une à deux raisons en français, affichables sous « Pourquoi cette proposition ? ».

## Invariants testés

Droit refusé sur un support n'est jamais contourné ; un changement de version du plat écarte l'ancienne photo ; une image générée ou refusée n'est jamais choisie ; même entrée, même sortie.

## Limites

- Seuils et délais (25, 70, 6 %, 14 jours, 1,15) sont des hypothèses.
- « Le recadrage garde le sujet entier » repose sur une métadonnée (`subjectFitsAspects`) que rien ne calcule encore : en V1, la confirmer d'un geste au moment de l'ajout, ou ne jamais recadrer les plats.
- Le moteur ne juge pas la beauté. Le choix entre deux photos valables reste à la maison.
- La version du plat suppose que Suppernote sache qu'un plat a changé. **Le schéma actuel n'a pas d'entité plat** ([18](18-TECHNICAL-ARCHITECTURE.md)).
