# Banc hors ligne du pilote Studio

Données fictives. Aucun envoi, aucune collecte, aucune base réelle, aucune route, aucun branchement au worker de campagnes.

```sh
# depuis la racine du dépôt
pnpm --filter @suppernote/api exec vitest run --config ../../docs/studio/arbiter/pilote-hors-ligne/vitest.config.mjs
# avec réécriture de RESULTATS.md : préfixer par BANC_RAPPORT=1
```

Résultats ligne par ligne : [RESULTATS.md](RESULTATS.md). Conservation : [CONSERVATION.md](CONSERVATION.md).

## Ce qui est réel, ce qui est simulé

| Partie                                            | Origine                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------- |
| Capture du relevé, tolérance de 5 minutes         | code existant (`service-book-memory.capture.ts`)                    |
| Disponibilité, délai en ligne, taille du groupe   | code existant (`getAvailability`, `probeBooking`)                   |
| Public autorisé, habitués, 168 heures             | code existant (`readAudience`)                                      |
| Minimum observé, demandes en attente, progression | code existant (`decideService`)                                     |
| Références à J−1                                  | lecture existante (`compare`), **adaptateur simulé** vers l'arbitre |
| Reste pour réserver créneau par créneau           | **simulé**                                                          |
| Relecture du carnet avant l'envoi                 | **simulée** (comptage existant)                                     |
| Vetos prix, photo, lien, reprise, retard disparu  | **simulés** (règles de F.1)                                         |

## Pour évaluer à J−1, il faudrait

1. Un lecteur J−1 : `readSnapshots` ne lit que J−2 (`marketing-arbiter/readers.ts`).
2. Des libellés justes : l'arbitre écrit « relevé J−2 » même sur des valeurs J−1 (`arbiter.ts`, lignes 331 et 351).
3. L'échéance dans l'entrée de la décision : rien n'empêche aujourd'hui de mélanger deux échéances.
4. Le filtre de version : `readSnapshots` ne filtre pas `definitionVersion`, contrairement à `compare`.

## Trois délais à ne pas confondre

| Délai                 | Valeur                       | Ce qu'il mesure                                                        |
| --------------------- | ---------------------------- | ---------------------------------------------------------------------- |
| Tolérance de capture  | 5 min                        | le retard accepté pour le relevé de 16 h                               |
| Fraîcheur de F.1      | 5 min avant l'envoi          | un relevé pris à l'heure d'envoi, comparé à une série qui n'existe pas |
| Temps utile du client | créneau moins délai en ligne | ce qu'il reste pour réserver                                           |

Avec un envoi à 16 h 15, F.1 retiendrait toujours : le relevé de 16 h a 15 minutes et n'est pas une normale de 16 h 15. Aucun seuil n'a été relâché.

## Résultats qui se contredisent

- En retard à J−2, dans le rythme à J−1 (B3) : agir tôt aurait sollicité pour rien.
- À J−2 la règle dit d'attendre, mais avec 24 h de délai le déjeuner ferme avant J−1 (B4). Attendre revient à renoncer à annoncer. Cela ne prouve pas qu'il faille solliciter.
- Retard établi à J−1, mais déjeuner impossible à réserver (B5).
- Aucun veto à la relecture, mais aucune preuve d'un retard à cette heure (C3).
- La page de réservation est active, mais un groupe de 6 ne peut rien réserver (A3).
- Le produit envoie une campagne programmée même après son heure, par exemple après un arrêt du worker (`marketing-campaign.worker.ts`, lignes 587-588). C'est contraire à « aucune reprise automatique ». Lu dans le code au moment du banc. Reproduit puis corrigé localement le 2026-12-23 pour les invitations visant un service (voir `docs/obsidian/Journal.md`).

## Limites

- La page publique et le lien ne sont jamais appelés : « lien accessible » reste une supposition.
- Une simulation ne réserve rien. Les réservations temporaires sont lues à l'heure réelle.
- Les combinaisons de tables ne comptent pas en ligne ; la maison peut faire mieux au téléphone.
- Une seule maison, un seul jeudi d'hiver, des chiffres choisis pour provoquer chaque cas.
- Les références de cas différents ne prouvent rien sur la fréquence de ces cas en vrai.
- Lancé sur une copie cloud de l'arbre de travail, pas sur le Mac.

## Ce qui bloque encore toute collecte

- Accord écrit des établissements.
- Durée de conservation, et purge écrite et testée.
- Migration `20261221163000_service_book_snapshots`, non appliquée d'après les documents du dépôt.
- Toutes les réservations de la maison saisies dans Suppernote.
- Module et migration non commités, donc hors de tout déploiement fait depuis le dépôt.

La liste d'établissements fermée par défaut est faite, en local.

## Ce que Studio peut proposer dès la première semaine, sans aucune mesure

Une annonce que le gérant demande : un brouillon fait de ses faits (plat, prix confirmé, date, photo dont le droit est connu), relu par lui, envoyé à son geste. Studio peut aussi dire ce qu'il sait vraiment : la maison est fermée ou complète, à partir de quand la réservation en ligne ferme pour ce service, et qui a déjà été sollicité.

Il ne peut rien dire du remplissage : ni « calme », ni « en retard », ni envoi « seulement si », ni gain attendu. Une partie de ces contrôles existe en code sans être branchée à un écran.
