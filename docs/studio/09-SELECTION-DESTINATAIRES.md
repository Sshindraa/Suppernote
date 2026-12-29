# Sélection des destinataires

Premier moteur, local, non livré (28 décembre 2026). Il choisit à qui écrire pour une campagne demandée par le gérant. Il lit, explique et prépare un brouillon ; il n'envoie rien.

## Entrées et sorties

`POST /marketing/recipients/preview` : objectif (`service`, `return`, `occasion`, ou `group` pour un groupe choisi à la main), canal, service ou date visés (`target`), date envisagée (`sendAt`, sert seulement à juger). L'établissement vient de la session.

Réponse : conseil d'envoi (`send`, `blocking`, motif en français), fuseau du restaurant, nombre retenu, groupes avec les identifiants de leurs clients, exclusions comptées par motif, limites des données, places, témoin.

`POST /marketing/recipients/people` : une page de 100 clients au plus (groupe ou recherche par nom), avec un fait par client.

`POST /marketing/recipients/draft` : la demande, `recipients` (les clients vus et gardés) et le message. La sélection est recalculée : elle peut en retirer (réservé ou invité entre-temps, et le compte est rendu), jamais en ajouter.

Équipe de service et lecture seule : refusées (POST, politique de rôles par défaut). Formule : `marketing.campaigns`.

## Trois dates à ne pas confondre

- **Date du service ou de l'occasion** (`target`) : qui a déjà réservé, qui a ses habitudes à ce moment.
- **Date indicative** : facultative, notée sur le brouillon et utilisée pour juger la sélection (`sendAt`, `scheduledAt`). Elle ne programme rien ; sans elle, la sélection se juge au prochain créneau entre 8 h et 20 h.
- **Programmation effective** : action à part, sur le brouillon enregistré. Cette sélection ne l'appelle jamais.

## Au départ

Le worker rappelle le contrat (`moment: 'SEND'`) pour chaque lot de 25, quel que soit le parcours : campagne manuelle, automatique, relance, remplissage, « Annoncer un plat », reprise en brouillon.

- **Règle par objectif** (`avoidRuleFor`, la même à la préparation) : relance → déjà attendu un autre jour ; remplissage → attendu à 7 jours du service.
- **Pendant l'envoi** : si une réservation est prise depuis la relecture, le reste du lot est relu.
- **Deux campagnes en même temps** : chaque message est réservé sous un verrou du restaurant, après un dernier contrôle des 7 jours.
- **Doute** (lecture en échec, registre des désinscriptions illisible) : rien ne part, le message reste à envoyer ; après les essais de la file, la campagne est suspendue et reprenable.
- **Motif** : `error_code` de chaque message écarté, repris en clair dans le rapport et son CSV.
- Le consentement et les oppositions restent vérifiés par le worker. Les confirmations de réservation ne passent pas par lui.

## Exclusions impératives

Appliquées avant tout classement, aucune recommandation ne les contourne.

| Motif                                                                                   | Source                    |
| --------------------------------------------------------------------------------------- | ------------------------- |
| Sans accord, désinscrit, opposition, adresse rejetée ou plainte, coordonnée manquante   | `buildAudience`, inchangé |
| Une seule fiche par adresse e-mail ; ses réservations et invitations comptent pour elle | moteur                    |
| Déjà réservé ce jour-là, même sur une autre fiche ou sans fiche (e-mail, téléphone)     | réservations actives      |
| Invitation envoyée, programmée, en cours ou peut-être reçue à moins de 7 jours          | `contactPressure`         |
| Attendu à 7 jours du service (remplissage)                                              | réservations actives      |
| Absences répétées avec réservation en ligne bloquée                                     | réglage du restaurant     |

Les confirmations de réservation ne comptent pas comme des invitations. Toutes les lectures sont limitées à l'établissement.

## Ne pas envoyer

Bloquant (aucun brouillon) : service passé, fermé ou complet, réservations closes au départ, dernières tables en cours de réservation, pas de plan de salle, page hors ligne, registre des désinscriptions illisible.

