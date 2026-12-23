# Arbitre marketing expérimental (lot B)

Module : `apps/api/src/modules/marketing-arbiter/`. Aucun code du produit ne l'appelle. Il n'ajoute ni route, ni table, ni tâche planifiée, ni dépendance, et il n'écrit rien.

## Commandes

```sh
# tests
pnpm --filter @suppernote/api exec vitest run src/modules/marketing-arbiter
# rejeu : régénère REJEU.md, VARIANTES.md, CHANGEMENTS-LOT-B2.md et les trois fiches de ce dossier
ARBITER_REPORT=1 pnpm --filter @suppernote/api exec vitest run src/modules/marketing-arbiter
```

Tout tourne sur des données fictives, avec une horloge contrôlée et des doubles de Prisma et de Redis. Le double refuse toute écriture en base.

## Contenu

| Fichier       | Rôle                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `arbiter.ts`  | Règles, fonction pure. Ne lit ni nom de maison ni date de scénario                                                      |
| `pressure.ts` | Plafond d'une invitation par contact sur 168 heures réelles                                                             |
| `readers.ts`  | Lectures : disponibilité comme un client, canal des réservations, public libre et présences établies, relevés du carnet |
| `__tests__/`  | Tests, données de l'étude, rejeu, référence du lot B et mise en forme                                                   |

## Ce qui est réutilisé

`getAvailability` (avec le délai en ligne, et un client de transaction pour ne toucher aucun cache), `loadMinLeadTimeMinutes`, `buildAudience` (autorisations, exclusions, désinscriptions, fréquence par jour), `tierOf`, les seuils 4 et 8 et la médiane de la mémoire du carnet. Le moteur de démonstration Studio n'est pas importé : il vit dans le dashboard et compare un J−2 à une fourchette J−2 sans notion de chevauchement.

## Ce qui est déclaré à la main, faute de source dans le produit

Demande du gérant, offre confirmée, objectif et son échéance, refus d'un service, intention derrière un délai en ligne, règle de fréquence de la maison, instant d'envoi envisagé (déclaré, estimé ou absent), suspension explicite du remplissage, instant où le client réserve, offre retirée.

## Lien de réservation (lot B.1)

Le lien est simulé à l'heure de réception et à l'heure habituelle de réservation, puis dit utilisable, bloqué ou invérifiable. Une invitation avec lien n'est recommandée que s'il est utilisable. Aucune simulation ne réserve une table.

## Limites

- « Habitude » de réservation tardive : au moins 4 des 8 derniers services, réservés sur un lien web. Seuil posé à la main. Canaux et présences : voir `SOURCES.md`.
- Le moteur de disponibilité lit l'heure réelle pour les réservations temporaires (holds), pas l'horloge contrôlée : un « complet » qui peut en venir est dit invérifiable.
- `readAudience` lit toutes les campagnes de la maison : à borner avant tout essai réel.
- Pas de reprise d'un brouillon équivalent, pas de mémoire des alertes déjà signalées.
- Pas de saison, de fête ni de marquage des semaines atypiques.
- `readSnapshots` n'a tourné que sur des doubles : la collecte n'est pas active.
