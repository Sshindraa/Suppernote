# Studio d'une maison : intégration

Module : `packages/shared/src/house-studio/` (sans dépendance, aperçu et envoi avec le même code).
Rien n'est branché. Emplacements relevés sur `claude/studio-page` (`739b02af`, au-dessus de la PR 944),
lue sans la modifier.

## Utilisation

```ts
let house = createHouseProfile({ houseId, timezone, info, look }); // infos avec source et dates
const draft = composeDraft(house, { occasion, facts }, { sendAt }); // { snapshot, suggestedMessage }
house = approveIdentity(house, at); // « C'est nous »
house = remember(house, { lighter: true }, { id, at, by }); // « Toujours » ; forget() annule
const approved = reviewSnapshot(house, draft.snapshot, { by, at, message }); // relecture
composeHouseMail({ house: approved, body, purpose: 'send', template: message, sendAt, ... });
```

« Pour ce message » : `composeDraft(..., { once: { lighter: true } })`, rien n'est retenu.
Changements : `changeLogo`, `changeIdentity` (à réapprouver), `changeMenu` (retire les anciennes
photos de plats). Seules les infos du compte, du restaurateur ou confirmées sont publiées.

## Textes

| Nature                              | Où                        | Règle                                                                   |
| ----------------------------------- | ------------------------- | ----------------------------------------------------------------------- |
| Faits (titre, date, prix, horaires) | `house.facts`             | saisis, contrôlés par leur forme ; la date affichée est calculée        |
| Style                               | mots de la maison         | liste fixe, condition déclarée (`always`, `same-day-evening`)           |
| Texte libre                         | message de la campagne    | de son auteur, relu avant envoi, jamais analysé                         |
| Engagements (offre, disponibilité)  | `house.facts.commitments` | écrits et confirmés par le restaurateur ; Suppernote n'en propose aucun |

La réservation n'apparaît que si la fiche porte une adresse de réservation réelle.

## Contrat `v: 2`

`MarketingCampaignVisual.house` contient : `v`, `occasion`, `identity`, `recipe` (la composition),
`facts`, `booking`, `timezone`, `logo`, `ornament`, `source` (versions de l'identité et de la carte,
préférences, photo), `review`, et `headline`, `accent`, `paper`, `day`, lus par les écrans actuels.
La photo reste dans `photoDataUrl`. Le pied d'e-mail (nom, adresse) reste celui du jour d'envoi.

Validation (`parseHouseSnapshot`) : clé inconnue refusée, blocs et polices en listes fermées,
60 blocs au plus sur 3 niveaux, couleurs `#rrggbb`, marges en longueurs seules, logo et ornement en
PNG `data:` de 200 000 caractères au plus. Toute autre version est refusée.

**Sans `v`, rien ne change** : `houseMailHtml` continue de rendre les campagnes existantes. Une
évolution du rendu ajoute `v: 3` ; le test d'empreinte casse si `v: 2` change.

## Fichiers à modifier

API, dans `apps/api/src/modules/` :

| Fichier                                                               | Changement                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `marketing/marketing-email.ts`                                        | `composeMarketingEmail` : si `hasMailVersion(house)`, rendre par `composeHouseMail` (`purpose` à transmettre) ; `houseSchema` devient l'ancien schéma **ou** `parseDraftSnapshot` (aujourd'hui il efface `v`, `identity`, `recipe` sans erreur) |
| `marketing/marketing.routes.ts`, `recipient-selection.routes.ts`      | même schéma ; le serveur écrit `review` (auteur connecté, `bodyTemplate`) quand le gérant confirme avoir relu                                                                                                                                   |
| `marketing/marketing-campaign.worker.ts` (vers 503)                   | `purpose: 'send'`, `template: campaign.bodyTemplate`, `sendAt: now` ; un refus bloque la campagne avant le premier message, pas message par message                                                                                             |
| `marketing/marketing-campaign.service.ts` (vers 1124)                 | changement de date : `reviseSnapshot` puis nouvelle relecture, au lieu de n'écrire que `day`                                                                                                                                                    |
| `marketing/campaign-resume.service.ts` (vers 39 et 155)               | reprise : `reviseSnapshot` (date, titre), nouvelle relecture ; la relecture copiée ne vaut pas                                                                                                                                                  |
| `marketing-studio/price-correction.ts`                                | **corriger aussi `house`**, sinon l'e-mail garde l'ancien prix (règle 1)                                                                                                                                                                        |
| `marketing/campaign-resume.service.ts` et la liste des motifs d'arrêt | accepter le motif `PHOTO_RIGHTS_WITHDRAWN` (règle 2)                                                                                                                                                                                            |
| `shared/email/index.ts`                                               | ajouter `text` à `SendEmailOptions` : la version texte est aujourd'hui perdue                                                                                                                                                                   |

