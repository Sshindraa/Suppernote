# 18 — Architecture technique (proposition)

Aucun fichier applicatif modifié. Aucune migration écrite.

## L'existant vérifié

| Élément                                                      | État                                                                                         |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `RestaurantImage` (`packages/database/prisma/schema.prisma`) | `url, alt, isCover, position, createdAt` : **ni droits, ni provenance, ni plat, ni version** |
| `POST /restaurants/:id/images`                               | reçoit une URL ; pas d'envoi ni de traitement de fichier                                     |
| Plats et carte                                               | pas d'entité : le menu est du texte dans `practicalInfo`                                     |
| Studio (`apps/dashboard/src/features/studio/creative.ts`)    | visuels de démo avec maison, plats et droits e-mail/affiche ; repli sur le texte             |
| `apps/ios`                                                   | application presque vide                                                                     |

## Composants

```
téléphone (web)                         serveur
 prise de vue ─ mesures ─ correction ─▶ réception (URL signée) ─▶ original immuable + dérivés
 recadrage                              registre d'images (droits, origine, journal)
                                        moteur de décision (fonction pure)
                                        composition Studio (existant)
                                        ┆ adaptateur fournisseur — fermé, derrière un drapeau
```

## Données, en ajout seulement

- `PhotoAsset` : les champs de [12](12-PHOTOGRAPHIC-MEMORY.md). `RestaurantImage` reste ; une image n'entre dans Studio que par un `PhotoAsset`.
- `AssetRight(asset_id, support, status, holder, credit, expires_at, declared_by, declared_at)`.
- `AssetUse(asset_id, campaign_id, support, used_at)`.
- Plat : en V1, une **référence stable et une version** saisies avec l'invitation (`dish_key`, `dish_version`). Une vraie entité carte est un autre chantier.
- Bible de maison : document versionné par restaurant.

## Règles de construction

- Original jamais écrasé ; dérivés reproductibles depuis le journal.
- Métadonnées de provenance conservées à chaque traitement ; géolocalisation retirée des versions publiées. Tester : les bibliothèques retirent les métadonnées par défaut.
- Moteur de décision côté serveur, sans appel réseau, versionné ; la version est gardée avec la campagne.
- Isolation stricte par restaurant (clé de stockage et requêtes) ; contrôles serveur détaillés en [04](04-IMAGE-DECISION-ENGINE.md).
- Fournisseur derrière une interface : `estimate(spec)`, `transform(spec, inputs, idempotencyKey)`, `status(id)`, `delete(id)`. Tâches asynchrones, webhooks vérifiés et dédupliqués, plafond de dépense par restaurant et global, effacement chez le fournisseur après rapatriement.
- Tout échec d'image laisse une campagne complète en texte.

## Réutiliser le prototype

`photo-core.js` et `decide.mjs` sont des références de comportement, pas du code de production : à réécrire dans le style du dépôt avec tests sur de vraies photos.