Déconseillé (le gérant reste libre) : service qui se remplit seul, personne de joignable, tout le monde invité récemment, historique trop court, personne en retard.

## Groupes

Chaque client a un fait observé. « Intérêt déjà montré » demande un fait (visites sur ce créneau, événement réservé, réservation après invitation, rythme rompu). Sans visite, la mention est « Aucune information » : ce n'est pas un désintérêt.

- **Remplir un service** : habitués du créneau, habitués du repas (2 visites en 6 mois), nouveaux contacts. Les autres ne sont ajoutés d'office que si l'historique est mince.
- **Annoncer une occasion** : inscrits à un événement, venus après une invitation, clients actuels, nouveaux contacts.
- **Faire revenir** : ceux dont l'absence dépasse deux fois leur propre rythme (au moins 45 jours), ou venus une à deux fois il y a plus de 6 mois. Un client trimestriel absent 4 semaines n'est pas relancé.

Repères posés à la main (`SELECTION_THRESHOLDS`), à revoir avec le pilote : 20 clients connus avant de trier sur les habitudes, 10 invitations par place libre au plus, nouveau contact pendant 90 jours, visites de plus de 3 ans ignorées.

## Situations de départ

| Situation                             | Comportement                                                                                             |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Nouveau restaurant, contacts importés | Tous les contacts autorisés sont proposés, avec la phrase « Suppernote ne connaît encore aucune visite » |
| Quelques mois de réservations         | Habitués mis en avant, les autres encore proposés sous 20 clients connus                                 |
| Historique riche                      | Tri sur créneau, repas, rythme ; le reste reste ajoutable                                                |

Aucun questionnaire. Les préférences en texte libre et les régimes alimentaires ne sont pas utilisés.

## Composeur

Étape Clients de « Nouvelle campagne » : nombre, groupe principal, clients laissés de côté, « Voir la sélection » (rechercher, cocher un groupe, retirer un client), « Choisir un groupe moi-même ». Un groupe choisi à la main et le message libre passent par la même sélection, donc par les mêmes exclusions. « Annoncer un plat » n'est pas modifié.

Les retraits du gérant restent d'un recalcul à l'autre (date, heure, nouvel essai, changement de groupe) et les retirés sont listés à part. Un recalcul qui change la sélection le dit, ainsi qu'un choix de groupe qui ne s'applique plus. Les choix vivent dans la page : la quitter avant d'enregistrer les perd.

Changements visibles : « Présenter la nouvelle carte » devient « Annoncer une occasion » (date facultative), et les destinataires d'un brouillon enregistré ne se changent plus : on prépare une nouvelle campagne.

## Vérifications

- Règles : 8 tests. Routes : 4 tests. Composeur : 31 tests. PostgreSQL jetable : 15 tests à la sélection, 4 au départ (`AGENTIC_INT_TESTS=1`, lancés par le travail d'intégration de la CI). File réelle, Redis et fournisseur simulé : `docs/studio/recette-pilote/rejouer.sh` (32 cas, dont deux campagnes simultanées).
- Écrans : ordinateur et téléphone, données fictives, sans débordement ni erreur de console. Brouillons créés depuis l'écran, 0 message créé.
- Temps d'un aperçu : environ 0,1 s pour 1 000 contacts, 1,3 s au plus pour 10 000 contacts et 80 000 réservations. Chaque page de clients refait ce calcul.

## Limites

- **Fraîcheur pendant l'envoi** : une nouvelle réservation est vue avant le message suivant ; une réservation _déplacée_ ou une fiche fusionnée, au lot suivant (25 envois au plus).
- « Annoncer un plat » n'applique pas encore l'écart de 7 jours à son aperçu ; l'appel au départ le couvrira.
- Changer le canal ou le groupe d'un brouillon ancien par l'API recalcule son audience sans cet écart.
- Les exclusions sont comptées par motif, pas nominatives.
- La fenêtre du service visé reste enregistrée découpée à l'heure de Paris, convention que l'envoi reconvertit dans le fuseau du restaurant.
- Aucun rapprochement entre thèmes d'événements.
