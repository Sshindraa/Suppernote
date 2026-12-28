# Résultats et limites

Relevé du 28 décembre 2026. Départ : `dd261b794ebbde65a9335f888b412d9f7c2b4552`, branche
`codex/studio-invitation-maison`. Aucune invitation n'a été envoyée et rien n'est mis en ligne.

Trois niveaux de preuve, à ne pas confondre :

- **Simulation** : la page réelle dans Chromium, face à une fausse API en mémoire.
- **Essai technique** : le schéma réel de la route et le vrai worker, base et fournisseur factices.
- **Essai humain** : **aucun**. Personne n'a encore jugé ces invitations.

## Ce qui marche maintenant

| Sujet                                                | Départ                                                       | Maintenant                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------- |
| Jour et service                                      | « jeudi » (feuille) ou rien (enseigne) en tête               | « Jeudi midi, 7 janvier » en tête, dans les deux formes         |
| Plat, date                                           | écrits deux fois                                             | une fois                                                        |
| Prix, 375 px                                         | à 581 px du haut de l'invitation                             | à 352 px, juste sous le plat                                    |
| Bouton, 375 px                                       | à 649 px                                                     | à 414 px (505 px visibles entre l'en-tête et la barre du bas)   |
| « Huîtres, les six », « Pour 4 convives »            | précision détachée du prix                                   | précision sous le prix, jamais l'un sans l'autre                |
| Formule ambiguë                                      | montant caché sans explication                               | montant signalé, ajouté d'un geste                              |
| Deux plats du même nom                               | impossibles à distinguer, sauf au prix                       | la description les sépare, et le bon est gardé                  |
| Photo                                                | suivait le plat suivant ; celle du site était prise d'office | liée à son plat ; toute reprise demande un geste                |
| Carte modifiée entre l'ouverture et l'enregistrement | ancien prix enregistré sans rien dire                        | écart montré avant, mots du gérant gardés                       |
| Correction du plat ou du prix dans le texte          | le titre et l'objet gardaient l'ancienne valeur              | le message est la seule source : titre, objet et aperçu suivent |

Les annonces déjà enregistrées gardent leur rendu, au caractère près : quatre instantanés ont été
produits par le code de départ avant toute modification.

## Les gestes, mesurés dans le produit (375 × 667)

|                                | Touchers | Défilement total | Pour atteindre l'invitation |
| ------------------------------ | -------- | ---------------- | --------------------------- |
| Jeudi midi, départ             | 5        | 3 173 px         | 1 578 px                    |
| Jeudi midi, maintenant         | 5        | 2 130 px         | 464 px                      |
| Service déjà réglé, départ     | 2        | 3 173 px         | 2 120 px                    |
| Service déjà réglé, maintenant | 2        | 2 130 px         | 464 px                      |

Les cinq touchers : plat, date, jour, Midi, Enregistrer. **Le nombre de touchers n'a pas baissé** ;
c'est la lecture qui est plus courte. Les deux gestes du prototype supposent déjà un service choisi :
le produit fait pareil pour le prochain service du soir, qu'il propose à l'ouverture.

Prérequis : carte publiée dans Connect, établissement choisi, offre qui ouvre les campagnes, au moins
un groupe de clients. Pour un envoi, il faut en plus des clients qui ont accepté les e-mails, un plan
de salle renseigné et les envois ouverts.

## Ce qui distingue vraiment une maison

| Signal publié dans Connect                   | Dans l'e-mail                                                                                        |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Typographie (Classique, Manuscrite, Moderne) | choisit la forme : Moderne donne l'enseigne, les deux autres la feuille                              |
| Couleur et fond                              | oui, et ce sont les deux seules couleurs utilisées                                                   |
| Logo, nom, signature                         | oui                                                                                                  |
| Thème (6), texte du bouton                   | non : la route ne les transporte pas                                                                 |
| Couverture, galerie, histoire                | non, volontairement : rien ne prouve le droit de les envoyer par e-mail, et ce serait du remplissage |

Noms masqués et couleurs neutralisées (planche, partie 3), les deux maisons Classiques sont
**identiques, à la signature près**. La couleur porte donc presque toute leur différence ; le nom ou
le logo fait le reste. C'est la limite réelle des signaux d'aujourd'hui, et la composition commune
et sobre est assumée. Une maison « Manuscrite » reçoit la même feuille qu'une « Classique ».

## Ce qui demande un contrat serveur

Rien n'a été simulé à la place. Dans l'ordre d'utilité :

1. **Origine de l'offre sur la campagne.** `source: { category, name, description, price, readAt }`,
   écrit à la création et rendu à la reprise. Aujourd'hui la carte est relue pendant la session,
   juste avant d'enregistrer ; un brouillon repris trois jours plus tard n'est comparé à rien.
   L'écran d'enregistrement le dit. Un identifiant de plat stable dans Connect serait mieux encore :
   sans lui, un plat renommé est traité comme disparu.
2. **Droit d'usage de la photo.** `photoRights: { origin: 'camera' | 'file' | 'site', attestedBy,
attestedAt }`. La page rappelle la règle, mais aucune preuve n'est gardée : la consigne à l'écran
   n'est pas une garantie du serveur.
3. **Préférence durable du restaurant.** Il n'existe pas de stockage. Le plus petit contrat :
   `GET` et `PUT marketing/announce-preferences` avec `{ greeting, closing }` (120 caractères,
   facultatifs), une ligne par restaurant, avec auteur et date. Comportement attendu : le gérant
   remplace « À bientôt, » par « Toute l'équipe vous attend, », la page propose « Garder cette
   formule pour vos prochaines annonces », et seul un oui l'enregistre. La prochaine annonce s'ouvre
   avec cette formule ; le plat, le prix et la date n'y entrent jamais. Demande une table, donc une
   migration à décider.
4. **Identité plus fine.** `house.font` (trois valeurs) pour séparer Manuscrite de Classique, et
   `house.action` (40 caractères) pour le bouton choisi dans Connect.

## Ce que des restaurateurs doivent juger à l'aveugle

Les contrôles automatiques prouvent que l'offre est juste et lisible, **pas que la maison s'y
reconnaît**. Protocole proposé, avec 5 à 8 restaurateurs et leurs vraies couleurs, d'accord avec eux :

1. Montrer quatre invitations aux noms masqués, dont la leur. « Laquelle est la vôtre ? Qu'est-ce qui
   vous le dit ? »
2. « L'enverriez-vous telle quelle à vos habitués ? Sinon, que changez-vous en premier ? »
3. Cinq secondes d'écran, puis : « Quel jour, quel service, quel plat, quel prix ? »
4. Faire corriger un prix et une formule de politesse, sans aide.
5. Montrer deux maisons Classiques : « Est-ce gênant qu'elles aient la même mise en page ? »

À décider d'après leurs réponses : la date avant le plat ou l'inverse, la photo sous le bouton, le
poids du prix, la sobriété du texte.

## Contrôles exécutés

| Contrôle                                                                 | Résultat                                                                                                                                                                  |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/dashboard`, `src/app/dashboard/marketing`                          | 137 réussis                                                                                                                                                               |
| `packages/shared`, toute la suite                                        | 153 réussis                                                                                                                                                               |
| `apps/api`, `src/modules/marketing`                                      | 475 réussis, 14 ignorés (ils demandent une base Postgres)                                                                                                                 |
| Ton « vous » (`onboarding-tone`)                                         | 20 réussis                                                                                                                                                                |
| Types du dashboard et de l'API, ESLint du dossier `announce`, `lint:css` | sans erreur                                                                                                                                                               |
| `controles.mjs`, navigateur réel                                         | 21 réussis : clavier seul (28 tabulations), deux thèmes, quatre largeurs, images bloquées, pannes                                                                         |
| Essai technique, non conservé                                            | la création de la page est acceptée par la vraie route (201) ; le vrai worker compose le même e-mail que l'aperçu, aux liens et au prénom près (essai sans photo ni logo) |

