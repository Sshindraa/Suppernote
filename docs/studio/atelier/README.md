# Atelier Marketing

Banc local de la nouvelle page Marketing : base jetable, restaurant fictif, aucun envoi réel.

```bash
bash docs/studio/atelier/essayer.sh          # sert http://localhost:3111/dashboard/marketing
```

```bash
bash docs/studio/atelier/essayer.sh tests    # vérifications sur une base jetable
bash docs/studio/atelier/essayer.sh mesures  # durées de la lecture
```

La semaine fictive est neuve à chaque démarrage (`semaine.ts`). Pour la remettre à zéro, relancez
`essayer.sh` : l’atelier en cours s’arrête de lui-même.

## Les cinq incohérences de la démonstration

| Constat                                                         | Nature                         | Correction                                                                    |
| --------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------- |
| Soirée des vignerons dite « pas partie » avec 5 messages partis | Défaut métier (lecture Studio) | Titre « partie en partie », détail acceptés / incertains / restants           |
| 12 destinataires au lieu de 7 restants                          | Défaut métier (lecture Studio) | Les personnes déjà ou peut-être servies sortent du compte, comme à la reprise |
| 10 destinataires que la règle des 7 jours écartera              | Défaut métier (prévision)      | `audience.expected` tient compte des envois programmés avant                  |
| Parmentier du samedi soir posé sur un mardi                     | Défaut de données d’essai      | Services placés le jour annoncé                                               |
| Tagliatelles pour le parmentier et la blanquette                | Défaut de données d’essai      | Une seule photo, sur le plat qu’elle montre                                   |

Aussi en données d’essai : « Réserver : Réserver une table », « Se désinscrire : Se désinscrire » et « Bonjour
Invité » venaient du texte et des noms de la recette. La présentation (miniatures illisibles, paragraphes,
empilement de boutons) a été refaite.

Trouvé en plus : le report proposé tombait à 7 jours pile. La règle compte depuis le départ réel, donc un
départ en retard d’une minute écartait tout le public. La proposition ajoute une heure de marge.

## Ce que le prototype demandait au serveur (état initial)

1. **Monter la lecture.** `GET /marketing/studio` lit un bilan par campagne envoyée (une requête chacune) et
   toutes les campagnes en cours : à grouper ou borner.
2. **Corriger un prix** (`POST /marketing/studio/price-correction`, tout ou rien, refus si le montant est
   ambigu). Décision produit à prendre : elle modifie une annonce **programmée** sans la déprogrammer, ce que
   le produit refuse aujourd’hui. Le worker lit le texte avant de réserver la campagne : la route refuse à
   moins de dix minutes du départ, il faudrait une version de contenu vérifiée à l’envoi.
3. **Reporter en une opération.** Aujourd’hui : déprogrammer puis programmer. Si le second appel échoue, la page
   le dit et propose de remettre l’ancienne date ou de réessayer, mais ce rappel ne vit que dans l’onglet.
4. **Mémoriser « Garder ce prix » et « Garder les dates »** : oubliés au rechargement.
5. **Partager un public** : simulé, aucune route.
6. **Vignettes** : `GET /marketing/studio/creations` renvoie la photo entière (jusqu’à 400 Ko par annonce).
7. **Couleurs par annonce** : les données d’essai en donnent une à chaque annonce ; le produit n’a qu’une paire
   de couleurs par maison.
8. **Une affiche comme sur la maquette** (date, prix, dessin du plat) suppose de changer l’e-mail que les
   clients reçoivent. L’aperçu montre l’e-mail tel qu’il est.

## Consolidation (29/12)

Les points « correction sans déprogrammer » et « report en une opération » ci-dessus sont faits côté
serveur : la version relue (`updatedAt`) fait foi, le worker ne réserve que cette version, et le report
est une seule écriture (`/reschedule`, vers plus tard seulement). Voir `corrections.test.ts`,
`essayer.sh mesures`, `contrat-creations.md` et `couverture-marketing.md`.