Tableau de bord, dans `apps/dashboard/src/app/dashboard/marketing/` :

| Fichier                                     | Changement                                                                                                                              |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `announce/page.tsx`, `announce/announce.ts` | `composeDraft` à la place de `houseMail` ; aperçu par `composeHouseMail({ purpose: 'preview', images: 'inline' })` ; case « J'ai relu » |
| `ResumeDialog.tsx`                          | même aperçu (`previewHtml` rendrait mal une `v: 2`)                                                                                     |

`marketing-studio/checks.ts` et `atelier/Creation.tsx` n'ont rien à changer.

## Trois règles à tenir au branchement

Le module est pur : ces règles se font dans les services, chacune dans une transaction.

### 1. Changement de prix

- Message, objet (s'il cite le prix) et `house` s'écrivent **ensemble**, ou rien n'est écrit (prix
  ambigu, campagne modifiée entre-temps).
- `house` passe toujours par `reviseSnapshot`, qui retire la relecture :
  `reviseSnapshot(house, house.facts.price === undefined ? {} : { price })` (`price` est un nombre).
- Un prix écrit dans `facts.lines` se corrige par `reviseSnapshot(..., { lines })`. Dans un engagement
  (`facts.commitments`), il faut un nouveau brouillon confirmé par le restaurateur.
- La nouvelle relecture porte sur le message corrigé. Faite dans le même geste, la programmation reste.
  Sinon la campagne quitte la programmation (`READY`) et le gérant la reprogramme : jamais de campagne
  `SCHEDULED` sans relecture valide.

### 2. Droit d'une photo retiré après validation

- En enregistrant le retrait, passer en `PAUSED`, motif `PHOTO_RIGHTS_WITHDRAWN`, les campagnes
  `READY`, `SCHEDULED` ou `SENDING` dont `house.source.photoId` est cette photo (pour `SENDING`, les
  messages restants).
- **Aucun abandon automatique** : texte, date, audience et messages restent. La reprise est un geste du
  gérant : autre photo autorisée ou aucune, **nouveau brouillon** (`composeDraft`) et nouvelle
  relecture. Ne jamais remplacer le seul `photoDataUrl` en gardant l'ancien `house`.
- Vérifier aussi le droit à la programmation et avant le premier lot : `composeHouseMail` ne connaît pas
  le profil. Cela couvre les brouillons.
- Ce qui est déjà parti ne se rappelle pas.

### 3. Profil propre à chaque restaurant

- L'identité et les préférences permanentes vivent dans un profil par restaurant : table proposée
  `house_profiles` (`restaurant_id` unique, `data` JSON, `revision` entier). `houseId` = `restaurantId`.
- Écriture conditionnelle : `updateMany` sur `{ restaurantId, revision lue }`, `revision + 1`. Zéro
  ligne : `409`, relire, puis rejouer le geste (`remember`, `forget`, ...) sur le profil relu. La
  création repose sur la contrainte d'unicité.
- « C'est nous » envoie la `revision` affichée : on n'approuve pas une identité qu'on n'a pas vue.
- Le navigateur n'envoie jamais le profil, seulement le geste.

**Migration à valider** : sans cette table, la mémoire ne survit pas dans le produit. Reste aussi à
décider où vivent les fichiers photo et leurs droits (aujourd'hui une photo n'existe que dans sa
campagne). Avec le profil enregistré, le serveur devrait composer lui-même (`composeDraft`,
`reviewSnapshot`) et ne plus recevoir `house` du navigateur.

## Limites

- Aucun essai dans Gmail, Outlook ou Apple Mail. À faire avant tout envoi réel.
- La lisibilité du logo sur le papier n'est pas mesurée : à contrôler au dépôt du fichier.
- Trois compositions de départ ; une direction faite à la main remplace `composition`.
- Un texte libre faux part s'il est relu et validé.
