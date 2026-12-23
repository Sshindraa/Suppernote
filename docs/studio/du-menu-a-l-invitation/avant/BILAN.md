# De la carte à l'invitation : bilan

**Depuis la carte publiée, l'invitation de jeudi se prépare sans rien retaper : 2 touchers depuis Studio, 3 depuis Connect.** C'est un prototype avec des données fictives au format de Connect. Aucun gérant ne l'a essayé.

Ouvrir : [parcours](parcours.html) · [entrée Connect](parcours.html#connect) · [banc de test](banc.html) · captures du [premier écran](captures/premier-ecran-390.png) puis de l'[invitation](captures/invitation-390.png) à 390 px, et à 1440 px ([écran](captures/premier-ecran-1440.png), [invitation](captures/invitation-1440.png))

## Quelle information manque vraiment ?

La carte publiée donne le nom, le prix, la rubrique et la description. Pour une offre valable à un service, il manque trois choses : **le service** (date, midi ou soir), **le geste « je le sers ce jour-là »** et, parfois, **ce que couvre le prix**. Elles tiennent dans un brouillon daté. Aucun nouveau modèle n'est nécessaire pour l'essai.

Deux réserves, vérifiées dans le code :

- La campagne a déjà les colonnes `targetServiceStart` et `targetServiceEnd`, mais la création d'une campagne ordinaire ne les accepte pas, et elle exige un groupe de clients.
- Pour prévenir plus tard d'un changement de carte, le brouillon devrait garder une **copie du plat** (rubrique, nom, description, prix, publication). La campagne n'a aucun champ pour cela.

## Ce que Connect ne permet pas

Un plat n'a **aucun identifiant** : la carte est une liste dans un document, et les plats sont désignés par leur position. Le prototype ne rapproche donc rien sur le seul nom ni sur la position. Tant que la carte publiée affiche le même nom, le même prix et la même portée, rien n'est signalé. Sinon le gérant choisit. Dans l'éditeur Connect réel, le bouton « Préparer une annonce » ne pourrait pas toujours relier une ligne du brouillon à son plat publié.

Sources écartées : le brouillon Connect, une carte masquée, un site jamais publié (la page publique peut alors montrer des valeurs de démonstration), un simple `menuUrl` et les images, dont les droits pour l'e-mail sont inconnus.

## Gestes, à résultat comparable

| Entrée                             | Touchers jusqu'au brouillon              | À retaper                |
| ---------------------------------- | ---------------------------------------- | ------------------------ |
| Studio, service déjà choisi        | 2                                        | rien                     |
| Connect                            | 3, dont le choix du jour                 | rien                     |
| Aujourd'hui, « Nouvelle campagne » | 6, plus l'objet et le message à réécrire | nom, prix, jour, service |

Les deux premières lignes sont rejouées par les tests. La troisième est **comptée dans le code, pas jouée**, et ne donne qu'un texte, sans la mise en page de la maison. Corriger le prix de jeudi : 3 touchers et « 18 » à taper.

## Règles tenues dans le prototype

Une portée ambiguë (formule, « pour deux », entrée ou dessert) n'affiche aucun montant tant qu'elle n'est pas précisée. Un prix corrigé vaut pour ce service seul. Une republication propose, sans appliquer, et n'efface ni une exception ni les mots du gérant. Vendredi repart vide. Deux restaurants ne partagent rien. La formule à 21 € en brouillon n'est jamais proposée.

## Vérifié, simulé, inconnu

- **Vérifié** : 30 tests passent (17 règles, 13 dans Chromium 159, Playwright 1.63, sous Linux dans le cloud), à 375, 390, 820 et 1440 px. Les 17 règles ont été écrites avant le code. Les tests de navigateur ont été écrits après le code, sauf ceux de deux défauts vus sur les captures (boutons illisibles dans Connect, mention fausse après republication).
- **Simulé** : Connect, ses republications et les maisons. La lecture d'une ligne collée est **scénarisée** : quelques repères, aucune compréhension. Aucun site externe n'est ouvert.
- **Limites** : la portée est devinée par mots repères, une « assiette complète » ne serait pas détectée. Sur téléphone, le plat est sous le pli de l'aperçu, et se lit d'abord dans l'objet.
- **Inconnu** : la compréhension par un restaurateur, Safari, un vrai téléphone, macOS.

## Premier geste à tester

Donnez le téléphone sur le parcours et dites seulement : « Jeudi midi, vous servez la joue. Annoncez-la. » Regardez s'il touche le plat sans hésiter, puis demandez : « Qu'a votre client pour 17 € ? »

## Décision encore ouverte

Quand un plat est dans la carte sans mot qui évoque une formule, Studio écrit « 17 € le plat » et le montre avant validation, sans poser de question. Recommandation : garder ainsi, et revoir si un gérant répond autre chose que « le plat seul ».

## Rejouer

Depuis ce dossier : `node construire.mjs` puis `node --test tests/*.test.mjs`. Le moteur, les gabarits et les polices de La Remise sont lus dans `../art-direction/invitation-fidele/`, sans le modifier.
