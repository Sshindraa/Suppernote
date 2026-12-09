# Fiche de suivi d'un restaurant pilote (7 jours)

Une copie par restaurant, à enregistrer dans `docs/release/evidence/pilote-<restaurant>-<date>.md`.
Elle sert de preuve pour les portes `P1_ESSENTIAL` et `PILOTS` de `product-gates.json`.
Critères repris du plan de lancement (`docs/audits/2026-09-06-launch-plan.md`, phases 7 et 8).
Pas de données personnelles de clients du restaurant dans cette fiche : des nombres, pas des noms.

## 1. Le restaurant

|                                                  |     |
| ------------------------------------------------ | --- |
| Restaurant                                       |     |
| Interlocuteur (rôle)                             |     |
| Formule et prix pilote                           |     |
| Date de début (J0)                               |     |
| Canal pour joindre Hamza en cas de problème      |     |
| Accord écrit du restaurant pour le pilote (date) |     |

## 2. Mise en route (J0)

- [ ] Compte créé, inscription terminée (téléphone et réservation en ligne, les deux).
- [ ] Horaires, tables et plan de salle remplis avec le restaurant.
- [ ] Renvoi d'appel vérifié avec « Vérifier ma ligne ».
- [ ] Un appel test à Léa qui crée une vraie réservation, puis confirmation reçue par SMS.
- [ ] Une réservation test sur la page en ligne, puis confirmation reçue.
- [ ] Le restaurant sait où voir ses réservations (carnet) et comment joindre le support.
- [ ] Page du restaurant publiée.

## 3. Suivi jour par jour

Remplir J1, J3 et J7 au minimum. Sources : rapport du soir (e-mail), `/admin/onboarding`,
`/admin/health`, rapport d'appel, `apps/api/scripts/voice-listen/listen-call.sh` pour réécouter.

| Jour | Appels reçus | Réservations Léa | Réservations en ligne | Corrections faites par le restaurant | SMS en échec | Incidents | Retour du restaurant |
| ---- | ------------ | ---------------- | --------------------- | ------------------------------------ | ------------ | --------- | -------------------- |
| J1   |              |                  |                       |                                      |              |           |                      |
| J2   |              |                  |                       |                                      |              |           |                      |
| J3   |              |                  |                       |                                      |              |           |                      |
| J4   |              |                  |                       |                                      |              |           |                      |
| J5   |              |                  |                       |                                      |              |           |                      |
| J6   |              |                  |                       |                                      |              |           |                      |
| J7   |              |                  |                       |                                      |              |           |                      |

Chaque jour aussi : vérifier 3 réservations au hasard contre ce que le restaurant a réellement eu.

## 4. Arrêt immédiat si

- données d'un autre restaurant visibles ;
- réservation perdue ou en double ;
- formule accordée sans paiement ;
- alerte attendue jamais reçue.

À revoir (sans arrêter) si : plus de 5 % de SMS en échec, plus de 5 % des appels bloqués
par un problème de voix, une file en échec plus de 15 minutes, ou support pas joignable dans la journée.

## 5. Incidents

| Date | Ce qui s'est passé | Gravité (bloquant / gênant) | Correction | PR  |
| ---- | ------------------ | --------------------------- | ---------- | --- |
|      |                    |                             |            |     |

## 6. Décision à J7

- [ ] 7 jours sans incident bloquant.
- [ ] Aucune donnée mélangée avec un autre restaurant.
- [ ] Échantillon de réservations vérifié chaque jour.
- [ ] SMS de confirmation livrés.

Décision : GO / NO-GO / prolonger de \_\_\_ jours

Signé par Hamza, le \_**\_ — Accord du restaurant, le \_\_**
