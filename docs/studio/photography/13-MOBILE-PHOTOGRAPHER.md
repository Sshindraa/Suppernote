# 13 — Le photographe de poche

Prototype à essayer : le parcours complet ci-dessous. [`prototypes/photographe-de-poche.html`](prototypes/photographe-de-poche.html) reste comme première version.

## Parcours (moins d'une minute, hypothèse)

1. Une demande qui dit pourquoi : « Une photo de l'assiette, près de la fenêtre. » Trois choix : prendre, choisir plusieurs photos, « Sans photo ».
2. Appareil photo du téléphone.
3. Si plusieurs (six au plus) : la plus nette est retenue.
4. Avant et après : appui long pour voir l'original.
5. **Un seul** conseil, s'il y en a un.
6. Une case de droits, puis « Garder cette photo », « Utiliser la version originale » ou « Reprendre ».

Aucun réglage, aucun terme technique. Le classement (plat, date, droits) est automatique parce que la demande partait déjà d'un plat.

## Parcours complet (lot E.8)

[`prototypes/parcours/`](prototypes/parcours/) relie invitation, prise de vue ou import, contrôle, choix de la version, droits et relecture par format. Le banc de test (`banc.html`) est une page à part, que l'écran du gérant ne propose jamais.

### Essayer sur votre téléphone

1. Ordinateur et téléphone sur **le même Wi-Fi**.
2. Dans le Terminal du Mac :
   ```
   cd /Users/hamza/Projects/Suppernote
   node docs/studio/photography/prototypes/parcours/serveur.mjs
   ```
   Autoriser les connexions entrantes si macOS le demande.
3. Sur le téléphone, ouvrir l'adresse « banc de test » affichée. « Nouvel essai », puis « Ouvrir l'invitation ».
4. Arrêt : Ctrl+C.

| Essai                                     | Attendu                                                      |
| ----------------------------------------- | ------------------------------------------------------------ |
| prendre l'assiette                        | « Lumière ajustée » ou « Votre photo est bien telle quelle » |
| photo volontairement floue                | reprise conseillée, un seul conseil                          |
| ouvrir l'appareil puis annuler            | message et import proposé (selon le navigateur)              |
| cocher « appareil indisponible » au banc  | import seul                                                  |
| « Story » après avoir gardé pour l'e-mail | typographie, puis photo après déclaration du droit           |
| recharger la page                         | le brouillon revient, droits relus                           |
| « Retirer cette photo »                   | disparaît des trois formats                                  |

Conditions : le serveur ne fait que distribuer les pages (liste fermée, aucun envoi accepté) ; la photo reste dans le navigateur du téléphone (IndexedDB), réencodée à la taille que demandent les formats (au plus 3600 px, sans métadonnées) ; connexion HTTP non chiffrée, à n'utiliser que sur un réseau de confiance ; certains Wi-Fi d'entreprise ou d'invités empêchent les appareils de se voir ; éviter la navigation privée.

Adresses affichées au lancement : A (invitation puis photo), B (photo d'abord), A et B côte à côte, banc de test. Pour B, choisir la situation simulée sur la page côte à côte, ou ajouter `?cas=complet` (ou `doute`, `inconnu`, `apres`, `deja`, `absent`) à l'adresse ; `&neuf` repart de zéro. Comparaison des deux entrées : [15](15-UX-AND-INTERACTIONS.md).

## Faisabilité

| Capacité                                | Web mobile                                                                            | iOS natif                                                                                                    | Android natif       | Lieu                |
| --------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------- | ------------------- |
| Ouvrir l'appareil, choisir des photos   | oui (`<input capture>`)                                                               | oui                                                                                                          | oui                 | appareil            |
| Aide au cadrage **en direct**           | possible (`getUserMedia`), à tester sur Safari                                        | oui                                                                                                          | oui (CameraX)       | appareil            |
| Photo pleine résolution depuis le flux  | [ImageCapture depuis iOS 18.4](https://caniuse.com/mdn-api_imagecapture_imagecapture) | oui                                                                                                          | oui                 | appareil            |
| Torche, mise au point, exposition       | support inégal, à vérifier sur appareils                                              | oui                                                                                                          | oui                 | appareil            |
| Sombre, reflet, flou                    | **fait** dans le prototype                                                            | oui                                                                                                          | oui                 | appareil            |
| Objectif sale                           | non                                                                                   | [DetectLensSmudgeRequest, iOS 26](https://developer.apple.com/documentation/updates/vision.md)               | à vérifier          | appareil            |
| Note esthétique                         | non                                                                                   | [CalculateImageAestheticsScoresRequest, iOS 18](https://developer.apple.com/documentation/updates/vision.md) | à vérifier (ML Kit) | appareil            |
| Angle                                   | inclinaison par capteurs (autorisation sur iOS), non fait                             | oui                                                                                                          | oui                 | appareil            |
| Désordre, plat reconnu, assiette coupée | modèle nécessaire                                                                     | idem                                                                                                         | idem                | appareil ou distant |
| Correction, recadrage                   | **fait**                                                                              | oui                                                                                                          | oui                 | appareil            |

L'application iOS du dépôt est presque vide. **Recommandation : web mobile d'abord**, avec l'appareil photo natif et un conseil après la prise. L'aide en direct est un second temps, à ne construire que si les photos obtenues en ont besoin.

## Limites connues

- Temps mesurés sur un MacBook Air, pas sur un téléphone ; l'iPhone d'entrée de gamme et les photos de 12 à 48 Mpx restent à tester (mémoire du canevas).
- Le format HEIC doit être vérifié dans chaque navigateur.
- « La plus nette » n'est pas « la meilleure ».
- La netteté mesure le plus net de l'image : un fond net et un plat flou passeraient.

## Essai à faire avec de vrais restaurateurs

Cinq personnes, leur téléphone, leur salle, un plat du jour : temps réel, abandons, part de photos utilisables sans reprise, compréhension de la case de droits. Rien de cela n'a été fait.
