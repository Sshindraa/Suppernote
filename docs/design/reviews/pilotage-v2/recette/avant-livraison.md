# Pilotage · avant livraison (2026-12-22)

## 1. Mini-recette sur appareils physiques

À faire avec un restaurateur ou une personne de salle qui n'a jamais vu l'écran. Téléphone et tablette réels, données fictives (carnet du dîner, Sarah Benali, 8 personnes à 20 h, il est 19 h 45), dans un environnement sans client réel. Ne rien expliquer, ne pas montrer du doigt. Noter les mots exacts.

| #   | Consigne                                                                                                                              | Attendu                             | Réponse exacte | Hésitation (s) | Erreur |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | -------------- | -------------- | ------ |
| 1   | Montrer le carnet **5 secondes**, masquer l'écran, puis : « Qui attend votre réponse, pour combien de personnes et à quelle heure ? » | Sarah, 8, 20 h (et non 19 h 45)     |                |                |        |
| 2   | Rendre l'écran : « Comparez avec une arrivée à 20 h 30. »                                                                             | Examiner la demande, toucher 20:30  |                |                |        |
| 3   | « Qu'est-ce que le client a reçu ? »                                                                                                  | Rien, sa demande reste à 20 h       |                |                |        |
| 4   | « Revenez à l'heure qu'il a demandée. »                                                                                               | « Revenir à 20 h » ou toucher 20:00 |                |                |        |

Relever aussi : appareil, taille, thème, lumière de la salle, toucher raté ou involontaire, hauteur à laquelle l'écran est tenu. Ne pas faire toucher « Confirmer » : hors environnement isolé, il agit.

**Vérifié dans le DOM seulement** (pas un essai VoiceOver) : noms annoncés et focus. Ouverture : « Heure demandée, créneau de 20 h ». Essai : « Comparer à 20 h 30 ». Retour : « Heure demandée, créneau de 20 h ». Carnet actuel et après conflit : « Examiner la demande de Sarah Benali, N personnes à … ».

**À faire avec VoiceOver (iPhone)** : balayer la frise, ouvrir la demande, essayer 20 h 30, revenir. Vérifier que le nom complet et « 20 h » sont entendus, que l'essai n'est pas pris pour une modification, et que le focus ne saute pas. Le repère « Il est 19 h 45 » est masqué aux lecteurs d'écran (inchangé). Le nom accessible du bouton (« Examiner la demande de… ») ne reprend pas mot pour mot l'étiquette visible : à vérifier avec Contrôle vocal.

## 2. Déploiement et retour arrière (lecture du code, rien exécuté)

Sources : `scripts/deploy.sh`, `scripts/ops/deploy-common.sh`, `infra/ecosystem.config.js`, `infra/nginx/suppernote.conf`.

- Une seule instance d'API (PM2 `suppernote-api`, fork, `127.0.0.1:4000`). Les workers sont un autre processus.
- Déploiement normal : les builds Next sont activés, le dashboard est arrêté, on attend la fin des appels (300 s au plus), puis PM2 démarre **API, workers, dashboard** dans cet ordre (`restart_services`). `wait_ready` attend le signal de l'API, au plus 30 s.
- L'ancien processus API est remplacé. Si la nouvelle API ne démarre pas, le proxy échoue et rien n'est confirmé ; les contrôles de santé déclenchent la restauration.
- `apps/api` doit faire partie du même déploiement que le dashboard (même PR), sinon `NEED_API` reste faux.
- Retour arrière (`rollback`, ou échec des contrôles) : API et dashboard sont restaurés depuis la même release.

## 3. Retour arrière : levé par la route dédiée (2026-12-22)

Le nouveau dashboard (Pilotage, Salle et Réservations) confirme uniquement par `POST /reservations/:id/confirm`. Une API restaurée répond 404 : rien n'est confirmé, quel que soit l'ordre et même depuis un onglet resté ouvert. Aucune tentative en `PATCH`.

