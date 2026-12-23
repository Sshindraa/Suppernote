# Salle V2 · quatre personnes à 19 h 45

Ouvrir `index.html` (double clic). `prototype.html?scene=2` est l’écran, `banc.html` le pilote.
Aucun fichier applicatif touché, V1 intacte.

## À essayer en premier

Toucher « 4 », puis T14, puis « Installer 4 personnes à T14 ». La réservation de Léa Caron à 22 h reste
telle quelle et s’affiche comme suite sur la table.

## Au téléphone

Toute la salle tient à l’ouverture, avec les prénoms et les heures : les positions sont resserrées
séparément en largeur et en hauteur, et les tables gardent une taille touchable. Les distances et les
formats ne sont donc pas exactement à l’échelle. Le bouton « Voir toute la salle » montre le plan aux
distances réelles, et revient. Une salle trop dense pour être resserrée (celle de 40 tables) garde le
défilement et les repères « hors champ ».

## Ce que chaque table dit

| Information                 | Comment                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------------- |
| Places et clients installés | Les chaises en trait de la Salle actuelle : une par place, allumées pour les clients assis     |
| Qui                         | Prénom, ou nom pour « Famille » et « Groupe », quand la table est assez haute                  |
| Jusqu’à quand               | « jusqu’à 21:00 », « → 21:00 » sur une petite table, « dépasse de 10 min » après la fin prévue |
| Avancée du repas            | Contour sur le bord, ambre quand le créneau est dépassé                                        |
| Et ensuite                  | « puis 22:00 » quand une réservation suit la table occupée                                     |
| Arrivée                     | Heure et « dans 15 min », « vers 19:50 » si le retard est annoncé, « +15 min » sinon           |

Le nombre de clients installés est aussi écrit quand la table a la place (les traits des chaises sont
fins à lire en plein service). Le texte est choisi
selon la place réelle de la table, jamais coupé ; zoomer en montre davantage. Pendant « Sans résa », les
prénoms disparaissent et les heures de fin restent. Quand aucune table ne convient, la fiche donne les
trois prochaines fins de repas compatibles, comme un horaire prévu et non une promesse.

## Preuves de placement

- `node verifier.cjs` : 95 contrôles dans Chromium, à 375, 390, 820, 1180 et 1440 px, deux thèmes,
  salles de 2, 17 et 40 tables. Gestes à la position affichée, tables ni coupées ni recouvertes,
  boutons d’au moins 44 px, texte d’au moins 12 px, contraste calculé d’au moins 4,73, clavier, droits.
- Après « Installer », le contrôle lit : nouveau groupe sur T14 pour 2 h, réservation de 22 h inchangée.
- `pnpm --filter @suppernote/api exec tsx ../../docs/design/reviews/salle-service-v2/verifier-regles.mts` :
  1 020 verdicts comparés aux fonctions de `unassigned-seating.ts`. Elles ne couvrent ni le verrou, ni
  les holds, ni la requête SQL de chevauchement.

## Important sur les données

Dans la V1, Julien Moreau (5 personnes à 20 h, sans table) ne tient nulle part : le vrai serveur aurait
refusé **tout** passage à 19 h 45 (« créneau bloqué globalement »). La scène principale le met à 4
personnes à 20 h 30. La situation d’origine est devenue la scène « Refus global » du banc.

## Simulé

Tous les gestes, l’heure, le refus global, la table prise, la lecture en panne, les rôles, « Changements »
et les retards annoncés à l’accueil. Aucune observation humaine n’a été faite.

## Absent de la V2

Appui long, glisser-déposer, libérer toute la salle, autre date ou autre plan, simulateur, propositions
après retard, filtre par serveur, combinaison de tables, addition payée, légende, promotion de la liste
d’attente, édition du plan. L’effectif va jusqu’à 20, limite actuelle de l’API.

## Pas vérifié

Vrai iPad et vrai téléphone, Safari, lecteur d’écran, lecture à distance ou au soleil.

## Correctif indépendant

Voir `correctif-walk-in.md`.