Aucun échec préexistant rencontré.

## Limites

- **Aucune vraie messagerie** : Gmail, Outlook et Apple Mail ne sont pas essayés, ni leur mode sombre,
  qui peut changer les couleurs. Aucun iPhone réel ni Safari : Chromium seul.
- Les variantes avec photo utilisent une image d'étude synthétique, à ne pas publier : leurs captures
  (`*-photo.jpg`) sont produites en local et ignorées par Git, et la planche n'en montre aucune.
- La carte est relue pour le plat, son prix et sa description ; pas les couleurs ni le logo changés
  pendant la session.
- Si la carte ne répond pas au moment d'enregistrer, le brouillon est gardé et l'écran le dit.
- Un objet écrit à la main ne suit plus les corrections du message. Une retouche vaut pour un plat, une
  date et un service : en changer rend le texte proposé.
- La mise en valeur suppose que le paragraphe commence par le jour. Si le gérant réécrit tout en
  phrases, le message reste complet mais perd ses grands caractères.
- « pour deux », « à partager » ou « par personne », écrits dans le plat, sont maintenant repris avec
  le prix ; avant, le prix était caché.

## Pour le coordinateur

- **Mise en ligne** : l'API et le dashboard doivent partir ensemble. Une API plus ancienne écrirait
  ces annonces avec un titre vide ; l'offre resterait complète dans le texte.
- **« M'envoyer un test »** n'utilise ni l'habillage ni la photo : le test ne ressemble pas à l'e-mail
  réel (agent 3).
- Un client sans nom reçoit « Bonjour client, » (agent 3).
- La modification d'un brouillon ne peut pas toucher à `house`, et son aperçu dans les campagnes
  est en texte simple. À la reprise, « Titre affiché dans l'e-mail » est vide pour ces annonces :
  le titre est dans le message.
- Les boutons « Prénom », « Nom », « Restaurant » et « Lien de réservation » font 36 px de haut, sous
  les 44 px de nos règles. Ils sont dans `campaigns/new/Message.tsx`, hors de mon périmètre.
