# 06 — Higgsfield

Lu le 22 décembre 2026 aux sources officielles. **Aucun appel de génération, aucun crédit, aucune donnée envoyée.** Complète `docs/studio/06-HIGGSFIELD.md`.

Trois choses à ne pas confondre : le **site grand public** (abonnements), le **connecteur MCP** (outils pour un assistant), l'**API** (`api.higgsfield.ai`) qui seule concerne Suppernote. Un modèle visible dans le connecteur n'est pas la preuve qu'il est offert par l'API. Les tarifs d'abonnement ne disent rien du tarif API.

## L'API

| Sujet                  | Ce que dit la documentation                                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentification       | `Authorization: Key ID:SECRET`                                                                                                                     |
| Exécution              | asynchrone : identifiant de demande, statut, annulation (seulement en file d'attente)                                                              |
| Webhooks               | signés (Standard Webhooks), réponse attendue en moins de 10 s, relances 2 h, doublons possibles                                                    |
| Idempotence            | en-tête `Idempotency-Key`, erreur 422 si réutilisé avec d'autres paramètres                                                                        |
| Échecs                 | `failed` et `nsfw` non facturés ou remboursés                                                                                                      |
| Coût                   | un point d'estimation fait foi                                                                                                                     |
| Envoi d'images         | URL signée d'une heure puis `PUT` ; JPEG, PNG, WebP, GIF ; taille maximale **inconnue**                                                            |
| Conservation           | entrées et sorties 7 jours par défaut, minimum réglable 1 h ; `DELETE /requests/{id}` efface fichiers, prompt et paramètres (la facturation reste) |
| Modèles tiers          | suivent la politique de données de leur éditeur                                                                                                    |
| Simultanéité           | 2 par défaut ; 10, 20, 40 selon les fonds versés sur 28 jours (25 $, 100 $, 1 000 $)                                                               |
| Solde                  | expire après un an, non remboursable                                                                                                               |
| Latence, disponibilité | non mesurées ; pas d'engagement de service                                                                                                         |

Sources : [documentation](https://docs.higgsfield.ai/docs) (facturation et conservation, webhooks, erreurs, limites, entraînement, FAQ). La spécification OpenAPI ne liste qu'une partie des modèles d'image : elle est en retard sur la page des tarifs.

## Modèles d'image et prix publiés

[Page des tarifs](https://open.higgsfield.ai/pricing?tab=images), prix « à partir de » en dollars.

| Modèle                                | Prix                  | Édition d'une image existante  |
| ------------------------------------- | --------------------- | ------------------------------ |
| Soul 2                                | 0,003                 | image vers image               |
| Marketing Studio Image                | 0,013 (au jeton)      | oui, jusqu'à 16 images jointes |
| Z-Image Turbo                         | 0,015                 | non vérifié                    |
| Muse Image 2.0                        | 0,020                 | oui                            |
| Ideogram 4.0                          | 0,030                 | non vérifié                    |
| Recraft 4.1                           | 0,035                 | non vérifié                    |
| Grok Imagine 2.0, Qwen Image 3        | 0,040                 | oui pour Qwen                  |
| Seedream 5.0 Pro                      | 0,054                 | oui                            |
| Kling Image 4.0                       | 0,063                 | oui, jusqu'à 8K                |
| Ads Studio / Soul Standard            | 0,084 / 0,094 à 0,188 | —                              |
| Soul ID (entraînement d'une identité) | 2,50                  | —                              |

**Marketing Studio est facturé au jeton** (image en entrée 8 $ et en sortie 30 $ par million) : de 0,013 $ en petite qualité à 0,72 $ en 4K. Le blog Higgsfield annonce encore 0,0059 $, ce qui contredit la page des tarifs : se fier à l'estimation de l'API. La grille ressemble à celle de GPT Image d'OpenAI (déduction, non confirmée).

**Édition localisée** : aucun paramètre de masque documenté sur les modèles d'API consultés. Sans masque, rien ne garantit que le plat reste intact quand on demande de changer le fond.

**Préservation des références, cohérence multi-images** : annoncées, **non mesurées**. **Recadrage et extension** : par édition ou format de sortie ; comportement non testé.

## Conditions qui engagent

[Conditions de l'API](https://open.higgsfield.ai/terms-of-service), mises à jour le 2/09/2026.

- Pas de revendication de propriété sur les sorties ; usage commercial permis.
- Pas de revente de l'API seule : l'accès des clients passe par une application qui ajoute de la valeur.
- **Entraînement sur les entrées et les sorties par défaut.** Refus possible dans les réglages (jusqu'à 10 jours ouvrés). La page entreprise laisse entendre que le refus ne couvre pas tout de la même façon : **à clarifier par écrit**.
- Interdiction de retirer filigranes et marques de provenance.
- Divulgation de l'IA quand la loi l'exige ; indemnisation à la charge du client.
- Droit californien, arbitrage à San Francisco. Conservation nulle réservée aux contrats entreprise.
- RGPD non mentionné sur la page ; accord de sous-traitance cité mais **non obtenu** ; lieu des traitements **inconnu**.

## Risque fournisseur

Début 2026, une polémique publique et une suspension de compte X ont été rapportées par la presse spécialisée ([PiunikaWeb](https://piunikaweb.com/2026/02/11/higgsfield-ai-ceo-speaks-up-after-x-account-suspension-negative-pr/), source secondaire). Société jeune, catalogue et prix mouvants.

## Verdict

- **V1 : inutile.** La V1 recommandée ne génère rien.
- **Candidat ensuite**, pour une illustration non photographique ou l'extension d'un fond, derrière un adaptateur remplaçable.
- **Avant tout essai payant** : refus d'entraînement écrit, accord de sous-traitance, lieu de traitement, budget accepté par Hamza.
- Aucun résultat mesuré ne justifie de le préférer aux autres aujourd'hui. Il n'en existe aucun contre lui non plus.
