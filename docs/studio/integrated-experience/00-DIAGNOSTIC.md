# Diagnostic : ce qui existait, ce qui est repris

« Dépôt » veut dire : code présent dans le dépôt, pas forcément commité ni branché.

| Capacité                                              | État réel aujourd'hui                                    | Dans ce prototype                                               |
| ----------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------- |
| Arbitre marketing (lot B)                             | Dépôt, lecture seule, testé, non commité                 | **Repris tel quel** (`moteurs/arbitre.bundle.mjs`)              |
| Rythme de remplissage                                 | Dépôt (`service-book-memory`)                            | Repris via l'arbitre, aussi à l'heure d'envoi ; relevés fictifs |
| Relevé à l'heure d'envoi                              | N'existe pas (le produit mesure J−2, J−1 16 h, H−2)      | **Simulé**, réglable au banc                                    |
| Fréquence : 1 invitation sur 168 h                    | Dépôt (arbitre, réglage du pilote)                       | Reprise ; la liste de contacts est fictive                      |
| Brouillon périmé, texte manuel (lot C.2)              | Dépôt, démo Studio                                       | **Repris tel quel** (`moteurs/brouillons.bundle.mjs`)           |
| Campagnes : créer, programmer, envoyer                | Dépôt, exploitable, envois coupés par défaut, texte seul | Non branché : envoi simulé                                      |
| Consentement, désinscription                          | Dépôt                                                    | Non branché : « contacts autorisés » fictifs                    |
| Arrêt si le service est complet                       | Dépôt (worker de campagne)                               | Règle équivalente sur données simulées                          |
| Contrôle du lien de réservation                       | Lecture prévue par l'arbitre                             | Panne simulée                                                   |
| Moteur de décision photo, corrections, stockage local | Prototype (lot E.8)                                      | Repris : traitement réel des pixels sur l'appareil              |
| Reconnaissance du plat                                | N'existe pas                                             | **Simulée**                                                     |
| Mémoire de l'établissement                            | N'existe pas                                             | **Nouvelle**, locale (`noyau/memoire.mjs`)                      |
| Droits photo par support, retrait                     | N'existe pas dans le produit                             | Nouveaux, dans la mémoire locale                                |
| Entité « plat », versions                             | N'existe pas dans le schéma                              | Liste fixe ; la version est toujours 1                          |
| La Feuille du jour, Rue Neuve                         | Maquettes HTML à contenu fixe                            | **Réécrites en gabarits** alimentés par les faits               |
| Parcours A et B                                       | Deux prototypes séparés                                  | Réunis sur une même relecture                                   |
| Envoi, publication, réservation                       | —                                                        | Simulés, ou absents                                             |

## Pourquoi deux choses ont été réécrites

- **La mémoire** : aucun module ne la porte. Elle rejoue des événements datés, ce qui permet de revenir en arrière sans rien écraser.
- **Les créations** : les maquettes approuvées avaient des textes figés. Les gabarits en reprennent polices, couleurs, store, feston et bandeau de la semaine. Ils sont proches, pas identiques au pixel : à comparer à l'œil.

## Trois défauts de B, corrigés dans `photography/`

Reproduits avant correction (0 sur 4), puis corrigés (4 sur 4, et les 59 vérifications du parcours B repassent) :
note perdue après « Garder pour plus tard », plat deviné devenu « Confirmé par vous », avertissement de sollicitation récente perdu à la reprise.
Test : `photography/prototypes/tests/regressions-b.e2e.cjs`.
