# Architecture créative proposée

Proposition, pas un plan d'implémentation. Rien n'est construit. L'ensemble n'a pas encore été testé tel quel.

## Qui fait quoi

| Étape                   | Qui                            | Contenu                                                                                 |
| ----------------------- | ------------------------------ | --------------------------------------------------------------------------------------- |
| 1. Faits                | programme                      | offres, horaires, droits, confirmations                                                 |
| 2. Identité             | modèle, en création libre      | idée, signature, caractères, couleurs, composition, voix, règles de variation, gabarits |
| 3. Voisinage            | programme puis modèle          | idées et signatures déjà prises autour ; refus si trop proche                           |
| 4. Contrôles            | programme                      | faits, contraste, zones, texte coupé, chevauchements, horaires sur une fermeture        |
| 5. Relecture            | un autre modèle, sur l'image   | grille de défauts ; une seule reprise                                                   |
| 6. Accord               | restaurateur                   | « Est-ce que cela vous ressemble ? »                                                    |
| 7. Pièces courantes     | programme                      | remplissage des gabarits, sans modèle                                                   |
| 8. Nouvelle composition | modèle, à partir de la mémoire | seulement pour un besoin nouveau                                                        |
| Recours                 | directeur artistique           | cas signalés, jamais systématique                                                       |

L'expert n'impose pas les formes en amont. Il écrit **ce qui est exigé**, relit un échantillon chaque mois et transforme chaque défaut vu en règle ou en contrôle.

Cela corrige mon étude précédente, qui proposait des principes dessinés en amont et choisis par Studio. C'est A, classée dernière ici.

## Les fichiers Markdown de l'expertise

```
docs/studio/expertise/
  README.md          ordre de lecture, qui peut modifier quoi
  01-faits.md        offre, date, prix, fermeture, statuts jamais montrés
  02-droits.md       logo, photos, mentions, retrait d'un droit
  03-exigences.md    ce qu'une pièce doit réussir, sans prescrire de forme
  04-creation.md     consigne courte remise au créateur
  05-revue.md        grille de relecture notée de 1 à 5, avec exemples
  06-defauts.md      un défaut observé, son exemple, son contrôle
  07-voisinage.md    ce qui est trop proche, forme du registre
  08-variation.md    ce qui change d'une semaine à l'autre, quand redessiner
  evaluation/        les 12 dossiers, le protocole, les résultats : à rejouer
  maisons/<id>/
    identite.md      idée, signature, caractères, couleurs, voix
    preferences.md   demandes explicites du restaurateur
    historique.md    pièces approuvées et décisions datées
```

Chaque étape ne reçoit que ce dont elle a besoin :

| Étape                | Fichiers remis                           |
| -------------------- | ---------------------------------------- |
| Création             | 04, identité voisine, fiche de la maison |
| Nouvelle composition | identite.md, preferences.md, gabarits    |
| Relecture            | 03, 05, 06                               |
| Contrôles            | aucun : ils sont dans le code            |

Les prix et les dates ne vivent **jamais** dans ces fichiers. Ce qui vaut règle dans le code y reste ; le Markdown explique pourquoi.

Les cinq natures du Maison Book déjà écrites (`11-LEARNING-AND-MEMORY.md`) s'appliquent aux fichiers de chaque maison : une observation ne devient pas une règle sans validation.

### Exemple de `identite.md`

```markdown
---
maison: exemple-fictif
statut: propose # propose, approuve
version: 1
approuve_par:
---

## Idée

Une phrase, rattachée à un fait connu de la maison.

## Signature

La forme, où elle apparaît, quand elle disparaît.

## Ne pas faire

Ce que la maison a refusé, avec la date.
```

## Ce qui ferait changer d'avis

- De vrais restaurateurs rejettent les illustrations ou les calembours de B.
- La cohérence se dégrade au-delà de huit semaines.
- Avec de vraies photos, C ou A rattrape B.
- La mémoire des voisines ne suffit plus à cinquante maisons d'une même ville.

## Prochain essai suggéré

Trois à six restaurateurs volontaires, huit semaines de pièces non envoyées, deux bras : B seule contre B avec voisinage et relecture. Ils jugent eux-mêmes. Une charte C réécrite en exigences courtes peut être ajoutée en troisième bras.
