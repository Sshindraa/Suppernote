# Une semaine avec Suppernote Studio (lot F)

Un seul prototype, local : La Cantine du Coin et Carmelo, du 4 au 9 janvier 2027.
Tout est simulé. Rien n'est envoyé, publié ni relié au produit.

## Lancer

    node docs/studio/integrated-experience/serveur.mjs

| Écran             | Adresse                                               |
| ----------------- | ----------------------------------------------------- |
| Banc (vous)       | http://localhost:8090/integrated-experience/banc.html |
| Restaurateur seul | http://localhost:8090/                                |

Sur un téléphone du même Wi-Fi, le serveur affiche les adresses à utiliser.
Le serveur ne sert qu'une liste fermée de fichiers, en lecture.

## Essayer en premier

Au banc : **La Cantine**, mode **Expérimental**, « Mardi matin ». Préparer et programmer l'invitation, puis passer à « Jeudi, avant le service ».
Pour l'essai avec un restaurateur, suivre `05-FICHE-TERRAIN.md`.

Le banc a deux réglages : le mode (pilote par défaut) et le carnet relu à l'heure d'envoi.
La reconnaissance du plat est simulée : elle annonce le plat prévu par le moment, quelle que soit la photo.

## Contenu

| Fichier                                | Rôle                                                        |
| -------------------------------------- | ----------------------------------------------------------- |
| `00-DIAGNOSTIC.md`                     | Ce qui est réel, ce qui est un prototype, ce qui est simulé |
| `01-DECISIONS.md`                      | Les règles appliquées et les écarts avec l'existant         |
| `02-SCENARIOS.md`                      | La semaine, moment par moment                               |
| `03-FRICTIONS.md`                      | Analyse critique                                            |
| `04-DEPENDANCES.md`                    | Ce qu'il faudrait pour intégrer                             |
| `05-FICHE-TERRAIN.md`                  | Essai de dix minutes, cinq restaurateurs                    |
| `06-PREUVE-F1.md`                      | Avant et après les corrections F.1                          |
| `index.html`, `app.mjs`, `creations.*` | Écran du restaurateur                                       |
| `banc.*`                               | Banc de simulation                                          |
| `noyau/`                               | Mémoire, décisions, textes, semaine                         |
| `moteurs/`                             | Arbitre et brouillons du dépôt, assemblés sans réécriture   |
| `captures/`                            | Ordinateur, tablette, 390 px et 375 px                      |

## Tests

    node --test docs/studio/integrated-experience/tests/*.test.mjs
    node docs/studio/integrated-experience/tests/experience.e2e.cjs

Le second demande Playwright et Chromium. `CAPTURES=1` refait les captures.
Le prototype dépend de `docs/studio/photography/`, à côté de ce dossier.
