# Contrat des créations (proposition, non branchée)

Trois couches, qui ne se connaissent que dans ce sens. La deuxième est celle que Restaurant
Intelligence pourra alimenter ; aucune direction artistique n'est développée ici.

| Couche            | Contenu                                   | Aujourd'hui                             | Qui écrit                                     |
| ----------------- | ----------------------------------------- | --------------------------------------- | --------------------------------------------- |
| 1. Faits          | objet, message, plat, prix, service visé  | `MarketingCampaign`, carte en ligne     | le gérant                                     |
| 2. Représentation | couleurs, forme, titre, jour, photo, logo | `MarketingCampaignVisual`               | composeur ; plus tard l'identité de la maison |
| 3. Rendu          | e-mail final, vignette                    | `composeMarketingEmail`, `Creation.tsx` | calculé, jamais enregistré                    |

```ts
/** Ce que Restaurant Intelligence fournit : une apparence, jamais un fait. */
export type HouseIdentity = {
  shape: 'feuille' | 'enseigne';
  accent: `#${string}`;
  paper: `#${string}`;
  name: string;
  signature: string;
  logo?: string; // data:image/png, 200 000 caractères au plus
  source: { url: string; readAt: string };
  validatedBy: 'gerant'; // rien n'est appliqué sans son accord
};
```

Règles :

- Une identité ne change ni objet, ni message, ni prix, ni date, ni destinataires.
- Elle s'applique aux annonces créées ensuite. Une annonce programmée garde la sienne.
- Écrire la couche 2 d'une annonce existante doit avancer `MarketingCampaign.updatedAt` : le worker
  ne réserve que la version qu'il a lue.
- `headline` et `day` de `house` sont des faits recopiés dans la couche 2 : à sortir de `house` avant
  qu'une identité puisse la remplacer.
