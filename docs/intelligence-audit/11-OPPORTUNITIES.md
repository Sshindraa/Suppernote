# 11 — Opportunités inexploitées — Top 15

> Format : « Nous disposons déjà de X. En ajoutant Y, nous pourrions permettre Z. »
> Cotation (1–5, 5 = meilleur) : Valeur (V), Fréquence (F), Différenciation (D), Effort (E, 5 = très faible effort), Risque (R, 5 = faible risque), Dépendances (P, 5 = peu de dépendances), Fiabilité des données (Fd), Réutilisation (Ré).

| #   | Opportunité                                                        | V   | F   | D   | E   | R   | P   | Fd  | Ré  | Score |
| --- | ------------------------------------------------------------------ | --- | --- | --- | --- | --- | --- | --- | --- | ----- |
| 1   | Centre de décisions V1 (agrégation)                                | 5   | 5   | 5   | 4   | 4   | 4   | 4   | 5   | 36    |
| 2   | Récupération de créneau après annulation                           | 5   | 4   | 4   | 3   | 4   | 4   | 4   | 4   | 32    |
| 3   | Combinaisons de tables                                             | 4   | 4   | 4   | 3   | 4   | 3   | 5   | 5   | 32    |
| 4   | Carte « Ce soir » et brief hors du panneau Companion               | 5   | 5   | 4   | 5   | 5   | 5   | 4   | 5   | 38    |
| 5   | File de validation des préférences suggérées par la voix           | 4   | 3   | 5   | 5   | 4   | 4   | 4   | 5   | 34    |
| 6   | Télémétrie Copilot dans la boucle de décision                      | 4   | 4   | 4   | 4   | 5   | 4   | 4   | 5   | 34    |
| 7   | Simulation de fermeture de zone                                    | 4   | 3   | 4   | 3   | 4   | 4   | 5   | 5   | 32    |
| 8   | Contexte d'écran + premières actions encadrées pour Companion      | 5   | 4   | 5   | 3   | 3   | 3   | 4   | 4   | 31    |
| 9   | Demandes d'appels enrichies (client, priorité, rappel)             | 4   | 4   | 3   | 4   | 5   | 5   | 4   | 5   | 34    |
| 10  | Briefing du lendemain enrichi et partageable                       | 3   | 5   | 3   | 4   | 5   | 5   | 4   | 5   | 34    |
| 11  | Journal d'actions lisible (audit + télémétrie + campagnes)         | 4   | 3   | 4   | 3   | 5   | 4   | 4   | 5   | 32    |
| 12  | Remplissage de service : activer un pilote mesuré par témoin       | 5   | 3   | 5   | 3   | 3   | 3   | 3   | 5   | 30    |
| 13  | Exposition de la simulation de placement dans la fiche réservation | 4   | 4   | 3   | 5   | 5   | 5   | 5   | 5   | 36    |
| 14  | Risque de no-show par réservation (règle explicable)               | 4   | 4   | 4   | 3   | 3   | 3   | 3   | 4   | 28    |
| 15  | Attribution Connect/QR reliée aux services à remplir               | 3   | 3   | 3   | 4   | 4   | 4   | 3   | 4   | 28    |

## Détail des 15 opportunités

### 1. Centre de décisions V1

**Nous disposons déjà** des recommandations Service Copilot (horodatées, expirantes, télémétrées), des messages d'appels PENDING, des tâches de récupération réputation, des campagnes prêtes, des réservations PENDING et des audits.
**En ajoutant** un service d'agrégation normalisé (`GET /decisions`) + un panneau « À traiter » dans Pilotage et Companion, avec liens profonds vers les actions existantes,
**nous pourrions permettre** au restaurateur de traiter en un seul endroit ce qui mérite son attention, sans multiplier les pages. C'est le meilleur rapport valeur/effort/réutilisation de l'audit. Voir `06-DECISION-CENTER.md`.

### 2. Récupération de créneau après annulation

**Nous disposons déjà** de l'audit `reservation_cancelled`, du moteur de disponibilité, des entrées de liste d'attente avec compatibilité (`TableAllocationService.suggest`), des jobs de notification et des campagnes.
**En ajoutant** une règle « annulation d'un groupe ≥ N à moins de X h → lister les entrées d'attente compatibles et préparer un message/brouillon »,
**nous pourrions permettre** de récupérer des couverts le soir même, ce que le Copilot ne fait aujourd'hui que dans une fenêtre de 30 min.

### 3. Combinaisons de tables

**Nous disposons déjà** du modèle `TableCombination` + CRUD et d'un moteur de disponibilité/allocation lisible.
**En ajoutant** la contrainte de combinaison dans `hasSeatFor`/`loadSeatingTables`/`suggest` et un scénario dans `ServiceCopilotSimulationService`,
**nous pourrions permettre** de répondre à « 12 personnes vendredi » avec une proposition réelle au lieu d'un refus.

### 4. Carte « Ce soir » hors du panneau Companion

**Nous disposons déjà** de `computeTonight` (couverts, habituels, demandes spéciales, attente, watch/attention) et du résumé IA ancré.
**En ajoutant** son affichage dans Pilotage (et pour les rôles STAFF en version sans noms/chiffres sensibles) et un déclencheur « ouvrir le brief »,
**nous pourrions permettre** à tout l'encadrement de voir le service du soir sans ouvrir Companion, aujourd'hui masqué et caché dans l'état vide.

### 5. File de validation des préférences vocales suggérées

