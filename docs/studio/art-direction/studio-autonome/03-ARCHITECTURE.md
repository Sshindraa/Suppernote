# Architecture fonctionnelle

Elle prolonge le circuit de `04-CONTRATS.md` (lire, arbitrer, composer, produire, vérifier et conserver, observer). Rien n'est à construire avant l'essai.

## Vue d'ensemble

```
Sources ──► Registre des faits ──► Fiche artistique ──► Approbation
(Suppernote,   (sourcés, datés)     (versionnée)         (restaurateur)
 photos, site)                                               │
                                                             ▼
Intention ──► Composition ──► Rendu ──► Contrôles ──► Proposition ──► Publication
 (menu,          (table)      (image,                      │
  fermeture…)                  e-mail)          échec ──► feuille sobre
                                                        └► file Suppernote
Corrections ──► classées ──► faits ou préférences
```

## Ce qui existe, ce qui manque

| Besoin                    | Aujourd'hui dans le dépôt                                                                           | À construire                        |
| ------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Faits de la maison        | `Restaurant` : horaires, fermetures, cuisine, prix, ambiance, infos pratiques, site ; plan de salle | source, date et expiration par fait |
| Images                    | `RestaurantImage` (URL, texte, couverture)                                                          | droits par image et par support     |
| Carte et plats            | rien ; les tickets de caisse (`PosCheck`) n'ont pas de lignes                                       | lecture de carte par photo          |
| Voix                      | `AgentPersonality` règle la voix de Léa au téléphone                                                | voix écrite, séparée                |
| Identité                  | démo avec deux maisons figées                                                                       | fiche artistique versionnée         |
| Rendu en image            | rien côté serveur                                                                                   | service de rendu                    |
| Files, stockage, envoi    | BullMQ, S3, Resend                                                                                  | brancher                            |
| Comparaison entre voisins | position et cuisine connues                                                                         | règle et index                      |

## Les objets

| Objet                | Contient                                                                        |
| -------------------- | ------------------------------------------------------------------------------- |
| Fait                 | valeur, source, date, confiance, expiration                                     |
| Principe (catalogue) | faits exigés, réglages permis, compositions, interdits                          |
| Fiche artistique     | principe, ancrage, constantes, variables, voix, interdits, version, approbation |
| Droit d'image        | image, support, qui l'a déclaré, quand                                          |
| Création             | intention, composition, faits utilisés, version d'identité, contrôles, état     |
| Préférence           | portée (cette fois, toujours), origine, annulable                               |
| Cas à traiter        | raison, maison, proposition en échec                                            |

## Le catalogue de départ

| Principe             | Faits exigés                  | État                       |
| -------------------- | ----------------------------- | -------------------------- |
| La semaine           | jours d'ouverture             | éprouvé sur La Cantine     |
| Le lieu vu           | photo propre d'un élément net | éprouvé sur Carmelo        |
| Le prix net          | formule stable                | esquissé                   |
| La carte longue      | carte lue et confirmée        | proposé                    |
| Le plat de la maison | spécialité déclarée           | proposé                    |
| La soirée            | service du soir, dates        | proposé                    |
| L'adresse            | rue confirmée                 | proposé                    |
| La feuille sobre     | un nom                        | proposé, filet de sécurité |

Un principe n'est pas un modèle à parcourir. Il fixe des règles ; la couleur, le caractère et la structure varient par maison. Le restaurateur ne le voit jamais.

## La mémoire

Les cinq natures de `11-LEARNING-AND-MEMORY.md` :

| Nature                | Exemple                           | Durée                       | Qui la change                                       |
| --------------------- | --------------------------------- | --------------------------- | --------------------------------------------------- |
| Fait commercial       | plat du jour, 16 €                | expire au service           | restaurateur                                        |
| Identité durable      | encre bleue, la semaine           | jusqu'à la version suivante | approbation                                         |
| Préférence de travail | « titres plus petits »            | jusqu'à `Oublier`           | restaurateur, explicitement                         |
| Ressource visuelle    | photo de façade                   | tant que le droit tient     | restaurateur                                        |
| Hypothèse créative    | « le jour en grand se lit mieux » | revue à date                | une personne la valide avant qu'elle devienne règle |

