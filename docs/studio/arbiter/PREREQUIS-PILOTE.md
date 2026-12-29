# Prérequis d'un pilote réel (rien n'est fait ni activé)

| Prérequis                                             | État au 28/12                                                                                                           |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Liste explicite des établissements, fermée par défaut | Fait, dans `main` : liste vide ou non reconnue = aucune lecture (`docs/studio/recette-pilote`)                          |
| Durée de conservation validée                         | Manque : 24 mois n'est qu'une cible écrite ; le protocole propose 30 jours après la dernière occasion                   |
| Purge écrite et testée                                | Manque : aucune purge n'existe                                                                                          |
| Accord écrit des trois établissements                 | À obtenir                                                                                                               |
| Migration `20261221163000_service_book_snapshots`     | Dans `main` ; appliquée par chaque déploiement, à vérifier sur la base visée                                            |
| Canal de réservation établi                           | À vérifier chez les volontaires : `PHONE` est la valeur par défaut (voir `SOURCES.md`)                                  |
| Tables closes par l'équipe (`SEATED`, `HONORED`)      | À vérifier chez les volontaires : sans présences, aucune alerte spontanée                                               |
| Lecture des campagnes bornée par date                 | À faire avant des volumes réels                                                                                         |
| Envoi programmé après une interruption                | Invitation visant un service : arrêtée après son heure (dans `main`). Sans service visé : envoyée en retard comme avant |

Ordre proposé : la liste fermée, puis la purge et son test, puis la conservation validée, et seulement ensuite la collecte.
