# Identité d'une maison dans « Annoncer un plat »

Moteur pur dans `packages/shared/src/house-studio/` (aperçu et envoi avec le même code). Mémoire et
sources dans `apps/api/src/modules/marketing/house/`. Aucun modèle externe, aucun appel payant.

## Le trajet

1. `GET /marketing/house` : `readHouse` assemble le profil, ce qui est su (avec provenance et
   confiance) et une empreinte de la proposition.
2. Le composeur prévisualise avec `composeAnnouncement` + `composeHouseMail`.
3. Il envoie des faits (`houseDraft`) et l'empreinte, jamais l'identité ni la composition : le serveur
   compose. Empreinte différente : `409 HOUSE_CHANGED`.
4. « Envoyer » ou « Programmer » vaut relecture du message (`review`, écrite par le serveur).
5. Avant le premier message, le worker refuse un habillage non relu, modifié ou dont la date est
   passée (`HOUSE_MAIL_OUTDATED`).

## Ajuster la présentation

Rien n'est demandé à qui veut seulement envoyer. Le bouton « Ajuster la présentation », sous l'objet,
ouvre un panneau avec l'e-mail entier. `suggestCorrections` ne propose que les retouches qui changent
ce rendu-là (« Sans photo » n'existe pas sans photo). Une retouche vaut pour l'annonce ; « Retenir pour
les prochaines » ou « Garder cette présentation pour ma maison » sont les seuls gestes durables.

Le message proposé est la description de la carte, sans phrase d'annonce ajoutée.

## Message libre (fermeture, information)

Une fois l'identité approuvée, `POST /marketing/recipients/draft` habille en `annonce` un e-mail adressé à un groupe (`goal: 'group'`) sans service, photo ni habillage fourni. L'objet fait le titre, le message reste tel quel, aucune date n'est lue dans le texte et le bouton de réservation n'apparaît que si le message porte `{{reservationLink}}`. Réécrire l'objet met le titre à jour ; un objet de plus de 120 caractères ou à personnaliser revient à l'e-mail simple. Un brouillon existant n'est jamais rhabillé.

Ce que ce contrat ne sait pas, faute de donnée envoyée par le composeur :

- distinguer « Écrire un message libre » d'une relance ou d'une occasion sans date adressée à un groupe choisi à la main : elles sont habillées aussi. Pour restreindre, envoyer le type (`kind: 'libre'`) ;
- reprendre le logo : le navigateur le prépare (`houseDraft.logo`), le serveur n'en garde aucun. Envoyer le même PNG avec le message libre ;
- montrer la maison avant le premier enregistrement : l'aperçu du composeur reste l'e-mail simple tant que le brouillon n'est pas créé.

Recette : `bash docs/studio/recette-pilote/rejouer.sh fermeture` (écrit les deux `.eml`).

## Sources et confiance

Saisi ou publié par le restaurateur (**confirmé**), puis annonces envoyées (**approuvé**, seules les
formules sans nom propre), puis site officiel (**à confirmer**), sinon **par défaut**. Le site ne
remplace jamais une donnée confirmée ; seuls une couleur de thème et un nom de police en sortent, les
plateformes (réseaux sociaux, annuaires) sont ignorées, aucune image n'est prise. Relu au plus une fois
par mois, avec la lecture protégée contre les adresses internes (`safe-fetch.ts`).

## Mémoire

Table `house_profiles` (une ligne par établissement, `revision` pour les écritures croisées). Elle
contient les goûts retenus (moins chargé, plus simple, ton retenu, sans photo, composition),
l'apparence gardée par « Garder cette présentation pour ma maison » et le relevé du site. Jamais un prix, une date, un plat ni une
disponibilité : `parsePreferences` refuse toute autre clé. Tout s'oublie (« Oublier », « Revenir à la
proposition »).

## Compositions

Six (`directions.ts`) : carte, enseigne, affiche, lettre, ardoise, vitrine, chacune avec une version
sans photo. L'écriture, le fond, le ton et la longueur des descriptions réduisent le choix ; un tirage
stable sur l'identifiant départage. **Deux maisons proches peuvent donc recevoir la même composition**
(environ une fois sur trois quand rien ne les distingue). « Autre mise en page » passe à la
suivante.

## Contrat `v: 2`

`MarketingCampaignVisual.house` embarque identité, composition et faits : une annonce approuvée garde
son rendu si la maison change. Une correction de prix, de titre ou de service passe par
`reviseSnapshot` ; les mots du gérant ne sont pas réécrits. **Sans `v`, rien ne change** :
`houseMailHtml` rend les campagnes existantes. Après la première mise en production, une évolution du
rendu ajoute `v: 3` (le test d'empreinte casse si `v: 2` change).

## Voir le résultat

```bash
pnpm --filter @suppernote/api exec tsx scripts/render-house-mails.ts /tmp/maisons
```

Cinq maisons fictives et les six compositions, en véritables e-mails, sans base ni envoi.

Mémoire, isolation, écritures croisées, prix et anciennes annonces sur base jetable :
`house.postgres.integration.test.ts` (`AGENTIC_INT_TESTS=1`, base locale).

## Ce qui n'est pas fait

- Aucun essai dans Gmail, Outlook ou Apple Mail : à faire avant tout envoi réel.
- La lisibilité d'un logo sur le papier n'est pas mesurée.
- Aucune intelligence visuelle ou éditoriale : `HouseAdvice` (`house-profile.ts`) en réserve la place,
  après le restaurateur.
- Seule l'annonce d'un plat est habillée ; horaires, congés et formules existent dans le moteur.
- Retrait du droit d'une photo après validation : sans objet tant qu'une photo n'existe que dans sa
  campagne.