L'historique des créations (publiées, corrigées, refusées) sert à varier et à comprendre. Il ne crée aucune règle à lui seul.

Les données de clients ne vont jamais au modèle créatif.

## Choisir la composition

| Intention    | En vedette         | Faits exigés       | Si un fait manque                           |
| ------------ | ------------------ | ------------------ | ------------------------------------------- |
| Inviter      | le plat et le prix | date, plat, prix   | demander le prix, ou annoncer sans prix     |
| Menu du jour | la liste des plats | date, plats        | rien à publier                              |
| Demain       | le jour            | date, plat         | rien à publier                              |
| Fermeture    | la date barrée     | dates, reprise     | « reprise à confirmer » interdit : demander |
| Habitués     | une lettre courte  | date de reprise    | ne pas proposer                             |
| Événement    | titre et date      | titre, date, heure | demander                                    |

Ordre des règles : faits présents, puis textes qui tiennent, puis pas la même que la dernière, puis préférences. Le modèle n'intervient que pour écrire.

## Les contrôles

| #   | Barrière     | Moyen                     | Exemple d'arrêt                                                          |
| --- | ------------ | ------------------------- | ------------------------------------------------------------------------ |
| 1   | Faits        | règles                    | un nombre sans fait, un jour qui ne colle pas à la date, une date passée |
| 2   | Mise en page | règles                    | texte coupé, contraste faible, corps trop petit sur téléphone            |
| 3   | Mots         | règles puis modèle        | « fait maison » sans fait                                                |
| 4   | Identité     | règles                    | constante absente, couleur hors fiche                                    |
| 5   | Voisinage    | règles                    | trop proche d'une maison voisine                                         |
| 6   | Regard       | modèle, questions fermées | « Quelque chose paraît-il inachevé ? », « Une seule idée en vignette ? » |

Pour une **nouvelle identité**, en plus : trois pièces côte à côte, nom caché et mêmes mots, comme dans la galerie de La Cantine.

Deux reprises au plus, puis feuille sobre et cas pour Suppernote. Chaque mois, une personne juge un échantillon à l'aveugle : c'est la seule mesure du goût.

## Quand une personne intervient

| Déclencheur                               | Qui                           |
| ----------------------------------------- | ----------------------------- |
| Deux refus « pas nous »                   | artiste Suppernote            |
| Aucun choix ne passe le voisinage         | artiste Suppernote            |
| Photos ambiguës (est-ce bien la maison ?) | restaurateur, puis Suppernote |
| Même correction répétée après réglage     | Suppernote                    |
| Demande du restaurateur                   | Suppernote                    |

## Ce qui peut mal tourner

| Risque                                                                 | Parade                                                                                                                                        |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Carte mal lue                                                          | le restaurateur confirme plats et prix                                                                                                        |
| Texte d'un site ou d'une photo qui donne des ordres au modèle          | contenu traité comme donnée ; sorties limitées à un format fixe                                                                               |
| Modèle indisponible                                                    | la composition sans phrase rédigée reste possible                                                                                             |
| Messageries (Outlook, Gmail) qui ignorent la police ou la mise en page | titre et bandeau en images avec texte de remplacement, le reste en e-mail classique ; à éprouver, les maquettes actuelles ne sont pas ce code |
| Horaires faux                                                          | les montrer à l'écran 2                                                                                                                       |
| Changement de modèle                                                   | rejouer les maisons d'essai avant de basculer                                                                                                 |

## L'essai avant implémentation

**But** : savoir si les règles ci-dessus suffisent, sans code produit.

- **12 vraies maisons volontaires** : 4 avec presque rien, 4 avec une carte, 4 avec des photos, dont 3 proches et semblables.
- Une personne exécute le processus à la main avec un modèle, en suivant les règles sans ajouter son goût.

| Mesure                                                  | Seuil proposé      |
| ------------------------------------------------------- | ------------------ |
| Identité acceptée à la première ou deuxième proposition | 9 sur 12           |
| Temps du restaurateur au démarrage                      | 3 minutes ou moins |
| Maison retrouvée, nom caché                             | 8 fois sur 10      |
| Erreur de fait montrée                                  | 0                  |
| Temps Suppernote par maison                             | à mesurer          |

Si l'acceptation est sous 9 sur 12, on corrige les principes avant de coder. Ces seuils sont des propositions.
