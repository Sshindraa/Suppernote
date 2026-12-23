# Lot E — avancement

| Lot | Contenu                                          | État au 22/12/2026                                                 |
| --- | ------------------------------------------------ | ------------------------------------------------------------------ |
| E.1 | recherche, doctrine                              | fait (01, 02) ; agences et entretiens non couverts                 |
| E.2 | intelligence, décision, maisons, mémoire         | fait (03, 04, 05, 12, houses/) ; moteur testé 13/13                |
| E.3 | Higgsfield et comparaison                        | étude documentaire faite (06, 07) ; aucun essai payant             |
| E.4 | consignes, artifices, fidélité, contrôle, droits | fait (08–11, 14, instructions/) ; avis juridique à demander        |
| E.5 | mobile, expérience                               | prototypes et maquettes faits (13, 15) ; aucun essai sur téléphone |
| E.6 | protocole, coûts                                 | fait (16, 17) ; variantes génératives non produites                |
| E.7 | architecture, feuille de route, synthèse         | fait (00, 18, 19, 20)                                              |

## Demande une dépense ou une personne

- Variantes génératives (C et D de 16) : environ 6 à 65 $ et un accord écrit sur l'entraînement.
- Jugements à l'aveugle : Hamza, puis restaurateurs et public.
- Essais sur iPhone et Android réels.
- Relecture juridique.

## Reprendre

Commencer par 00 puis 20. `node --test experiments/decision/decide.test.mjs` et `node experiments/costs/costs.mjs`.

## E.8 — du plat du jour à l'invitation (22/12/2026)

Fait : moteur e1.1 (maison, identifiants, cadrage, brouillons), galerie équilibrée, parcours téléphone et banc, fiche terrain. 26 tests moteur et 6 tests de contrebalancement.
Reste inconnu : tout essai sur téléphone réel et avec des restaurateurs.
`node --test experiments/decision/decide.test.mjs experiments/galerie-v2/balance.test.mjs`

## E.8 bis — corrections et « photo d'abord » (22/12/2026)

Fait : version gardée = version affichée ; résolution gardée selon les formats ; textes sans répétition ; parcours B (`prototypes/photo-d-abord/`) et comparaison (`prototypes/comparaison.html`).
Reste : avis de Hamza sur A/B, essai sur téléphone réel puis avec des restaurateurs.
Relancer : `node --test experiments/decision/decide.test.mjs experiments/galerie-v2/balance.test.mjs prototypes/tests/propositions.test.mjs` ; avec Playwright, `node prototypes/tests/regressions.e2e.cjs` et `node prototypes/tests/photo-d-abord.e2e.cjs`.
