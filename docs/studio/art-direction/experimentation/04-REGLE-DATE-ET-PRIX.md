# La blanquette du 7 janvier

## Ce qui s'est passé

La fixture de Studio (`apps/dashboard/src/features/studio/fixtures.ts`, scénario `lunch-no-price`) prévoit le **7 janvier au déjeuner : Lentilles et saucisse fumée, sans prix**. La blanquette à 16 € est celle du **17 décembre**.

L'erreur est la mienne. En préparant la seconde passe de la Feuille du jour, j'ai déplacé l'invitation du 17 décembre au 7 janvier en gardant le plat et le prix. La pièce est corrigée : lentilles et saucisse fumée, aucun prix.

La story du 8 janvier de la même série a le même travers : elle reprend le sauté de dinde à 16 € d'un service du 17 décembre, sur une date inventée pour le scénario. Studio n'a aucune offre ce jour-là. Elle est laissée en fiction déclarée ; la règle ci-dessous la bloquerait.

## La cause

La création recopiait des valeurs au lieu de désigner une offre. Changer la date ne changeait donc qu'une ligne de texte.

## La règle proposée

1. Un plat et un prix appartiennent à une **offre** : maison, date de service, service, plat, prix, confirmation, source.
2. Une création **désigne** une offre. Elle n'en copie pas les valeurs en texte libre.
3. Changer de date ou de service cherche l'offre du nouveau couple. **Rien n'est jamais hérité** de l'ancienne.
4. Sans offre : plat et prix restent vides, la pièce est « à compléter » et ne peut pas partir.
5. Offre sans prix confirmé : le bloc prix disparaît. Rien n'est dit au client sur ce manque.
6. Un texte libre qui cite l'ancien plat ou l'ancien prix est signalé à cet endroit, jamais réécrit en silence (conforme à ce que vous aviez demandé pour le lot C.2).
7. Une annonce de fermeture partielle n'affiche pas les horaires habituels, ou les nomme clairement comme tels.

## Essais à écrire avant toute implémentation

| Cas                                                   | Attendu                                |
| ----------------------------------------------------- | -------------------------------------- |
| 17/12 déplacé au 7/01                                 | plat : lentilles ; aucun prix          |
| Date sans offre                                       | plat et prix vides ; envoi impossible  |
| Texte libre « notre blanquette » après le déplacement | signalé, inchangé                      |
| Offre sans prix                                       | aucun bloc prix, aucune mention        |
| Cuisine qui ferme à 21 h                              | pas de « 19 h à 22 h 30 » sans libellé |
