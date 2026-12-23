# 20 — Preuves et limites

## E.8 bis — trois corrections et « la photo d'abord » (22/12/2026)

### Tests automatisés

- Trois défauts reproduits avant correction : 2 cas sur 8 réussis (`prototypes/tests/avant.txt`). Après : 9 sur 9 (le neuvième, la résolution en 2160×3840, ne pouvait pas s'exécuter avant : la photo n'était pas affichée).
- Moteur : 28 tests. Galerie : 6. Textes et décisions « photo d'abord » : 5.
- Parcours B dans Chromium à 375 et 390 px : 59 vérifications, images de synthèse, aucune requête externe ni envoi.

### Ce que cela ne montre pas

- Aucun téléphone réel : mémoire, durée de traitement d'une photo de 12 ou 48 Mpx, Safari, ouverture de l'appareil, transitions.
- Aucune reconnaissance : elle est simulée, comme la carte, le service et les envois.
- Aucun restaurateur : les gestes sont comptés, leur facilité n'est pas mesurée.

## Lot E.8

### Tests automatisés

| Quoi                                                                               | Avant               | Après      |
| ---------------------------------------------------------------------------------- | ------------------- | ---------- |
| Moteur : 13 anciens tests, maison et provenance explicitées                        | 13 réussis          | 13 réussis |
| Moteur : 13 nouveaux cas (autre maison, identifiants manquants, story, brouillons) | 1 réussi, 12 échecs | 13 réussis |
| Contrebalancement de la galerie                                                    | —                   | 6 sur 6    |

« Avant » : moteur e1.0 inchangé. Il ne relisait pas les brouillons : pour ces cas, le banc « avant » affiche le brouillon tel quel ([sortie](experiments/decision/e8-avant.txt), [après](experiments/decision/e8-apres.txt)).

### Observations en navigateur (Chromium, serveur local, **images de synthèse**)

Parcours à 375 et 390 px : aucun débordement, aucun texte sous 14 px, aucun bouton sous 44 px, aucune erreur, aucune requête externe ni écriture réseau. Vus : photo correcte, sombre, sans correction utile, floue, trop petite, illisible, appareil refermé (événement simulé) ou indisponible, service en cours, droits par format, retour sur brouillon, retrait, banc. Galerie : ordre stable à la reprise, correspondance cachée puis figée ; images de Commons remplacées.

### Essais physiques

**Aucun.** Ni téléphone, ni restaurateur, ni participant. La nouvelle galerie n'a pas été ouverte avec ses vraies photos ; leurs adresses chargeaient sur le Mac.

### Limites propres au parcours

- Il ignore où est l'assiette : une photo du gérant n'est jamais recadrée, elle est montrée entière, parfois avec des bandes.
- Copie de 1600 px gardée dans le navigateur, pas le fichier d'origine ; sur iPhone, un cliché pris ainsi n'entre pas dans la photothèque.
- Deux photos au plus sont conservées.
- La maison d'essai, ses textes et ses droits sont fictifs ; le bouton de droit n'est pas une preuve.
- L'annulation de l'appareil photo n'est pas signalée par tous les navigateurs ; l'import reste toujours visible.
- Seuils de correction et de flou non étalonnés.

## Vérifié le 22 décembre 2026 (lot E)

| Quoi                                     | Comment                                                                                                   |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Moteur de décision                       | 13 tests sur 13 passent (26 depuis E.8)                                                                   |
| Mesure, correction                       | exécutées sur 7 photos réelles dans le navigateur d'un MacBook Air : mesure 13–51 ms, correction 10–16 ms |
| Flou                                     | flous simulés de 0 à 8 px sur ces 7 images ; seuils 25 et 120                                             |
| Galerie, photographe de poche, maquettes | ouverts dans Chromium ; pas de débordement à 390 px ; la photo ne peut être gardée sans la case de droits |
| Fiche de prise de vue exemple            | conforme à son schéma                                                                                     |
| Modèle de coût                           | script exécuté ; sorties recopiées dans [17](17-COST-MODEL.md)                                            |
| Code de l'application                    | lu : modèle d'image, route, visuels Studio                                                                |
| Tarifs, conditions, droit européen       | pages officielles citées                                                                                  |
| Images de référence                      | affichées et regardées ([01](01-PHOTOGRAPHIC-RESEARCH.md))                                                |

## Pas vérifié

- **Aucune image n'a été générée.** Aucune qualité de fournisseur, latence, fidélité de référence ou cohérence n'est mesurée.
- **Aucun téléphone**, aucun restaurateur, aucun client. Aucune préférence réelle, aucun effet sur les réservations.
- La galerie n'a pas reçu de jugement humain.
- Les photos d'essai viennent d'**autres** restaurants : les profils de maisons sont des mises en scène.
- Quatre maisons sur cinq sont fictives.
- Légifrance (code de la consommation) non lu ; accord de sous-traitance Higgsfield non obtenu ; lieu des traitements inconnu.
- Latence, disponibilité et taille maximale d'envoi de l'API Higgsfield inconnues.
- Recherche : pas de campagnes d'agence documentées, pas d'entretiens, pas d'ouvrages de stylisme.
- Capacités Android non approfondies.
- Outils photo IA du marché : tarifs lus, ni fonctions ni bonnes pratiques étudiées en détail.

## Jugements à tenir pour des opinions

Tout ce qui dit « marche », « appétissant », « abîme » vient d'un seul modèle regardant les images. La doctrine de [02](02-CULINARY-PHOTOGRAPHY-PRINCIPLES.md) est un ensemble d'hypothèses raisonnables, pas des lois mesurées.

## Ce qui changerait la recommandation

- Des restaurateurs incapables d'obtenir une photo utilisable : il faudrait investir dans la prise de vue (aide en direct, visite d'un photographe), pas dans la génération.
- Une édition générative qui garde les pixels du plat, préférée nettement à l'aveugle et peu coûteuse en relecture : ouvrir l'étape 5.
- Un avis juridique plus strict sur la correction : l'annoncer au client.
- Un fournisseur qui garantit par écrit données, marquage et masque : reconsidérer la comparaison.
