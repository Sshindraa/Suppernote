# Recette : une invitation que le restaurant signerait

Parcours réel : **Marketing → Annoncer un plat** (`/dashboard/marketing/announce`).
Tout est fictif : trois maisons, une fausse API en mémoire, aucun fournisseur, aucun envoi.

- [planche.jpg](planche.jpg) : la comparaison avant et après ([planche.html](planche.html), la même en page).
- [RESULTATS.md](RESULTATS.md) : ce qui marche, ce qui manque, ce que des restaurateurs doivent juger.
- `captures/avant` (version `dd261b79`) et `captures/apres` : 375, 390, 820 et 1440 px.
  Les captures avec photographie (`*-photo.jpg`) restent en local, ignorées par Git.

## Essayer soi-même

Depuis la racine de ce dossier de travail, après `pnpm install` :

```bash
pnpm --filter @suppernote/shared build
```

```bash
node docs/studio/recette-invitation-maison/fausse-api.mjs
```

Dans un second terminal, le dashboard en mode démo : aucun compte, et jamais la vraie API
(ses files et ses clés sont réelles).

```bash
cd apps/dashboard && API_URL=http://127.0.0.1:4197 NEXT_PUBLIC_DEMO_RESTAURANT_ID=maison-d-essai NEXT_PUBLIC_DEMO_STAGING=true pnpm exec next dev -p 3197 -H 127.0.0.1
```

Ouvrir <http://127.0.0.1:3197/dashboard/marketing/announce>, puis :

1. Choisir « Joue de porc braisée, purée de céleri », jeudi, Midi. Lire l'invitation.
2. Ouvrir <http://127.0.0.1:4197/essai?prix=18> dans un autre onglet, revenir, enregistrer : l'écart
   17 € / 18 € s'affiche et rien n'est enregistré avant votre réponse.
3. Choisir une photo, puis « Changer de plat » : la photo reste avec le premier plat.
4. Changer de maison : `/essai?maison=nocturne` ou `comptoir`, puis recharger la page.
5. Voir ce que la page a demandé : <http://127.0.0.1:4197/journal>. Tout remettre : `/essai?raz=1`.

## Rejouer les contrôles

```bash
node docs/studio/recette-invitation-maison/controles.mjs
```

```bash
node docs/studio/recette-invitation-maison/gestes.mjs
```

```bash
node docs/studio/recette-invitation-maison/captures.mjs apres
```

Si le navigateur de Playwright n'est pas installé, donner le chemin d'un Chromium :
`CHROMIUM=/chemin/vers/chromium node …`. Pour mesurer une autre version : `DASH=http://127.0.0.1:3198`.
