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

- **Serveur sans la route de vérification** (main, ou retour arrière) : « Vérifier » répond « Vérification
  impossible » et rien n'est conclu. Le serveur fictif est dans ce cas.
- **Panneau refermé** : la clé du groupe est oubliée. Un premier envoi qui arriverait ensuite, après une nouvelle
  installation du même groupe, ferait deux installations.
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

- L'écran affiche « T14 : installation à vérifier », sans annulation.
- « Vérifier » **ne fait que lire** (`GET …/walk-ins/by-key/:clé`). Il répond : installé (avec « Annuler » sur
  l'identifiant du serveur), à une autre table, annulé ou terminé, introuvable, ou vérification impossible.
- Introuvable : « Installer » reste un geste à part, avec la même clé.

À la main : `/jumeau`, puis installer quatre personnes à T14. Le serveur fictif n'a pas la route de vérification.

La route fait l'objet d'une PR séparée. Avec elle, les cas ont été essayés sur la vraie page, avec le vrai service
et un PostgreSQL jetable, à 390 et 1440 px, sans aucune écriture au moment de « Vérifier » :
`apres/jamais-arrivee-*.jpg` montre le premier envoi jamais arrivé et la table restée libre.

## Un groupe, une installation

La clé appartient au groupe, pas à la table : changer de table ou de nombre de personnes la garde, un bouton de
taille en tête de page en crée une nouvelle. Essayé dans la salle dense avec le vrai service (PostgreSQL jetable),
à 390 et 1440 px, premier envoi vers E4 reçu après le choix d'E10, puis avant : une seule installation dans les
deux cas. « Annuler » disparaît dès que l'installation est déplacée, terminée ou modifiée.

## Trois gestes à faire essayer à un chef de rang, sans lui dire où toucher

1. « Quatre personnes entrent sans réservation. Installez-les. »
2. « Finalement ils sont cinq, puis de nouveau quatre, et un collègue vient de prendre la table. »
3. « Vous avez installé le mauvais groupe. Corrigez, d'une seule main. »

Noter le temps, la première zone touchée et toute hésitation.
