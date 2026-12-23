# Ce que la maison peut réutiliser : bilan

**Les trois phrases ne passent plus.** Une approbation ne remplace plus une preuve, un jour ou un service. Le prototype est figé pour la [recette de 5 minutes](RECETTE.md), toujours en attente d'un gérant. La maison est fictive, rien n'a été envoyé.

Ouvrir : [parcours](parcours.html) · [banc de test](banc.html) · [comparaison à 390 px](planche/reprise-390.png)

## Les trois phrases, sur la pièce finale (second jet, mardi midi, sans preuve)

| Entrée approuvée                     | Avant, voix directe     | Après, voix directe    | Voie ordinaire, avant puis après |
| ------------------------------------ | ----------------------- | ---------------------- | -------------------------------- |
| « Servi en terrasse. »               | affichée, contrôle muet | écartée, « À mardi ? » | affichée puis aucune accroche    |
| « Les dernières places pour mardi. » | affichée, contrôle muet | écartée, « À mardi ? » | affichée puis aucune accroche    |
| « À vendredi ! » (vendredi)          | affichée, contrôle muet | écartée, « À mardi ? » | déjà refusée, reste refusée      |

Gardée à bon escient : « Alors, on vous voit à midi ? », déclarée formule de style, pour cette maison et le midi. Elle tient sur les trois gabarits et ne sort pas chez une autre maison ni au dîner.

## Ce que le contrat garantit

Un texte libre n'est repris que s'il porte **sa maison et sa portée** : formule de style, expression liée à une preuve, ou une seule occasion. Sinon jamais, anciens textes compris. Service, jours, date et expiration sont vérifiés ; une contrainte inconnue écarte le texte. Une preuve vaut pour une maison, un service, une date, avec une source et la date du jour. « Dernières places » exige en plus un nombre relevé ce jour, sous un seuil fixé par la maison (simulé ici). Le contrôle final rejuge corps, pied et objet sans croire la composition, y compris à une date plus tardive. « Plat du jour » ne survit plus à un passage en formule.

Sans preuve, il n'y a pas de phrase de remplacement. En voix directe, la maison utilise ses mots applicables, sinon ses propres formules, sinon rien. Le texte écrit par le gérant n'est ni retiré ni corrigé. Aucune étape ne s'ajoute pour lui.

## Ses limites

Les affirmations ne sont reconnues que par des **indices** : terrasse, dernières places, « chaque », jours, service, moment (« demain »), chiffres et euros. Une phrase déclarée « style » qui affirme autre chose **passe** : essayé avec « La maison offre le café. », « Le pain sort du four. », « On mange dehors, au soleil. » ou « Terrace open today. ». La déclaration doit donc être un geste explicite d'une personne, jamais déduite d'un « Oui, elle me va ». Rien ne l'enregistre aujourd'hui : en l'état, aucun texte libre ne serait repris. Les preuves restent déclarées, pas vérifiées. Le dessin n'est pas contrôlé.

## Essais

- **69 tests passent** : les 45 d'avant et 24 nouveaux, rouges d'abord ([sortie](tests/echecs-reprise.txt)). Trois des 45 attendaient « Nous vous invitons au déjeuner. » et attendent maintenant aucune accroche. Les jeux d'essai déclarent désormais maison, portée et date du jour.
- 434 compositions (gabarits, voix, tarifs, réservation, fermeture) : aucune fausse alerte du contrôle final.
- **Versions** : Playwright 1.63.0, Chromium 159.0.8154.112, Node 22.24.0, sous Linux dans le cloud. Sur votre Mac, seuls les 33 tests sans navigateur et `construire.mjs` ont tourné, dans sa VM Linux : la révision 1234 est hors de sa portée. Le rendu n’a donc pas été vérifié sur le Mac.

## Restent ouverts

Liste de formules à relire par une personne. `composeInvitation` du dashboard écrit encore « formule » pour tout prix (non modifié). Vraies messageries, Safari et vrai téléphone non essayés.

## Rejouer

Depuis ce dossier : `node construire.mjs`, `node --test tests/*.test.mjs`, `node planche.mjs`. Les essais de rendu utilisent le Playwright du dépôt ; avec la révision 1234, ajoutez `CHROMIUM=/chemin/de/l’exécutable` devant la commande de test. La comparaison « avant » a été capturée avec le moteur précédent, qui n'est plus dans le dossier.
