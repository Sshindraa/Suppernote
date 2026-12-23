# « Sans résa » : correctif minimal, hors refonte

Lu le 23/12 dans la copie de travail (`wip/connect-19-12`), sans rien modifier.

## Ce qui ne va pas

| Défaut                                                                                         | Où                                                                                           | Effet                                                                                     |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Une table réservée plus tard affiche « Installer » (la réservation future), jamais « Walk-in » | `FloorPlanCanvas.tsx`, fiche de table : `selectedServiceReservation ? … : <WalkInPlacement>` | On peut installer le mauvais groupe (Léa Caron, 22 h, à 19 h 45)                          |
| Durée estimée par la médiane des créneaux affichés, 90 min à défaut                            | `getMealMinutes`, `table-status.ts`                                                          | Le serveur prend le réglage du restaurant, 120 min à défaut : table proposée puis refusée |
| `minCapacity` ignoré                                                                           | `walkInFit` et `WalkInPlacement`                                                             | Refus 400 « Party size below table minimum », en anglais                                  |
| Retard de plus d’une heure ignoré                                                              | `getFreeUntil`                                                                               | Le serveur compte encore la réservation tant que son créneau court                        |
| Blocage global et holds inconnus                                                               | pas dans les données du dashboard                                                            | Refus 409 possible sur une table qui paraît libre                                         |

## Correctif minimal

1. Dans la fiche, pour une table non occupée : proposer « Installer N personnes à Txx » même s’il existe
   une réservation plus tard, et nommer l’autre bouton « Installer <nom> (<taille>) ».
2. Calculer l’éligibilité avec la durée du serveur, `minCapacity`, et `[maintenant, fin[` contre
   `startsAt`/`endsAt`, en `PENDING`, `CONFIRMED`, `SEATED`.
3. Traduire les codes de refus, garder l’effectif saisi.

## Ce que le dashboard reçoit

- Plan : `capacity`, `minCapacity`, `isActive`.
- Planning du jour : table, `startsAt`, `endsAt`, taille, nom, état. Seulement les réservations qui ont
  un `startsAt` ce jour-là.
- Pas reçus : holds, réglage de durée dans le planning, blocage global. Le réglage existe dans
  `exposureSettings.capacitySpecials` de `GET /restaurants/:id` ; à vérifier pour le rôle équipe.

## Contrat additif

- Le plus petit : exposer `serviceDurationMinutes` (résolu par `resolveServiceDurationMinutes`) avec le
  plan ou le planning.
- Mieux, si l’on veut que l’écran explique les refus : `GET …/floor-plan/walk-ins/preview?partySize=N`
  qui rend par table `{ ok, code, endsAt }` avec les mêmes fonctions que la création, sans écrire.
  L’écriture reste l’arbitre : verrou, heure du serveur, holds, blocage global.

## Tests de régression à écrire

- Dashboard : table réservée à 22 h, « Sans résa 4 » à 19 h 45 : le bouton crée un walk-in et ne touche
  pas la réservation de 22 h.
- Dashboard : réglage 120 puis 90 min ; réservation à 21 h 15 refusée puis admise ; à 19 h 45 min 1 s,
  refusée.
- Dashboard : table `minCapacity` 3 non proposée pour 2 ; refus 409 affiché, effectif gardé.
- API (base jetable, à côté de `walk-in-availability.integration.test.ts`) : réservation à `now + durée`
  acceptée, à `now + durée - 1 s` refusée ; réservation sans table non absorbable : refus global.
