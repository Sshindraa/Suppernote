# Simulations

Ce sont des déroulés écrits à la main à partir des règles proposées, pas des sorties d'un système construit. Seul le calcul de ressemblance (F) a été exécuté.

## A. La Cantine du Coin, palier 1

**Entrées** (scénario) : déjeuner en semaine, 36 couverts, réservation en ligne, carte changeante, aucun logo, aucune photo.

**Principes permis**

| Principe        | Permis ? | Raison                         |
| --------------- | -------- | ------------------------------ |
| La semaine      | oui      | jours d'ouverture connus       |
| Le prix net     | oui      | formule connue                 |
| Le lieu vu      | non      | aucune photo                   |
| La carte longue | non      | un plat par jour, pas de carte |

**Choix** : la semaine, car la carte change chaque jour. Le prix bouge aussi (16 € et 14,50 € dans le scénario), il porte moins bien une identité.

**Fiche artistique obtenue**

```
ancrage     : déjeuner en semaine, carte changeante
principe    : une feuille par jour, la semaine en tête
constantes  : encre bleue #1D2766 · Newsreader · bandeau de la semaine
              · pied de feuille (nom, horaires, couverts, réservation)
variables   : couleur du jour · jours du bandeau (horaires) · plat · prix
voix        : vouvoiement · phrases courtes · pas d'exclamation
interdits   : ardoise, carreaux, couverts dessinés, fausse écriture
statut      : version 2, approbation du restaurateur attendue
```

Résultat : [la seconde passe](../la-cantine/passe-2/00-NOTE.md).

## B. Une maison presque vide, palier 0 puis 2

« Chez Lina » (fictive) : un nom et une adresse.

1. Studio propose une **feuille sobre** : le nom composé, une couleur éloignée des voisins, aucune promesse. Marquée provisoire.
2. Lina publie une fermeture le jour même. La pièce est juste et utile.
3. Une semaine plus tard, elle photographie sa carte : 6 entrées, 8 plats. Studio lit, elle corrige un prix lu de travers.
4. Studio propose **une** évolution : « Nous avons vu votre carte. Voici une version plus à vous. » Elle garde l'ancienne ou adopte la nouvelle.

Ce que Studio refuse d'écrire : « cuisine familiale », « produits frais », « depuis toujours ».

## C. Carmelo, palier 3

| Étape                       | Ce qu'un système devrait faire                              | Risque                                      |
| --------------------------- | ----------------------------------------------------------- | ------------------------------------------- |
| Lire les photos officielles | relever store rouge et blanc, assiettes à bord vert, damier | tout empiler                                |
| Appliquer « une signature » | retenir le feston du store                                  | choisir l'assiette, moins sûre d'être à eux |
| Droits                      | bloquer toute publication des photos sans accord            | les photos du groupe ne sont pas libres     |
| Approbation                 | feston « secondaire, facultatif, provisoire »               | le présenter comme un logo                  |

Pour Carmelo, j'ai relevé ces éléments moi-même et vous avez tranché. Un modèle de vision saurait sans doute les nommer. **Choisir le bon et le doser reste à prouver.**

## D. Deux cantines dans la même rue

La Cantine a « la semaine ». Une seconde cantine arrive : mêmes horaires, formule au même prix.

1. « La semaine » reste permise, mais avec la même encre et des couleurs de jour voisines : refusée par le contrôle du voisinage.
2. Studio essaie « le prix net », permis par ses faits : accepté.
3. Si seul « la semaine » était permis, il garderait le principe et changerait caractère, teintes et structure.
4. Si rien ne passe, il ne force pas : cas envoyé à Suppernote.

La seconde maison ne sait rien de la première, et ne voit aucune de ses données.

## E. Les corrections

| Le restaurateur fait                       | Classé        | Effet                                                        |
| ------------------------------------------ | ------------- | ------------------------------------------------------------ |
| change 16 € en 15 €                        | fait          | prix mis à jour ; aucun effet sur le style                   |
| raccourcit la phrase                       | formulation   | cette pièce ; à la 2ᵉ fois, « Toujours plus court ? »        |
| recentre la photo                          | cadrage       | point d'intérêt de cette photo pour ce format                |
| « pas de rose » puis `Pour les prochaines` | goût durable  | nouvelle couleur du mercredi, contraste recalculé, version 3 |
| « pas de rose », sans rien d'autre         | goût ponctuel | cette pièce seulement                                        |
| « c'est pas nous », deux fois              | échec         | personne de Suppernote                                       |
| ne publie pas                              | rien          | observation seulement, jamais une préférence                 |

## F. Mille maisons

### Ressemblance entre voisins (calcul exécuté)

[`simulation-voisinage.py`](simulation-voisinage.py) : 1 000 maisons fictives, 100 quartiers inégaux (jusqu'à environ 60), une identité résumée en quatre traits, chaque maison n'ayant droit qu'à une partie des choix. Moyenne sur 20 tirages.

| Façon de choisir                    | Maisons avec un voisin confusable | Sans solution |
| ----------------------------------- | --------------------------------- | ------------- |
| libre, avec des choix favoris       | 53,4 %                            | sans objet    |
| au hasard, à parts égales           | 32,0 %                            | sans objet    |
| favoris + contrôle des voisins      | 1,5 %                             | 0,6 %         |
| parts égales + contrôle des voisins | 0,7 %                             | 0,3 %         |

À retenir : **le hasard ne suffit pas, le contrôle des voisins change tout.** Les chiffres dépendent de mes hypothèses. Que quelques choix soient favoris quand le modèle choisit seul est aussi une hypothèse.

### Volume et coût (estimation)

Hypothèses : 8 créations par maison et par mois ; Claude Sonnet 5.6 aux tarifs publics de décembre 2026 (2 $ et 10 $ par million de jetons en entrée et sortie) ; une image d'environ 1 000 × 1 000 pixels vaut environ 1 300 jetons ([documentation](https://platform.claude.com/docs/en/build-with-claude/vision)).

| Poste                                           | Jetons entrée / sortie | Unité   | Pour 1 000 maisons |
| ----------------------------------------------- | ---------------------- | ------- | ------------------ |
| Créer une identité (10 photos, 3 essais rendus) | 40 000 / 10 000        | 0,18 $  | 180 $, une fois    |
| Une création (texte et relecture)               | 5 000 / 1 500          | 0,025 $ | 200 $ par mois     |

Même triplé pour les reprises, cela reste sous 1 000 $ par mois. Le rendu des images et le stockage ne sont pas comptés. Le temps humain pèse bien plus : 25 à 75 heures à l'arrivée, puis 7 à 13 heures par mois (hypothèses : 30 minutes par arrivée difficile, 10 par création difficile).
