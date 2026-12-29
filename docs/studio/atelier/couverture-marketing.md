# Ancienne et nouvelle page Marketing

État au 29/12 (PR en brouillon, rien d'activé). La nouvelle page remplace
`/dashboard/marketing` pour les seuls établissements de `MARKETING_STUDIO_RESTAURANT_IDS` ; les autres
gardent l'ancienne.

| Fonction                                                                   | Nouvelle page                                               |
| -------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Annoncer un plat                                                           | oui (« Nouvelle annonce »)                                  |
| Nouvelle campagne, Segments, Remplir un service                            | menu « Plus d'options »                                     |
| Envoyer tout de suite, programmer, déprogrammer, abandonner, reprendre     | oui                                                         |
| Messages automatiques et réglages                                          | menu « Plus d'options », même composant que l'ancienne page |
| Suggestion de remplissage                                                  | une ligne, seulement si elle s'appuie sur l'historique      |
| Résultats, comparaison avec les clients gardés à part                      | oui                                                         |
| Export CSV                                                                 | menu de l'annonce envoyée                                   |
| Liens `?campaign=`                                                         | oui, annonces anciennes comprises                           |
| Retour depuis le composeur, Annoncer un plat, Remplir un service, Segments | sur l'annonce d'origine                                     |
| Historique                                                                 | entier, vingt par vingt                                     |
| Lecture seule, abonnement insuffisant                                      | oui                                                         |
| Sélection des destinataires                                                | composeur et annonce, inchangés                             |

## Différences assumées

- « Garder ce prix » et « Garder les dates » ne sont mémorisés que le temps de la visite : voir
  `memoire-decisions.md`.
- Si la lecture des points à régler échoue, la page le dit et propose « Réessayer » ; les actions restent
  ouvertes, et le serveur revérifie les destinataires à l'envoi.
- Le partage d'un public et les exceptions mémorisées sont hors périmètre.

## Performances (40 annonces ouvertes de 500 destinataires, 500 terminées, base locale)

| Poste                                                 | Durée    |
| ----------------------------------------------------- | -------- |
| Liste des annonces (premier contenu utile)            | 1 à 2 ms |
| Lecture des annonces et destinataires                 | 66 ms    |
| Messages et réservations                              | 52 ms    |
| Règle d'envoi, annonce par annonce (quatre à la fois) | 940 ms   |
| Contrôles de contenu                                  | 13 ms    |
| Comparaison des publics                               | 53 ms    |
| Créations                                             | 1 ms     |

La vérification complète est passée de 3,2 s à 1,1 s. Gain : en lecture « à l'envoi », seuls les
destinataires qui ont un message parti, en départ ou en échec sont relus (`loadMarketingContacts`). La règle
d'envoi elle-même n'a pas changé (`essayer.sh mesures`, test d'envoi sur PostgreSQL).
