# 08 — Architecture des consignes

Le restaurateur n'écrit aucune consigne. Studio compose une **fiche de prise de vue** indépendante du fournisseur ; un adaptateur la traduit.

```
faits (plat, service, maison)  ┐
bible de la maison             ├─▶ fiche de prise de vue ─▶ adaptateur ─▶ humain (guidage)
intention                      │                                       ─▶ correction locale
droits et images disponibles   ┘                                       ─▶ fournisseur (fermé en V1)
```

La même fiche sert d'abord à **guider le téléphone** et à **contrôler l'image**. La génération n'est que son troisième usage.

## Fiche de prise de vue

Schéma : [`instructions/shot-spec.schema.json`](instructions/shot-spec.schema.json). Exemple complet : [`instructions/examples/`](instructions/examples/).

| Bloc                                               | Contenu                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------- |
| `facts`                                            | plat, version, ingrédients **confirmés**, vaisselle, service, avec source |
| `unknown`                                          | ce qu'on ne sait pas et qu'aucune image ne doit montrer comme certain     |
| `intent`                                           | une des six intentions                                                    |
| `mode`                                             | `capture`, `edit` ou `illustration`                                       |
| `subject`, `framing`, `light`, `surface`, `people` | la direction, tirée de la bible                                           |
| `preserve`                                         | ce qui doit rester identique                                              |
| `forbid`                                           | interdits de la maison et du produit                                      |
| `outputs`                                          | formats, zones réservées au texte                                         |
| `checks`                                           | contrôles à passer                                                        |

## Modules versionnés

Chaque module est un petit texte avec une version ; la fiche enregistre les versions utilisées.

| Module             | Rôle                             | Fichier                                                           |
| ------------------ | -------------------------------- | ----------------------------------------------------------------- |
| socle de fidélité  | ce qu'on ne change jamais        | [modules/fidelity.md](instructions/modules/fidelity.md)           |
| intention          | une par intention                | [modules/intent.md](instructions/modules/intent.md)               |
| lumière et cadrage | traduction des choix de la bible | [modules/light-framing.md](instructions/modules/light-framing.md) |
| anti-artifice      | défauts à exclure                | [modules/anti-artifice.md](instructions/modules/anti-artifice.md) |
| adaptateurs        | humain, édition, illustration    | [modules/adapters.md](instructions/modules/adapters.md)           |

## Règles d'écriture

- Décrire des choses : « fenêtre à gauche, ombre vers la droite, assiette entière, 40° ».
- Bannir les mots sans effet vérifiable : « cinématique », « premium », « 8K », « ultra réaliste », « appétissant ».
- Ne citer ni photographe vivant ni marque comme style à imiter.
- Ne jamais transmettre un statut interne (« prix non confirmé ») au rédacteur : **omettre** le fait.
- Aucun texte à dessiner dans l'image : le texte est composé par Studio.
- Une intention par fiche.

## Cinq intentions, mêmes faits

Faits (démo Carmelo) : tagliolini à la truffe blanche, jeudi 10 décembre, dîner à partir de 19 h. **Inconnus** : quantité et forme de la truffe, sauce, assiette, prix. Les cinq fiches composées : [instructions/examples/tagliolini-5-intentions.md](instructions/examples/tagliolini-5-intentions.md).

**Ce que l'exercice montre** : tant que la quantité de truffe est inconnue, aucune de ces cinq intentions n'autorise à générer le plat. L'image de démonstration actuelle (`ressources-demo/01-studio.jpg`), avec trois larges lamelles, ne passerait pas le contrôle.
