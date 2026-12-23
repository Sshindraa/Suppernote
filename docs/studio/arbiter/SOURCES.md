# Ce qu'une réservation établit, et ce qu'elle ne dit pas

Vérifié dans le code de la copie du 22/12 (commit `d0146610` et fichiers non enregistrés).

## Canal

`Reservation.channel` vaut `PHONE` par défaut. La migration `20260621000000_agentic_p0_columns` a ajouté la colonne avec ce défaut : toute réservation antérieure vaut `PHONE`.

| Chemin de création                          | Ce qui est écrit                                                  | Comment l'arbitre le classe                       |
| ------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| Voix (`ReservationService.create`)          | Rien, donc `PHONE` par défaut ; appel rattaché                    | Autre canal établi                                |
| Route interne `POST /reservations`          | `WEB` si le rappel WhatsApp est accepté, sinon `PHONE` par défaut | `WEB` : lien web. Sans consentement : indéterminé |
| Pages publiques Connect, carte cadeau       | `WEB`                                                             | Lien web                                          |
| Promotion depuis la liste d'attente         | `WEB`, source `waiting_list`, posé par le système                 | Autre                                             |
| Saisie par l'équipe, rattrapage d'un retard | `ADMIN`                                                           | Autre                                             |
| Client sans réservation au plan de salle    | `API`, source `WALK_IN`                                           | Autre                                             |
| Agent générique                             | `API`                                                             | Autre                                             |
| Assistant (MCP)                             | `MCP`                                                             | Autre : ne montre pas l'usage d'un lien web       |
| `OPENAI_RESERVE`                            | Aucun chemin de création trouvé                                   | Autre                                             |

Le commentaire de `POST /reservations` la présente comme la création de la page `/book`. Aujourd'hui `/book/:slug` est réécrite vers le widget, et je n'ai trouvé aucun appelant de cette route dans le dépôt. Un appelant extérieur dont le client n'accepte pas WhatsApp serait enregistré en `PHONE`.

**Impossible à distinguer après coup :** un `PHONE` sans appel rattaché (défaut, ancienne ligne ou route interne) ; le canal d'origine d'une saisie par l'équipe ; ce qu'un client d'assistant saurait faire avec un lien.

**Habitude et délai :** depuis qu'un délai existe, une réservation web plus tardive est refusée. L'habitude ne se lit donc que sur la période d'avant, et les réglages ne gardent pas la date du changement.

## Présence

| Signal                                               | Source                                                         | Usage                                            |
| ---------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------ |
| `SEATED`, `HONORED` avec une entrée datée du journal | L'équipe (plan de salle, carnet) ou un client sans réservation | Présence établie, si la date précède la décision |
| `SEATED`, `HONORED` sans entrée datée                | Ancienne ligne ou autre écriture                               | Non comptée                                      |
| `CONFIRMED` passé                                    | Personne n'a clos la table                                     | Réservation seulement : ni venu, ni absent       |
| `NO_SHOW`                                            | L'équipe                                                       | Non compté                                       |
| Ticket de caisse rapproché (`MATCHED`)               | Rapprochement automatique ou revu                              | Non lu par l'arbitre                             |

Une maison qui ne clôt pas ses tables n'aura jamais de présence établie, quel que soit le recul.

Limites : le rattachement d'une réservation à une fiche client n'est pas daté (une fusion postérieure enrichit le passé), et les campagnes et consentements sont lus dans leur état actuel.
