# Salle, service en direct · prototype v1

Ouvrir `index.html` (double clic, aucun serveur). `prototype.html` est l’écran seul, `banc.html` le pilote.
Aucun fichier de l’application n’est modifié.

## Décision principale

Le plan ne bouge jamais et n’est jamais recouvert : le carnet du service, puis la fiche de la table,
occupent la place que le plan n’utilise pas (sous lui en portrait, à côté en paysage). Sur chaque
table, « Sans résa » écrit le motif (« Promise 20:15 ») au lieu de seulement l’estomper.

**Inconvénient :** le plan est plus petit qu’avec la piste A. Au téléphone, environ un tiers de la
salle est hors champ : il faut glisser ou toucher la miniature, et le carnet n’a que deux à trois lignes.

Pris à A : l’action dit la table (« Installer 4 personnes à T14 »). La piste A a été écartée parce que sa
fiche couvre des tables voisines et que les arrivées demandent un geste.

## Défaut trouvé dans l’écran actuel (antérieur à ce travail)

Quand une table porte une réservation plus tard dans la soirée, sa fiche propose « Installer » (cette
réservation future) et jamais « Walk-in », même si « Sans résa 4 » la désigne comme possible.
Reproduit à 820 et 390 px avec l’API simulée (`capture-existant.cjs`) ; même condition dans la version
commitée de `FloorPlanCanvas.tsx`. C’est à corriger avec ou sans ce prototype.

Autres défauts actuels vus : « S » au lieu de « Salle » au téléphone, « 4 places » illisible sur table
ivoire, grand vide sous le plan en portrait. Écart dû à l’heure, pas un défaut : à 19 h 45 et quelques
secondes, l’écran actuel écarte T19 (réservée à 21 h 15, pile un repas plus tard).

## Actions de l’écran actuel absentes du prototype

Appui long pour libérer, glisser une réservation sur une table, « Libérer toute la salle », autre date,
autre plan de salle, simulateur, propositions après un retard, filtre par serveur, combinaison de
tables, addition payée, légende, promotion depuis la liste d’attente, édition du plan.
« Sans résa » offre 2 à 6 puis 8 (7 manque). Elles restent à placer avant toute intégration.

## Ce qui est simulé

- Disponibilité : copie simplifiée de la règle serveur (capacité, minimum, table occupée, chevauchement
  d’un repas). Repas fixé à 90 min (le serveur prend 120 min sans réglage). Pas de blocage global.
- « Deux appareils » : le banc installe des clients sans redessiner l’écran, comme avant une relecture.
- « Changements » : journal du scénario. L’application n’a pas cette liste ; elle serait à calculer
  entre deux relectures.
- Heures figées au fuseau du restaurant ; rôles, chargement et panne choisis au banc.
- Géométrie des 17 tables relevée sur la capture du 21 décembre, à quelques unités près ; pas de murs
  ni de zone nommée.

## Vérifié, et pas vérifié

- `node verifier-regles.cjs` : la règle de disponibilité et le scénario.
- `node verifier.cjs` : 84 contrôles dans Chromium à 820×1180, 1180×820, 375×812, 390×844, 1280×800,
  1440×900 (tactile simulé sous 1200 px) : six scènes, absence confirmée, droits, panne, carnet vide,
  plan immobile, cibles de 44 px, pas de débordement, pas de redessin sans geste.
- Non vérifié : vrai iPad et vrai téléphone (doigt, inertie, pincement absent, soleil, distance de
  lecture), Safari, lecteur d’écran, contrastes mesurés.
- Défauts visibles : le texte de T17
  touche ses bords au téléphone ; la miniature est très petite en piste A.

## Mini-recette avec un responsable de salle (5 min)

Matériel : un iPad, `prototype.html?scene=2`. Ne rien expliquer. Noter les hésitations et les mots dits.

1. « Quatre personnes arrivent sans réservation. Où pouvez-vous les installer ? »
2. « Pourquoi pas la T4 ? »
3. « Qui attendez-vous dans le quart d’heure, et à quelle table ? »
4. « Qu’est-ce qui a changé depuis tout à l’heure ? »
5. Au banc, scène 4 : « Installez quatre personnes. » Déclencher le serveur avant la validation.
6. « La table 7 a fini. » Puis : « En fait non. »

Réussite : 1 en moins de 10 s, 2 et 3 sans toucher plus d’une fois, 5 sans recommencer deux fois.
