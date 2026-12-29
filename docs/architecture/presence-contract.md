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

- « Habitué » : 3 `certainVisits` sur 90 jours. Sinon, 3 réservations donnent « Réserve régulièrement ».
- « Sans résa » : l'installation ne porte aucun client ; la réservation « déjà en sans résa » compte
  seule. Si un jour une installation est rattachée à un client, dédoublonner ici.
- `loadCustomerVisitStats` : `visitDates` sert à la récence (estimation, « Je ne sais pas » compris),
  `countedDates` aux comptes, `provenDates` à toute affirmation.

Pas encore alignés : segment marketing « Habitués » (3 visites estimées sur un an), VIP à
réactiver (`visitDates`), Companion « Ce soir » (`HONORED` seuls, ignore « Venu »).
