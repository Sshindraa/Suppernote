# Mesures de charge

Écrit par `charge.test.ts` : une machine de développement, base et file locales,
fournisseur simulé. Restaurant avec 5 000 réservations, dont 3 000 à venir.

| Mesure                                                      | Valeur                                        |
| ----------------------------------------------------------- | --------------------------------------------- |
| 100 destinataires : durée                                   | 1.1 s                                         |
| 100 destinataires : requêtes                                | 4188 (41.9 par destinataire)                  |
| 100 destinataires : mémoire du worker                       | 193 Mo au repos, 249 Mo au plus               |
| 100 destinataires : rapport                                 | 20 ms                                         |
| 1000 destinataires : durée                                  | 9.7 s                                         |
| 1000 destinataires : requêtes                               | 41609 (41.6 par destinataire)                 |
| 1000 destinataires : mémoire du worker                      | 181 Mo au repos, 398 Mo au plus               |
| 1000 destinataires : rapport                                | 27 ms                                         |
| 10000 destinataires : durée                                 | 99.8 s                                        |
| 10000 destinataires : requêtes                              | 415857 (41.6 par destinataire)                |
| 10000 destinataires : mémoire du worker                     | 180 Mo au repos, 541 Mo au plus               |
| 10000 destinataires : rapport                               | 91 ms                                         |
| 100 destinataires, espacement de 150 ms                     | 15.2 s, soit 152 ms par e-mail                |
| Deux campagnes concurrentes (1 000 + 1 000 mêmes personnes) | 1 000 e-mails, aucun doublon, 7.6 s, 421 Mo   |
| Réservation en ligne au repos                               | médiane 29 ms, 95e centile 43 ms (60)         |
| Réservation en ligne pendant un envoi de 3 000              | médiane 32 ms, 95e centile 37 ms (300)        |
| Interruption : reprise par la file                          | 63 s                                          |
| Interruption : issue                                        | 599 acceptés, 1 « à vérifier », aucun doublon |
