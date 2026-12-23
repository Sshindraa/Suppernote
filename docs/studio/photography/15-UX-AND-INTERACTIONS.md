# 15 — Expérience dans Studio

Maquettes : [`prototypes/studio-proposition.html`](prototypes/studio-proposition.html), six états. La photo vit dans l'étape « Message » existante : **aucune nouvelle page**.

## Principe

Studio arrive avec **une proposition déjà faite** et une sortie. Jamais de sélecteur de style, de modèle, de fournisseur, de paramètre ni de consigne.

## Les six états

| État                                 | Ce qu'on montre                                                            | Actions (jamais plus de deux, plus l'action principale de la campagne) |
| ------------------------------------ | -------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Une photo convient                   | la photo, sa date, « pas envoyée depuis 3 semaines »                       | Changer la photo                                                       |
| Photo ajustée                        | « Éclaircie et recadrée. Le plat n'est pas retouché. »                     | Voir l'originale (la version affichée est celle qu'on garde)           |
| Il manque une photo, et il est temps | la composition en texte, une phrase                                        | Prendre une photo · Sans photo                                         |
| Pas de photo, par choix              | fermeture : texte seul                                                     | aucune                                                                 |
| On montre la maison, pas le plat     | la salle, dit clairement                                                   | Sans photo                                                             |
| Le plat a changé                     | « La photo de la blanquette a été retirée : ce n'est plus le plat servi. » | Prendre une photo                                                      |

« Améliorer cette photo » n'apparaît que si la correction n'est pas automatique ; en V1 elle l'est, et le seul geste utile est de voir l'originale : ce qui est à l'écran est ce qui sera gardé.

## Contrôle et compréhension

- Toute transformation se dit en une phrase et s'annule.
- « Pourquoi cette proposition ? » : les raisons du moteur, repliées par défaut.
- Un changement de plat ou de droit ne modifie jamais un brouillon enregistré sans le dire.

## Deux restaurateurs

- **Au téléphone, entre deux services** : la proposition est prête, un toucher la garde.
- **Moins d'une minute, sans photo** : « Sans photo » donne un message complet, pas un trou.

## Ton et forme

Phrases courtes, à la deuxième personne, sans « IA », « optimiser », « booster ». Identité Suppernote de l'interface (noir, ivoire, champagne) ; les créations gardent l'identité de la maison. À vérifier avant intégration : cibles tactiles d'au moins 44 px, texte de remplacement de chaque image, contraste.

## Texte d'une invitation

Trois niveaux, chaque fait une seule fois : le jour et le service, le plat en grand, les horaires. Une phrase facultative n'apparaît que si elle apporte un fait (un accompagnement) ; si elle redit le plat, le jour ou l'heure, elle est écartée et le gérant le voit (`prototypes/parcours/invitation.js`). L'objet de l'e-mail reprend le jour et le plat : il se lit seul, dans la boîte de réception.

## Deux entrées : l'invitation d'abord (A) ou la photo d'abord (B)

Côte à côte : [`prototypes/comparaison.html`](prototypes/comparaison.html), à ouvrir par le serveur ([13](13-MOBILE-PHOTOGRAPHER.md)). Carte, service, envois passés et reconnaissance sont **simulés**.

| Gestes dans l'application, hors appareil photo | A                                | B                     |
| ---------------------------------------------- | -------------------------------- | --------------------- |
| Invitation avec photo, sans doute              | 4, une fois l'invitation ouverte | 3, en partant de rien |
| Doute sur le plat                              | sans objet                       | 4                     |
| Garder la photo pour plus tard                 | pas prévu                        | 2                     |
| Rien à annoncer                                | pas prévu                        | 1, puis « Terminé »   |

B ne pose une question que si la réponse change la proposition. « Rien à annoncer » couvre : service complet ou passé sans autre date, plat absent de la carte, photo de salle, invitation partie il y a moins de sept jours (seul cas où l'on peut passer outre). La photo entre dans la mémoire de la maison dans tous les cas où elle est exploitable.

**Recommandation : B comme geste d'entrée de l'application mobile, A conservé pour les annonces prévues à l'avance.**

- B part de ce que le restaurateur a devant lui, l'assiette, et non d'une campagne à créer.
- B ne dépend pas d'une reconnaissance parfaite : avec deux ou trois plats du jour, choisir coûte un toucher.
- B sait ne rien proposer, sans perdre la photo.
- A reste nécessaire pour annoncer quelque chose qu'on ne peut pas encore photographier (jeudi prochain, une soirée, une fermeture), et peut alors reprendre une photo gardée par B.
- Les deux doivent finir sur la même relecture et partager la même mémoire (les prototypes ont encore deux mémoires séparées).

Conditions avant d'intégrer B : une carte avec des plats et leurs jours, l'état du service, l'historique des envois, et des droits et une provenance attachés aux photos. Aujourd'hui le schéma n'a pas d'entité plat et `RestaurantImage` ne porte ni droits, ni provenance, ni plat.

Risques à observer : attendre un message de chaque photo ; prendre « Rien à annoncer » pour une panne ; sur petit écran, une photo verticale réduite dans le format e-mail (elle est montrée entière, jamais recadrée).

Ce qui ferait changer d'avis, à mesurer avec cinq restaurateurs essayant A et B en alternant l'ordre : le temps jusqu'à « C'est prêt », les corrections de plat, et s'ils prennent réellement la photo avant d'avoir une intention d'annonce.

## Non testé

Aucun restaurateur n'a vu ces écrans, ni aucun téléphone réel. La recommandation est un jugement de conception, pas un résultat.
