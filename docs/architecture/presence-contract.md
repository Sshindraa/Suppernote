# Contrat de présence (Marketing, Companion)

Lecture : `loadCustomerPresence(restaurantId, customerIds, now)` dans
`apps/api/src/modules/customers/presence.ts`. Une réservation figure dans une seule liste, triée
par heure effective (`startsAt`, sinon `reservedAt`).

| Liste             | Contenu                                            | Ce qu'on peut en dire              |
| ----------------- | -------------------------------------------------- | ---------------------------------- |
| `certainVisits`   | installée, partie, « Venu », « déjà en sans résa » | « est venu »                       |
| `estimatedVisits` | passée, jamais renseignée                          | « a réservé », jamais « est venu » |
| `noShows`         | absence saisie                                     | « absent »                         |

Absents des listes : annulations, « Je ne sais pas », réservations à venir, demandes jamais
confirmées, réservations de test.

- « Habitué » : `isProvenRegular` (3 visites prouvées sur 90 jours), fiche et Companion. Sinon,
  3 réservations donnent « Réserve régulièrement ».
- « Sans résa » : l'installation ne porte aucun client ; la réservation « déjà en sans résa » compte
  seule. Si un jour une installation est rattachée à un client, dédoublonner ici.
- `loadCustomerVisitStats` : `visitDates` sert à la récence (estimation, « Je ne sais pas » compris),
  `countedDates` aux comptes, `provenDates` (une par heure) à toute affirmation.
- `describeCustomer` : ce qu'on affirme (visites prouvées, jour et service habituels), ce qu'on
  ignore. Renvoyé par `GET crm/customers/:id` dans `knowledge`.

## Modules à raccorder

À changer par le propriétaire du module. Tout ce qui peut retirer un avantage ou changer les
destinataires d'un envoi demande d'abord un arbitrage.

| Module                                                   | Lit aujourd'hui                            | Contrat                                                             |
| -------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------- |
| Segments « Habitués », « Première visite », « Dormants » | visites estimées                           | arbitrage : change les destinataires                                |
| Avantages de fidélité                                    | `countedDates`                             | arbitrage : retire des avantages                                    |
| Réactivation, VIP à réactiver                            | `visitDates`                               | garder ; ne dire « venu » qu'avec `provenDates`                     |
| Arbitre marketing (`readers.ts`)                         | `SEATED`/`HONORED` datées, ignore « Venu » | ajouter les attestations, à la date de la réponse, via `presenceOf` |
| Destinataires (PR 939)                                   | segments ci-dessus                         | ne pas déduire une visite ou une absence d'un silence               |
| Assistant téléphonique                                   | dit « réservation » sans preuve            | aligné                                                              |
| Politique d'absence                                      | `noShows365d`, absences saisies            | aligné                                                              |
| Pilotage, rapport du soir                                | comptent des réservations, pas des visites | rien à changer ; ne pas les renommer « visites »                    |
