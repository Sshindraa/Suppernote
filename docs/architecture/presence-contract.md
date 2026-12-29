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

## Ce qu'on sait d'un client

`loadCustomerKnowledge(restaurantId, customerIds, timeZone, now)` dans
`apps/api/src/modules/customers/customer-knowledge.ts`, à utiliser par le CRM, le Companion, le
Pilotage et Studio. `GET crm/customers/:id` le renvoie dans `knowledge` : les faits sur la fiche standard, les conclusions
en CRM Pro.

Faits : visites prouvées (un minimum, un passage sans réservation n'a pas de client), présences
inconnues, absences, première et dernière réservation, première et dernière visite prouvée,
prochaine réservation.

Une conclusion vaut `{ value }`, ou `{ value: null, why }` quand elle est indéterminée. « Fausses »
et « données » : mesure sur une clientèle fictive dont la vérité est connue, pour un établissement
qui note 90 % puis 40 % des présences.

| Champ               | Conclu seulement si                                                          | Fausses à 90 % | À 40 %                    |
| ------------------- | ---------------------------------------------------------------------------- | -------------- | ------------------------- |
| `usualWeekday`      | 3 visites ce jour, 60 % des visites prouvées et des réservations             | 3 %            | 1 %                       |
| `usualService`      | 6 visites, 85 % midi ou soir, des visites et des réservations                | 2 %            | 0 %                       |
| `daysBetweenVisits` | 3 écarts sans réservation inconnue entre les deux visites, 80 % des écarts   | 4 %            | 25 % mais rarement conclu |
| `season`            | 10 visites, 60 % la même saison sur deux années, 18 mois d'historique        | 0 %            | jamais conclu             |
| `lastSixMonths`     | un an d'historique sans réservation inconnue ; deux décomptes, aucun verdict | exacts         | exacts                    |
| `usualPartySize`    | 3 réservations ; couverts réservés (médiane), jamais un nombre de clients    | fait           | fait                      |

- Pas de « plus » ou « moins souvent » : annoncé à partir des décomptes, c'était faux dans 30 à
  45 % des cas.
- Un écart est celui des périodes notées : après un changement récent de rythme ou du suivi des
  présences, il peut dater.
- Une habitude est observée, ce n'est pas une préférence déclarée. Un établissement qui ne sert que
  le soir aura « dîner » pour tout le monde.
- Avant toute conclusion sur l'ensemble de la clientèle : `loadRecordingRate`, la part des
  réservations dont le dénouement est noté.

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