**Nous disposons déjà** de l'extraction `crm-voice-suggestions`, des préférences `source=VOICE_SUGGESTION` avec TTL et de la règle « jamais utilisée avant confirmation ».
**En ajoutant** une file « Préférences à confirmer » (client, valeur, appel source, confirmer/refuser),
**nous pourrions permettre** à l'équipe de transformer des suggestions utiles en mémoire client fiable sans fouiller chaque fiche.

### 6. Télémétrie Copilot dans la boucle de décision

**Nous disposons déjà** des occurrences (observées, ouvertes, appliquées, ignorées, expirées, en conflit, annulées) et de la page `/dashboard/copilot/quality`.
**En ajoutant** un résumé hebdomadaire dans Pilotage (taux d'application par type de règle, recommandations ignorées à revoir) et un lien vers les recommandations concernées,
**nous pourrions permettre** d'améliorer les seuils (15/30 min, etc.) à partir de données réelles d'acceptation, aujourd'hui invisibles hors page dédiée.

### 7. Simulation de fermeture de zone

**Nous disposons déjà** des sections/tables, des réservations affectées, de `suggest(excludeTableIds)` et du moteur de disponibilité.
**En ajoutant** un paramètre `excludeSectionIds` (ou un filtre de tables) et un écran « simuler la fermeture de la terrasse » listant les réservations impactées et des tables alternatives,
**nous pourrions permettre** de replanifier une terrasse fermée sans écrire dans la base avant confirmation.

### 8. Contexte d'écran et actions encadrées pour Companion

**Nous disposons déjà** de l'ancrage, des outils de lecture et du modèle d'action Service Copilot (jeton, confirmation, idempotence, télémétrie).
**En ajoutant** le passage du contexte (page, réservation, période) dans `POST /companion/chat` et 2–3 outils d'action (« marquer ce message traité », « appliquer ce plan de retard », « préparer cette campagne »),
**nous pourrions permettre** à Companion de passer d'analyste à assistant de travail. À faire après le centre de décisions.

### 9. Demandes d'appels enrichies

**Nous disposons déjà** de `Message` PENDING/DONE, de l'appariement client par téléphone (`loadUniqueClientsByPhone`), de la fiche client et de l'historique d'appels.
**En ajoutant** priorité/échéance, bouton d'appel (tel:), note de traitement et lien vers la fiche client dans le panneau Demandes,
**nous pourrions permettre** de traiter les demandes sans quitter la page et de garder une trace de l'issue.

### 10. Briefing du lendemain enrichi

**Nous disposons déjà** du briefing du jour (compteurs, badges de fiche de service, réservations à venir).
**En ajoutant** la date J+1/J+7, les groupes, les demandes spéciales (texte), la liste d'attente, les contraintes de tables/serveurs et un partage/impression,
**nous pourrions permettre** un vrai briefing de service partagé avec l'équipe, sans nouvelle page.

### 11. Journal d'actions lisible

**Nous disposons déjà** de l'audit réservation, de la télémétrie Copilot, des statuts de campagne, des audits de tâches et des traces de paiement.
**En ajoutant** une vue chronologique « ce qui s'est passé » (qui, quoi, quand, résultat) par restaurant et par jour,
**nous pourrions permettre** de répondre à « pourquoi cette réservation a-t-elle changé ? » et de fonder l'historique des décisions.

### 12. Remplissage de service : pilote mesuré

**Nous disposons déjà** de la chaîne complète (suggestion → aperçu → brouillon → campagne → envoi → rapport avec témoin 30 %).
**En ajoutant** un pilote sur quelques restaurants, avec `MARKETING_SENDS_ENABLED`, budget et critères d'arrêt,
**nous pourrions permettre** de valider (ou d'ajuster) les probabilités de palier posées à la main et de mesurer l'effet réel par le témoin.

### 13. Simulation de placement dans la fiche réservation

**Nous disposons déjà** de `/service-copilot/simulate` (3 scénarios, prochain créneau) et de la création préremplie.
**En ajoutant** un panneau « Voir les possibilités » dans la fiche réservation (et le widget pour les groupes),
**nous pourrions permettre** de répondre « et sinon ? » au moment de prendre la réservation, sans changer de page.

### 14. Risque de no-show par réservation

**Nous disposons déjà** du nombre de no-shows 365 j, de `confirmationStatus`, de la politique no-show et du badge « risque d'absence » (≥1 no-show).
**En ajoutant** un indicateur explicable par réservation (ex. no-show passé **et** non confirmée à J-1) et une action « appeler/relancer »,
**nous pourrions permettre** de cibler les confirmations là où elles servent, sans modèle opaque. Attention à ne pas présenter comme une prédiction.

### 15. Attribution Connect/QR reliée aux décisions

**Nous disposons déjà** des sources `reservation.source`, `qrSupport`, des statistiques Connect/widget et des services à remplir.
**En ajoutant** un lien « ce service a été rempli via QR vitrine / campagne / bouche-à-oreille » et un classement des canaux par service,
**nous pourrions permettre** d'allouer l'effort marketing aux bons canaux. Fiabilité limitée par la petitesse des volumes.

## Hors Top 15 (quick wins à ne pas oublier)

- Filtrer `isTest` dans les stats dashboard et `computeRoi` (fiabilité).
- Centraliser les plages de dates sur le fuseau du restaurant (Pilotage, Companion).
- Exposer le nombre de places restantes par créneau (déjà calculé par le moteur de disponibilité).
- Ajouter `resolvedBy/resolvedAt` sur `Message` (traçabilité des demandes).
- Corriger/retirer le topic outbox `crm` sans consommateur.
- Ajouter un filtre « prix réellement encaissé vs estimé » dans les rapports (clarification, pas nouveau calcul).
- Exposer les suggestions de créneaux carte cadeau (déjà branchées sur la disponibilité) dans le parcours public.
