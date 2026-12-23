# 09 — Fidélité commerciale

La règle au-dessus de toutes les autres : **Studio n'invente jamais en silence** un ingrédient, une garniture, une provenance, une portion, une cuisson, un dressage, une salle, une terrasse, une équipe, une clientèle, une récompense ou un produit.

## Classes d'origine

| Classe                  | Définition                                     | Peut illustrer « ce que vous mangerez »                           | Mention                                          |
| ----------------------- | ---------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------ |
| originale               | fichier tel que pris                           | oui                                                               | non                                              |
| corrigée                | couleur, exposition, netteté légère, recadrage | oui                                                               | non                                              |
| retouchée               | éléments secondaires effacés ou modifiés       | seulement si le sujet et le lieu ne changent pas, avec validation | selon le cas                                     |
| reconstruction assistée | des zones du sujet sont inventées              | **non**                                                           | hors V1                                          |
| générée                 | image produite par un modèle                   | **non**                                                           | obligatoire                                      |
| illustration            | manifestement dessinée                         | non, et se voit                                                   | selon le cas                                     |
| création conceptuelle   | évocation sans prétention documentaire         | non                                                               | obligatoire si photoréaliste ; **refusée en V1** |

La classe ne redescend jamais : une image générée puis « corrigée » reste générée.

## Traçabilité

Original intact et empreinte ; chaque version pointe vers son parent ; chaque transformation est journalisée (type, paramètres, outil, version, date) ; les marques de provenance du fournisseur sont conservées (les bibliothèques de traitement comme `sharp` retirent les métadonnées par défaut : à configurer et tester) ; droits hérités de l'original ; validation datée.

## Contrôles déterministes, avant tout jugement visuel

1. Droit `allowed` pour le support demandé, non expiré.
2. Même plat et même version que l'annonce.
3. Classe d'origine compatible avec l'usage.
4. Consentement des personnes visibles.
5. Aucune image d'une autre maison.

## Ce que dit le droit (lu le 22/12/2026)

Ce n'est pas un avis juridique : **à faire relire par un avocat avant toute fonction générative**.

**Tromperie commerciale.** La [directive 2005/29/CE, article 6](https://eur-lex.europa.eu/legal-content/FR/TXT/HTML/?uri=CELEX:32005L0029), vise la pratique qui trompe le consommateur moyen, « même si les informations sont factuellement correctes », y compris par la présentation générale, sur l'existence, la composition, la quantité ou l'origine d'un produit. Elle est transposée à l'article L121-2 du code de la consommation (page Légifrance non consultée : contrôle anti-robot).

**AI Act**, [règlement 2024/1689](https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32024R1689), article 50, applicable depuis le 2 août 2026 :

- le **fournisseur** du système marque les sorties de façon lisible par machine, sauf édition courante sans altération substantielle (50 §2) ;
- le **déployeur** signale les hypertrucages (50 §4), au plus tard à la première exposition, de façon accessible (50 §5) ;
- un hypertrucage est un contenu généré ou manipulé qui ressemble à des personnes, objets, lieux, entités ou événements existants et paraîtrait faussement authentique (art. 3 §60).

**Lignes directrices de la Commission**, [C/2026/6005](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=OJ%3AC_202606005) (non contraignantes). Elles donnent comme **exemple d'hypertrucage** l'image publicitaire générée d'un produit qui le fait paraître différent, plus appétissant ou de meilleure qualité qu'en réalité. Elles jugent probablement mineurs la correction de couleur, l'extension de fond ou le remplacement de fond esthétique, selon le contexte, et non trompeur un vrai produit sur un fond généré s'il n'induit pas en erreur. Pour le marquage, recadrage, couleurs, netteté, effacement de fonds et complétion de bords sont traités comme édition courante ; ajouter, retirer ou remplacer des objets qui changent le sens ne l'est pas. L'appréciation est objective : l'intention de tromper n'est pas requise.

**Conséquence.** Une photo générée « de la blanquette de la maison », plus belle que la vraie, cumule les deux risques. Studio ne la produit pas. Si Suppernote propose une génération sous sa marque, il sera probablement « fournisseur » et le restaurant « déployeur » (notre lecture, à confirmer).

**Autres points à vérifier avec l'avocat** (connaissances générales, non revérifiées) : cession écrite des droits d'auteur (art. L131-3 CPI), droit à l'image des salariés et clients, loi Évin pour l'alcool visible.
