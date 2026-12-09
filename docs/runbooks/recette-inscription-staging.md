# Recette : inscription complète d'un restaurant en staging

But : rejouer, comme un vrai client, tout le parcours d'inscription avant de démarcher.
Durée : environ 45 minutes. Site : `https://staging.suppernote.com` (Clerk et Stripe en mode test).

## Avant de commencer : trois limites du staging (vérifiées le 09/12/2026)

1. **Aucun numéro de téléphone libre** (réserve Telnyx vide, comme en prod). L'étape
   « Mise en service des appels » finira en « ligne en attente ». C'est voulu : on vérifie ce que
   voit un client dans ce cas. Aucun vrai appel à Léa dans cette recette.
2. **Les SMS partent par le compte Brevo de la prod.** Pour ne pas risquer une nouvelle suspension :
   donner **toujours un e-mail** dans les réservations test (une réservation web avec e-mail part
   par e-mail seulement) et **ne pas créer de réservation depuis le carnet** (elle envoie aussi un SMS).
3. **Les e-mails ne partent qu'aux adresses autorisées** (`EMAIL_TEST_ALLOWLIST`). Utiliser
   votre adresse habituelle de test.

## Déroulé

Cocher chaque case, noter ce qui gêne dans la colonne « Remarque » du tableau final.

### 1. Inscription

- [ ] `/pricing` : choisir Pro mensuel. On arrive sur `/register` avec « 14 jours gratuits sans carte ».
- [ ] Créer un compte Clerk de test (nouvelle adresse, par ex. `vous+recette1@…`).
- [ ] Le paiement Stripe test affiche 299 €/mois et 14 jours gratuits, sans demander de carte.

### 2. Les 5 étapes « téléphone »

- [ ] Commençons par votre restaurant : nom « Recette Staging 1 », adresse réelle quelconque.
- [ ] Horaires de réservation : midi et soir, un jour de fermeture.
- [ ] Salle et règles : quelques tables, taille de groupe max.
- [ ] Consignes & démo : la démo d'appel se lance et s'entend.
- [ ] Mise en service des appels : noter **exactement** ce qui s'affiche sans numéro disponible.
      Le client comprend-il quoi faire ? Peut-il continuer ?

### 3. Les étapes « page en ligne »

- [ ] Identité publique, Votre page, Localisation, Cuisine & ambiance : remplir.
- [ ] Règles et diffusion : publier. Noter l'adresse de la page (`/restaurant/<slug>`).
- [ ] On arrive sur le tableau de bord sans blocage.

### 4. Côté admin (compte Hamza)

- [ ] `/dashboard/admin/provisioning` : le restaurant apparaît « Ligne en attente — Aucun numéro libre ».
- [ ] L'alerte « Aucun numéro Suppernote libre » est bien arrivée.

### 5. Une réservation en ligne

- [ ] Ouvrir la page publique du restaurant, réserver pour 2 personnes demain, **avec e-mail**.
- [ ] L'e-mail de confirmation arrive.
- [ ] La réservation apparaît dans le carnet et sur le plan de salle.
- [ ] Depuis le carnet : la déplacer d'une demi-heure, puis l'annuler. Le carnet suit.

### 6. Nettoyage

- [ ] Règles et diffusion : dépublier la page.
- [ ] Laisser le restaurant en staging (aucun outil de suppression ; sans effet sur la prod).
- [ ] L'essai Stripe test s'arrête seul au bout de 14 jours sans carte.

## Ce que cette recette ne couvre pas

Vrai appel à Léa, vrai SMS, attribution d'un numéro : à faire en prod sur Chez Suppernote
(appel « retard » et « Vérifier ma ligne »), et après achat de numéros pour la réserve.

## Résultat

| Étape               | OK / Problème | Remarque |
| ------------------- | ------------- | -------- |
| 1. Inscription      |               |          |
| 2. Étapes téléphone |               |          |
| 3. Page en ligne    |               |          |
| 4. Admin            |               |          |
| 5. Réservation      |               |          |
| 6. Nettoyage        |               |          |

Date : … — Fait par : …
