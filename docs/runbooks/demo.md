# Restaurant de démo « Chez Suppernote »

Remplit le restaurant `chez-suppernote-demo` pour qu'il donne envie dès le premier écran du dashboard.
Script : `packages/database/prisma/seed-demo-showcase.ts`.

## Contenu

- 3 mois d'historique (92 jours) et 2 semaines à venir : environ 1 100 réservations (téléphone, web, assistants IA, équipe).
- 150 clients : 12 VIP avec préférences, 30 habitués, 8 clients souvent absents, 100 occasionnels.
- Carnet plein ce soir et demain (environ 100 couverts par jour), tables attribuées sans chevauchement, deux réservations « à placer ».
- Plan de salle à deux salles : « Grande salle » (10 tables, salle par défaut) et « Véranda » (6 tables).
- Liste d'attente : 4 demandes ce soir, 3 demain soir, et un historique sur 30 jours.
- 2 cartes cadeaux : une neuve (120 €), une entamée lors d'une visite récente (reste 62 € sur 150 €).
- Environ 280 avis (note moyenne autour de 4,3, une partie commentée), avec des tâches de suivi pour les notes basses.
- Environ 800 appels aboutis, dont un par réservation téléphonique.

## Commandes

Prérequis : le restaurant existe (`pnpm db:seed` l'a créé). Le script lit `DATABASE_URL` dans `apps/api/.env`.

**En local** (base sur localhost, hors production) :

```zsh
pnpm db:seed
pnpm --filter @suppernote/database seed:demo-showcase
```

**En staging**, sur le VPS (`apps/api/.env` de staging vise `sokar_staging`) :

```zsh
cd /opt/suppernote-staging
pnpm --filter @suppernote/database seed:demo-showcase --staging
```

Résultat attendu : une ligne `Vitrine Chez Suppernote (…/sokar_staging) : 150 clients, … 2 salles.`

Le carnet « ce soir et demain » est calculé à partir de l'heure d'exécution. En staging, le workflow `Refresh staging demo` relance donc le script chaque matin à 4 h UTC (5 h ou 6 h à Paris). Pour remettre la démo à neuf à la demande :

```zsh
gh workflow run refresh-staging-demo.yml
```

Le script ouvre le restaurant 7 j/7 : il ajoute le dimanche et le lundi (12 h à 22 h) s'ils manquent et conserve les autres horaires.

## Garde-fous

- **Production refusée** : `NODE_ENV=production`, hôte de base distant, ou exécution sur le VPS sans `--staging` (prod et staging y partagent localhost, et la base de prod s'appelle `sokar` comme en local).
- **Staging seulement sur option explicite** : `--staging` exige la base exactement `sokar_staging` ; sans l'option, une base `sokar_staging` est refusée.
- Logique testée dans `prisma/seed-demo-guard.test.ts` (`pnpm --filter @suppernote/database test`).

## Aucun envoi

- Écriture Prisma directe : ni file BullMQ, ni SMS, ni e-mail, ni webhook.
- Numéros dans la plage fictive ARCEP (+33 6 39 98 30 00 à 31 49), e-mails en `@example.com`.
- Réservations à venir déjà confirmées (`confirmationSentAt` rempli) : le rappel J-1 de 17 h ne les prend pas.
- Appels tous aboutis et sans opérateur : le rattrapage de fin d'appel ne les voit pas.
- Cartes cadeaux à 12 mois d'échéance : aucun rappel d'expiration.
- Actions manuelles (promouvoir une demande, créer une réservation) : l'API ignore les numéros et e-mails fictifs (`shared/messaging/fictional-recipient.ts`). Un client ajouté à la main avec un vrai numéro reçoit, lui, les messages.

## Rejouer et retirer

Chaque exécution supprime puis recrée ses propres lignes, sans toucher au reste du restaurant :
réservations `createdByClient = 'seed-demo-showcase'` (avis par cascade), appels `callSid` préfixé `seed-demo-showcase`, liste d'attente `source = 'seed-demo-showcase'`, cartes cadeaux `purchaseReference = 'seed-demo-showcase'`, clients dont le téléphone commence par `+33639983`, plans « Grande salle » et « Véranda ».

Les autres plans du restaurant sont conservés mais perdent `isDefault` au profit de la Grande salle. Le réglage `waitingListEnabled` est activé.

Une réservation modifiée à la main (« Installer », annulation…) est gardée : son journal est en ajout seul et la base refuse de la supprimer. Elle perd seulement sa fiche client et sa table.
