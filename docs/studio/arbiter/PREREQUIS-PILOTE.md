# Prérequis d'un pilote réel (rien n'est fait ni activé)

| Prérequis                                             | État au 22/12                                                                                                                                             |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Liste explicite des établissements, fermée par défaut | Fait en local, non commité : liste vide ou non reconnue = aucune lecture                                                                                  |
| Durée de conservation validée                         | Manque : 24 mois n'est qu'une cible écrite ; le protocole propose 30 jours après la dernière occasion                                                     |
| Purge écrite et testée                                | Manque : aucune purge n'existe                                                                                                                            |
| Accord écrit des trois établissements                 | À obtenir                                                                                                                                                 |
| Migration `20261221163000_service_book_snapshots`     | Appliquée nulle part                                                                                                                                      |
| Canal de réservation établi                           | À vérifier chez les volontaires : `PHONE` est la valeur par défaut (voir `SOURCES.md`)                                                                    |
| Tables closes par l'équipe (`SEATED`, `HONORED`)      | À vérifier chez les volontaires : sans présences, aucune alerte spontanée                                                                                 |
| Lecture des campagnes bornée par date                 | À faire avant des volumes réels                                                                                                                           |
| Envoi programmé après une interruption                | Invitation visant un service : arrêtée après son heure (corrigé localement le 2026-12-23, non déployé). Sans service visé : envoyée en retard comme avant |

Ordre proposé : la liste fermée, puis la purge livrée et simulée, et seulement ensuite la collecte. Depuis le 28/12, la conservation est validée à 126 jours après la date du service et la purge est écrite, coupée par défaut : les deux lignes « conservation » et « purge » du tableau sont dépassées.
