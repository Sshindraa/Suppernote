# Avant une intégration

Rien de ceci n'est commencé. L'ordre suit les risques.

| Besoin                              | Aujourd'hui                                       | Il faut                                                                              |
| ----------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Plat, prix, date                    | Aucune entité « plat »                            | Un modèle daté, saisi en quelques secondes. Sans lui, le reste ne tient pas          |
| Droits photo                        | `RestaurantImage` sans droits, provenance ni plat | Champs et retrait par support (migration)                                            |
| Mémoire de maison                   | Absente                                           | Faits datés avec provenance et validité, par établissement                           |
| Visuels dans les e-mails            | Campagnes en texte seul                           | Rendu HTML testé sur les messageries, hébergement des images                         |
| Retrait sur fait périmé             | Seul « service complet » arrête une campagne      | Revérifier prix, plat, photo et lien au moment de l'envoi, et garder la retenue      |
| Invitation conditionnelle           | Aucun but enregistré sur une campagne             | But et motif stockés ; une échéance du carnet à l'heure d'envoi, avec ses références |
| Modifier une campagne programmée    | Impossible                                        | Annuler puis recréer, ou version modifiable                                          |
| Fréquence entre campagnes           | Aucun contrôle croisé                             | La règle de 168 h côté serveur                                                       |
| Contrôle du lien                    | Lecture à fournir à l'arbitre                     | Test réel de réservation, avec son âge                                               |
| Reconnaissance du plat              | Simulée                                           | Choix d'un fournisseur, ou rester sur une question (« Quel plat ? »)                 |
| Relevés comparables                 | Fictifs                                           | Plusieurs semaines réelles ; sinon Studio doit se taire                              |
| Identités                           | Deux, faites à la main                            | Décider comment une troisième maison obtient la sienne                               |
| Publication et story                | Aucune                                            | Export de l'image ; la publication reste manuelle                                    |
| Consentement et annonces de service | Règles d'invitation                               | Avis sur l'e-mail de fermeture                                                       |

La reconnaissance n'est pas nécessaire pour un premier essai réel : le plat du jour connu et une question suffisent.
