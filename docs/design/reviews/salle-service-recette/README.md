# Salle en service : recette du 28 décembre 2026

Départ : `dd261b794ebbde65a9335f888b412d9f7c2b4552` (origin/main). Rien n'est en ligne.

## Les trois frictions corrigées

| Observé sur la version de départ                                                                                                                                                                                   | Maintenant                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Plan dense (55 tables, 3 zones).** Au téléphone (375 px), 26 tables hors écran et le doigt ne faisait plus défiler ; 8 sur tablette. Le contour de la salle coupait le plan.                                     | Le plan défile, le sol suit la salle, un repère par côté donne le nombre de tables hors champ et y mène. Les textes grandissent au lieu de rétrécir. Un plan qui tient à l'écran reste affiché entier.                                         |
| **Installation refusée ou sans réponse.** T14 prise par un collègue restait proposée jusqu'à 10 s. Après une réponse perdue, un second essai annonçait T14 « déjà occupée », alors que c'était le groupe lui-même. | « T14 n'est plus disponible » : le groupe garde sa taille et son nom, aucune autre table ne se glisse sous le doigt. Après une réponse perdue, l'écran dit « T14 : installation à vérifier », sans annoncer de succès ni proposer « Annuler ». |
| **Table promise à un autre.** T4, attendue à 20:15, ne proposait que « Installer », sans dire pour qui ni pourquoi quatre personnes de passage n'y tiennent pas.                                                   | « Installer Famille Benali », la raison (« un repas dure 2 h et la table est attendue à 20:15 ») et « Sans résa : une autre table ».                                                                                                           |

Corrigé aussi : taille du groupe de 1 à 20 au pouce ; « Changer de table » au téléphone, dont les choix
étaient cachés par la fiche ; minimum de la table respecté avant l'envoi (message anglais auparavant) ;
prénom recouvert par la table du dessous ; Échap et retour du focus.

Préservé : contours, pointillés, aplats, chaises, dessin du restaurant, règles du serveur. Installer et
libérer enregistrent les mêmes états qu'avant (`SEATED`, puis `HONORED`).

## Rejouer

Aucune base, aucun envoi : les données sont fictives et en mémoire. Dans deux terminaux :

```bash
HEURE=19:45 node docs/design/reviews/salle-service-recette/serveur.cjs
```

```bash
cd apps/dashboard && API_URL=http://127.0.0.1:4911 CI=1 NEXT_PUBLIC_DEMO_RESTAURANT_ID=e2e-demo-restaurant NEXT_PUBLIC_DEMO_STAGING=true pnpm exec next dev --webpack -H 127.0.0.1 -p 3010
```

Sans `HEURE`, le service est recalé sur l'heure de la montre : c'est le réglage à prendre pour un essai à la main.
Ouvrir <http://127.0.0.1:3010/dashboard/floor-plan>. Dans un autre onglet, sur `http://127.0.0.1:4911` :

- `/scene/service`, `/scene/petite`, `/scene/dense`, `/scene/minuit`, `/scene/complet` : la salle ;
- `/collegue/T14` : un collègue prend T14 ; `/perdu` : la prochaine installation réussit sans réponse ;
- `/jumeau` : la prochaine se perd et un autre appareil installe un groupe identique ;
- `/panne/oui`, `/panne/non` : coupure ; `/role/lecture`, `/role/patron` : compte.

## Ce qui a été vérifié

- **Simulation** : serveur fictif, qui recopie les refus et les durées du vrai.
- **Essai technique** : vraie page, Chromium, écrans de 375, 390, 820 et 1440 px **émulés**, clair et sombre.
  Quatre personnes à 19:45 par les deux entrées, collègue plus rapide, réponse perdue, coupure, table qui
  déborde, libération et annulation, changement de table, après minuit, jour suivant et retour, changement de
  salle, lecture seule, petite salle, plan dense. Au clavier : « Installer » est à trois tabulations.
- **Deux appareils** : deux navigateurs à la fois, à 390, 820 et 1440 px. Le deuxième réussit pendant la coupure du
  premier, ou juste avant son nouvel essai : aucun « Annuler », aucune suppression envoyée. Captures
  `apres/reponse-perdue-*.jpg`, tests dans `salle-service.test.tsx`.
- **Contrastes** : au moins 4,6 pour 1 sur les tables, hors tables occupées estompées pendant « Sans résa ».
- **Essai humain** : aucun. Ni téléphone, ni tablette physiques, ni lecteur d'écran.

Captures : `avant/` et `apres/`, mêmes données. `service`, `quatre` (sans réservation), `table-prise`,
`table-promise`, `dense`. Vidéos : `quatre-sans-reservation-telephone.mp4` et `-tablette.mp4` (le point blanc
qui montre le doigt est ajouté à l'enregistrement).

## Limites

- **Serveur, réponse perdue** : sur main, `createWalkIn` contrôle la table avant de relire la clé. Le même envoi
  répété reçoit 409 au lieu de l'installation déjà faite. Cas : `/perdu`, installer quatre personnes à T14, puis
  « Vérifier ». Le serveur fictif garde ce comportement.
- **Serveur, « Annuler »** : sur main, l'annulation échoue sur une vraie base, car le journal d'audit refuse toute
  suppression. Le serveur fictif ne le montre pas. Corrigé dans la même PR séparée.
- **Serveur, blocage de toute la salle** : reconnu à son texte, faute de code d'erreur (`/scene/complet`).
- Sur ordinateur, le plan rétrécit encore quand « Sans résa » s'ouvre (table de 224 à 197 px, 182 avant). Au
  téléphone il remonte de 32 px sans changer d'échelle ; sur tablette il ne bouge pas.
- Sur un plan dense, un repère de bord peut couvrir une partie d'une table : le défilement la dégage.
- Les plus petites tables rondes restent écrites en 10 px au téléphone (9 px avant).

## Réponse perdue : à qui est l'installation ?

Deux appareils installent quatre personnes sans nom. Le premier perd sa réponse, le deuxième réussit, le premier
relit la salle. Table, taille, nom et nouveauté sont identiques : rien ne dit de qui vient le groupe. L'écran ne
le devine plus.

- L'écran affiche « T14 : installation à vérifier », sans annulation. « Vérifier » renvoie la même demande avec
  **la même clé d'idempotence**.
- « Annuler » n'existe qu'avec un identifiant renvoyé par le serveur en réponse à cette clé.
- Un refus accompagné d'un code (`TABLE_OCCUPIED`) est certain : la table est à un autre groupe. Un refus sans code
  vient d'un serveur qui ne relit pas la clé : le doute reste affiché.
- `WALK_IN_MOVED` et `WALK_IN_NOT_ACTIVE` disent que le groupe a déjà été installé, puis déplacé ou parti.

À la main : `/jumeau`, puis installer quatre personnes à T14.

La relecture de la clé par le serveur fait l'objet d'une PR séparée. Sans elle, « Vérifier » ne lève pas le doute.
Avec elle, trois cas ont été essayés sur la vraie page, avec le vrai service et un PostgreSQL jetable, à 390 et
1440 px : notre groupe (installé, puis annulé), celui d'un autre appareil, et notre groupe déplacé entre-temps.

## Trois gestes à faire essayer à un chef de rang, sans lui dire où toucher

1. « Quatre personnes entrent sans réservation. Installez-les. »
2. « Finalement ils sont cinq, puis de nouveau quatre, et un collègue vient de prendre la table. »
3. « Vous avez installé le mauvais groupe. Corrigez, d'une seule main. »

Noter le temps, la première zone touchée et toute hésitation.
