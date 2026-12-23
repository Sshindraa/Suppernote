# 07 · Prouver la valeur de la première version

## Cas à jouer sur fixtures locales

Repartir de l’exemple du document 04. Modifier un élément à la fois, puis composer les collisions critiques. Figer l’horloge du restaurant. Pour chaque cas, consigner le choix du système, le motif visible, la prochaine action et le nombre d’appels externes, toujours zéro au premier lot.

| Cas | Variation                                                            | Résultat attendu                                                                  |
| --- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| A   | 24 confirmés, 2 en attente, 8 références de 30 à 46, offre confirmée | PREPARER. Médiane 38, aucune promesse de 14 couverts.                             |
| B   | Source de mémoire absente, suggestion proactive                      | SILENCE. Aucun faux zéro. La création libre reste accessible.                     |
| C   | Même absence, annonce demandée par la maison                         | PREPARER si les faits et contrôles sont valables. Aucun comparatif.               |
| D   | 3 puis 4 puis 7 références                                           | Silence proactif. Constat consultable uniquement à partir de 4.                   |
| E   | 24 confirmés et 6 en attente                                         | ATTENDRE. Les 6 ne sont pas ajoutés aux confirmés.                                |
| F   | 30 confirmés, minimum historique de 30                               | Pas d’examen automatique pour retard.                                             |
| G   | Créneau indisponible malgré le retard                                | EXAMINER. Vérifier les disponibilités avant de solliciter.                        |
| H   | Offre non confirmée                                                  | QUESTION. Une seule question au chef. Aucun plat inventé.                         |
| I   | Lien défaillant et offre non confirmée                               | Priorité au parcours de réservation. Pas de dépense.                              |
| J   | Service complet pendant la relecture                                 | RETIRER. Texte récupérable, nouvelle date à sélectionner explicitement.           |
| K   | Audience éligible vide ou fréquence dépassée                         | Aucune invitation à envoyer. Motif compréhensible.                                |
| L   | Campagne équivalente déjà enregistrée                                | REPRENDRE si brouillon accessible. Silence si déjà envoyée.                       |
| M   | Visuel interdit ou droits expirés                                    | Repli typographique, aucun transfert. Les dérivés concernés sont invalidés.       |
| N   | Changement d’image après correction manuelle                         | Garder le texte exact. Recomposer et réviser le support.                          |
| O   | Message long, ligne de 200 caractères, nom long                      | Pas de texte coupé. Avertissement si le format devient illisible.                 |
| P   | Rôle sans écriture ou autre établissement                            | Aucune mutation. Aucun contenu inter-établissements.                              |
| Q   | Création en attente puis arrivée d’une image d’une ancienne version  | Le travail actuel reste intact.                                                   |
| R   | Double clic et perte de la réponse fournisseur simulée               | Une seule intention, aucune relance de soumission automatique.                    |
| S   | Refus « Pas pour ce jeudi »                                          | Absence de rappel à J−1 pour cette occurrence. Aucun effet sur les autres jeudis. |
| T   | H−2 et faible remplissage                                            | Aucune interruption spontanée pour une campagne de masse.                         |
| U   | SMS sélectionné                                                      | Conserver le parcours texte et les contraintes du canal. Aucun visuel annoncé.    |
| V   | Défaillance de sauvegarde                                            | Garder le travail, afficher la cause utile et permettre une nouvelle tentative.   |

## Recette de marque obligatoire

| Cas | Simulation                                                                                                | Résultat attendu                                                                                                                                                     |
| --- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W   | Remplacer le fournisseur simulé A par B, à état métier identique                                          | Mêmes textes, actions, parcours et notifications. Aucun réglage supplémentaire pour le restaurateur.                                                                 |
| X   | Injecter un nom de fournisseur, une URL, un identifiant simulé et une erreur brute dans le double de test | Aucun de ces éléments dans la réponse destinée au dashboard, le DOM, les descriptions accessibles, le toast ou l’e-mail d’aide. Le support peut corréler l’incident. |
| Y   | Retard, échec puis reprise                                                                                | Le restaurateur reste dans Suppernote, retrouve son travail et comprend l’action possible. Aucune double commande.                                                   |
| Z   | Export et aperçu d’invitation                                                                             | Identité du restaurant, mentions et provenance applicables conservées, aucune marque technique ajoutée. Un format incompatible est indisponible.                     |
| AA  | Supplément éventuel ou autorisation de traitement absente                                                 | Accord préalable explicite. Aucun coût fournisseur affiché. Aucune opération payante ou transmission de photo avant les contrôles requis.                            |

## Séance avec le restaurateur

Proposer à cinq maisons aux pratiques différentes un exercice sans démonstration préalable. Faire préparer une actualité réelle à partir de ressources autorisées, puis simuler une rupture de produit et un service devenu complet. Sur téléphone, demander de modifier une date, de garder le texte et de retrouver le brouillon. Faire décrire le dernier geste avec leurs propres mots.

Questions ouvertes après la séance. « Qu’est-ce qui a motivé la proposition ? » « Qu’est-ce qui a déjà été envoyé ? » « Qu’est-ce que votre équipe ne publierait jamais ? » « À quel moment auriez-vous préféré que Suppernote se taise ? »

## Critères proposés pour poursuivre

- Aucun envoi, achat, transfert, fait inventé, confusion d’établissement ou photo synthétique présentée comme réelle. Une seule violation exige une correction avant extension du pilote.
- Les cinq participants distinguent le brouillon de l’envoi. Mesurer séparément la compréhension de la raison du conseil, le temps de préparation et le nombre de corrections.
- Étude esthétique ultérieure sur huit briefs par maison. Compter les propositions retenues telles quelles, avec correction légère, avec reprise complète, refusées. Une correction légère modifie un texte ou un recadrage sans régénérer. Objectif exploratoire de 32 sur 40 retenues avec au plus une correction légère. Lire aussi le détail par maison. Aucune performance constatée à ce stade.
- Comparer à l’éditeur actuel sur un exercice équivalent. Si la tâche devient plus longue ou que la personne cherche le bouton d’envoi, revoir le parcours.
- Un résultat commercial reste une question distincte. Suivre dates, canaux et annulations selon les définitions du dépôt. Rapporter les réservations attribuées et le CA estimé avec leur période, sans promettre une augmentation causale.