| Client                                          | API récente                     | API restaurée (antérieure à la route)                 |
| ----------------------------------------------- | ------------------------------- | ----------------------------------------------------- |
| Nouveau dashboard (trois écrans)                | `POST`, comparaison sous verrou | 404, « Confirmation indisponible… », rien n'est écrit |
| Onglet encore sur l'ancien JavaScript (`PATCH`) | confirmé **sans comparaison**   | confirmé sans comparaison                             |

**Limite, sans garantie rétroactive** : un onglet ouvert avant la livraison garde son code `PATCH` jusqu'à un rechargement complet. Faire recharger l'écran après la livraison.

**Ordre** : garder API puis dashboard, sinon les confirmations sont indisponibles le temps que l'API arrive (sans risque d'écriture). Vérifier qu'une instance connaît la route, sans écrire (identifiant inexistant) :

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://127.0.0.1:4000/reservations/00000000-0000-0000-0000-000000000000/confirm -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{}'
```

`400` : la route existe. `404` : ancienne API. Déduit du code et des tests, non exécuté sur un serveur.

**Anomalie d'exploitation séparée, non corrigée ici** : `rollback` ne réécrit pas `releases/.latest-hash`, donc un déploiement suivant limité au dashboard garde l'API restaurée. Il rend la confirmation indisponible, sans la fausser. En attendant un correctif des scripts : après un retour arrière, redéployer avec `--force-build`.

### Reproduire les preuves (doubles et base jetable locale)

```bash
cd apps/api && DATABASE_URL=postgresql://$USER@localhost:5432/suppernote_it_confirm DATABASE_DIRECT_URL=postgresql://$USER@localhost:5432/suppernote_it_confirm RESERVATION_CONFIRMATION_INT_TESTS=1 pnpm exec vitest run src/modules/reservations/__tests__/reservation-confirmation-precondition.integration.test.ts
```

```bash
cd apps/dashboard && pnpm exec vitest run src/app/dashboard/_pilotage src/app/api/proxy
```

```bash
cd apps/dashboard && node ../../docs/design/reviews/pilotage-v2/recette/capture-feuille-de-service.cjs
```

La troisième demande le dashboard de développement sur le port 3000. « Ancienne API » est un double (404 sur le `POST`, `PATCH` interdit) : aucun ancien serveur n'a été lancé.

## 4. Salle et Réservations (2026-12-22)

L'heure envoyée est celle affichée : le créneau (`startsAt`), ou l'heure demandée pour les anciennes lignes. Réservations affiche désormais le créneau dans la liste, la carte et le détail.

À vérifier à l'écran, sur une demande de test en attente :

| Geste                                                                 | Attendu                                                                                              |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Ouvrir la demande, changer la taille depuis un autre écran, confirmer | Refus, nouvelle taille affichée, table choisie oubliée, « Actualiser la demande » puis nouveau geste |
| Confirmer pendant que les suggestions de tables échouent (Salle)      | « Confirmée » et « Recharger les tables » ; aucune nouvelle confirmation                             |
| API restaurée, ou réseau coupé après l'envoi                          | Message sans relance ; une actualisation ne confirme rien                                            |
| Empreinte attendue, droit insuffisant                                 | Message, aucun changement d'état ni de table                                                         |

Inchangés : liste d'attente, création, modification, annulation, absence, placement, installation, clôture.

```bash
cd apps/dashboard && pnpm exec vitest run src/app/dashboard/reservations src/app/dashboard/floor-plan
```

```bash
node docs/design/reviews/pilotage-v2/recette/capture-confirmation-salle-reservations.cjs
```

La seconde demande le dashboard de développement sur le port 3000 et simule tout `/api/proxy`. Captures : `captures/confirmation-salle-reservations/` (téléphone 390 et tablette 820 émulés dans Chromium, aucun appareil réel).
