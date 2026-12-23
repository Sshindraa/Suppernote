# De la carte à l'invitation : relire d'un coup d'œil

**Sur un téléphone de 375 ou 390 px, la création montre maintenant ensemble le jour, la joue en entier et « 17 € », et le bouton principal dit « Garder en brouillon ».** C'est un prototype avec des données fictives au format de Connect. Aucun gérant ne l'a essayé. Rien n'est intégré au produit.

Ouvrir : [parcours](parcours.html) · [entrée Connect](parcours.html#connect) · [banc de test](banc.html) · [captures avant et après](captures/apercu.png)

La version précédente est gardée dans [avant/](avant/parcours.html), avec son [bilan](avant/BILAN.md) et les mêmes écrans à 375, 390, 820 et 1440 px (`avant/captures/`, à comparer à `captures/`).

## Vos cas, avant et après

| Cas                                       | Avant                                                | Après                                                                                      |
| ----------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Joue, rubrique Plats                      | « 17 € le plat », et « le plat à 17 € » dans l'objet | « 17 € »                                                                                   |
| Huîtres, « Les six », 17 €                | « 17 € le plat », la quantité perdue                 | « 17 € · Les six », dans l'objet aussi                                                     |
| Même prix, « Pour 4 convives » ajouté     | aucun signal                                         | « Avant » et « Maintenant » affichés ; le gérant ajoute la mention ou garde son invitation |
| Ponctuation corrigée sur la carte         | fausse alerte « plat introuvable »                   | rien                                                                                       |
| Ligne collée « Huîtres — les six — 17 € » | « les six » perdu                                    | gardé                                                                                      |

Un changement du seul brouillon Connect, un plat déplacé ou un autre plat modifié ne signalent rien. Deux plats de même nom restent distincts. La formule à 22 € n'affiche aucun montant tant qu'elle n'est pas précisée. Une exception de jeudi et les mots du gérant ne sont pas écrasés.

## Ce qui est copié, déduit, confirmé

- **Copié** de la carte publiée ou de la ligne collée : le nom, le prix, et la mention quand la description porte une quantité ou une condition.
- **Déduit** : qu'une description porte une quantité ou une condition (chiffre, « six », « douzaine », « pour », « par », « avec », etc.) et qu'un prix est ambigu (formule, entrée ou dessert, pour deux). Un prix ambigu est masqué.
- **Confirmé** par le gérant : la présence du plat au service, un prix corrigé, ce que couvre un prix, une nouvelle mention.

## La relecture au téléphone

- La date tient en une phrase entre deux petits volets. L'accroche et « Au menu » sont retirés de la première composition de La Remise.
- L'autre piste (« Ça ne nous ressemble pas ») est resserrée de la même façon.
- La question « Est-ce que vous l'enverriez ? » n'est plus à l'écran : elle sert à l'entretien.
- Dans Connect, la ligne publiée se touche, avec un petit « Annoncer › ». Depuis Connect, toujours 3 touchers ; depuis Studio, 2.

## Limites

- La détection reste partielle. Une condition écrite sans ces repères (« le midi en semaine ») ne serait pas recopiée. À l'inverse, « avec des frites » est recopié, sans changer le sens.
- Une description sans quantité ni condition (« Cuisson longue, jus réduit ») n'apparaît pas dans l'invitation.
- Un intitulé très long se lit en faisant défiler, sans texte coupé.
- Quand la carte a changé, le choix à faire occupe le bas de l'écran et le plat passe en partie sous le pli.
- Connect est simulé. Dans le vrai éditeur, les lignes sont des champs de saisie : « Annoncer » devra être un bouton à part, pas toute la ligne.
- Le moteur d'« invitation-fidele » n'est pas modifié : `construire.mjs` le retouche à l'assemblage pour écrire le prix seul et la mention.
- La ligne collée est lue par quelques repères, sans compréhension.

## Vérifié

48 tests passent : 26 règles et 22 parcours dans Chromium 159 (Playwright 1.63), sous Linux dans le cloud, à 375×667, 390×844, 820×1180 et 1440×900. Le clavier est testé, le toucher est **simulé**. Vos cas ont d'abord été reproduits sur la version précédente.

**Non vérifié** : un vrai téléphone, Safari, le rendu sous macOS, un logiciel de messagerie, et surtout la compréhension par un gérant.

## Consigne de test, sans indice

Ouvrez le parcours sur un téléphone, tendez-le et dites seulement :

> « Jeudi midi, vous servez la joue. Annoncez-la. »

Quand la personne s'arrête, demandez dans cet ordre, sans reformuler :

1. « Qu'est-ce que votre client va recevoir ? »
2. « Il paie 17 € pour quoi ? »
3. « Est-ce que c'est parti ? »
4. « Est-ce que vous l'enverriez ? »

**Erreurs à noter** :

- elle cherche le plat, ou ouvre « Voir toute la carte » pour le trouver ;
- elle relit l'objet pour expliquer les 17 € ;
- elle annonce une formule, une entrée ou un dessert compris ;
- elle croit que le message est parti ou programmé, ou cherche « Envoyer » ;
- elle fait défiler pour retrouver le plat ou le prix ;
- par Connect, elle touche la ligne en pensant la modifier.

## Rejouer

Depuis ce dossier : `node construire.mjs` puis `node --test tests/*.test.mjs`. Le banc rejoue les republications, dont les trois nouveaux cas. Le moteur, les polices et les gabarits d'origine sont lus dans `../art-direction/invitation-fidele/`.
