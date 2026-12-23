# 08 — Autopilot : autonomie, automatisations et garde-fous

> Réponse courte : Suppernote possède déjà plusieurs automatisations **bornées** (notifications, réputation, relances, 3 automations marketing) et des actions assistées à un clic (Service Copilot, campagne de remplissage). Il manque un **registre d'automatisations par restaurant**, un **arrêt d'urgence**, des **plafonds de coût par règle** et un **journal d'actions** lisible pour passer d'un niveau à l'autre en confiance.

## 1. Échelle d'autonomie

- **Manuel** : le restaurateur fait l'action.
- **Assisté** : Suppernote détecte et prépare (suggestion, brouillon, simulation) ; validation humaine obligatoire.
- **Automatique** : Suppernote exécute selon une autorisation explicite et des règles définies.

## 2. Matrice par domaine (état réel)

| Domaine                                | Manuel                            | Assisté (existe)                                                             | Automatique (existe)                                                                                  | Niveau recommandé à court terme                                            |
| -------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Prise d'appel / réservation            | Oui (dashboard)                   | Voice: `check_availability`, `create_reservation` (après confirmation orale) | Non (pas de réservation sans confirmation orale)                                                      | Assisté (statut actuel)                                                    |
| Confirmation / rappels                 | Oui                               | —                                                                            | Oui : rappel J-1 17 h (scheduler), confirmation à la création (worker) selon flags/consentement       | Automatique borné (déjà), avec plafond/opt-out                             |
| Annulation / modification              | Oui (dashboard, MCP, SMS réponse) | Voice: non                                                                   | Partielle : réponse SMS entrante (flag), self-service tokenisé                                        | Assisté pour l'équipe ; automatique seulement sur demande client explicite |
| Liste d'attente                        | Oui                               | Copilot `waiting-list-compatible`                                            | Notification après promotion (worker)                                                                 | Automatique borné pour la notification ; promotion sur validation          |
| Placement / table                      | Oui                               | Suggestion best-fit, simulation                                              | Non                                                                                                   | Assisté                                                                    |
| Récupération de créneau (annulation)   | Oui (manuel)                      | Aucune recommandation dédiée                                                 | Non                                                                                                   | **Assisté à construire** (top opportunité)                                 |
| Retard / réorganisation service        | Oui                               | Simulation impact + brouillons + apply/revert                                | Non                                                                                                   | Assisté (statut actuel)                                                    |
| Messages aux clients (retard, attente) | Oui                               | Brouillons (`review-required`)                                               | Non                                                                                                   | Assisté (pas d'envoi auto)                                                 |
| Campagnes                              | Oui                               | Apérçu, segments, brouillon Companion                                        | Oui : automations `AFTER_FIRST_HONORED`, `DORMANT`, `BIRTHDAY` (gated), campagnes planifiées (worker) | Automatique borné si flags + consentement + plafonds                       |
| Remplissage de service                 | Oui                               | Prévision, audience, coût, brouillon, bouton « Préparer »                    | Non (validation requise)                                                                              | Assisté → pilote mesuré par témoin                                         |
| Relances VIP                           | Oui                               | Sélection hebdo, aperçu, validation                                          | Envoi auto **après validation** (campagne)                                                            | Assisté                                                                    |
| Avis / réputation                      | Oui                               | Tâche de récupération                                                        | Demande de feedback J+1 (outbox, e-mail, plafond 10/j, opt-out)                                       | Automatique borné ; réponse = humain                                       |
| Groupes / privatisation                | Oui                               | Simulation placement (sans combinaison)                                      | Non                                                                                                   | Manuel/assisté                                                             |
| Expériences / événements               | Oui                               | Aperçu recette brute à pleine capacité                                       | Expiration des sessions (worker) ; paiement/remboursement auto via Stripe                             | Manuel (flags off)                                                         |
| Publication de contenus / distribution | —                                 | Aperçu Connect, éditeur                                                      | Non (distribution non branchée)                                                                       | Hors périmètre court terme                                                 |
| Reporting                              | Oui                               | Companion, tableau de bord                                                   | Rapport du soir (flag), rapports de campagne                                                          | Automatique borné (existant)                                               |
| Récupération d'appel                   | Oui                               | —                                                                            | Oui : SMS unique après intention non aboutie (claim + jobId)                                          | Automatique borné (existant)                                               |

## 3. Inventaire des automatisations existantes et de leurs garde-fous

| Automatisation                                            | Déclencheur            | Action                               | Configuration / autorisation                                   | Limites / exclusions                                                      | Coût / fréquence         | Doublons / reprise                     | Vérification / historique                | Désactivation          |
| --------------------------------------------------------- | ---------------------- | ------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------ | -------------------------------------- | ---------------------------------------- | ---------------------- |
| Confirmation de réservation (SMS/WhatsApp/e-mail)         | Création / `CONFIRMED` | Envoi message                        | Flags canal, consentement, politique restaurant                | Statuts, téléphone/e-mail                                                 | Usage ledger             | `jobId` + claim ; `unknown` réconcilié | Audit `confirmation_sms_sent`, marqueurs | Flags                  |
| Rappel J-1                                                | Scheduler 17 h         | SMS/WhatsApp                         | Flag, `confirmationStatus`                                     | Réservations du lendemain, canaux                                         | Claim par réservation    | Claim + relecture avant envoi          | Marqueur, réconciliation                 | Flag                   |
| Réponse SMS entrante                                      | Webhook                | Annulation/modification              | Flag `RESERVATION_MANAGEMENT_ENABLED`, secret                  | Token/code, règles délai                                                  | Claim                    | Audit                                  | Audit transition                         | Flag                   |
| Réponse à un appel avec intention non aboutie             | Finalisation d'appel   | SMS avec lien                        | Telnyx, numéro                                                 | Pas de réservation, pas de transfert/message                              | 1 SMS max par appel      | `jobId=recovery_{callLegId}` + claim   | Réconciliation                           | Flag/worker            |
| Notification liste d'attente                              | Promotion d'entrée     | SMS/e-mail                           | Consentement à l'inscription                                   | Entrée `PROMOTED`                                                         | 2 jobs (canaux)          | `jobId` + claim                        | Audit                                    | Flag                   |
| Demande d'avis privé                                      | `HONORED` + 24 h       | E-mail tokenisé                      | Capability `reputation.feedback`, e-mail, opt-out              | Une par client/restaurant/90 j, 10 tentatives/jour, pas de test           | Resend                   | Outbox idempotente + claim             | `ReputationEmailAttempt`, statut         | Capability / opt-out   |
| Relance VIP                                               | Scan lundi 10 h        | Campagne e-mail à valider puis envoi | `reactivation.manage`, consentement e-mail                     | VIP 90–180 j, une relance par absence, ancien SMS bloqué                  | Budget e-mail            | Dispatch/claim campagne                | Campagne + rapport                       | Capability / flags     |
| Automations marketing                                     | Scan horaire           | Création campagne + dispatchs        | Config explicite, capability, `MARKETING_SENDS_ENABLED`        | 3 types, conditions bornées, consentement, suppression, fréquence, budget | Plafond e-mail quotidien | Dédup `(customer, triggerKey)`, claim  | Dispatchs, campagne                      | Désactiver config/flag |
| Campagne planifiée / remplissage                          | Validation humaine     | Envoi par lots                       | Preview, planification, `MARKETING_SENDS_ENABLED`              | Consentement, suppression, fréquence, plafond, pause si service plein     | Budget quotidien         | Claims par message, états Postgres     | `CampaignMessage`, rapport               | Annulation / flag      |
| Expirations (holds, attentes, sessions, grants, feedback) | Schedulers 5/15 min    | `updateMany` conditionnel            | —                                                              | 1 000 lignes/passage                                                      | Faible                   | Relançable                             | Compteurs                                | Worker                 |
| Récupération du délai                                     | Clic humain (assisté)  | Apply/revert                         | Capability Copilot, confirmation                               | Une opération                                                             | —                        | Hash idempotence + verrous             | Audit + télémétrie                       | Pas de flag par règle  |
| Rapport du soir                                           | 23 h                   | E-mail                               | `EVENING_REPORTS_ENABLED`, `EVENING_REPORT_COMMERCIAL_ENABLED` | Restaurants concernés                                                     | —                        | Claim                                  | `UsageEvent`                             | Flag                   |

## 4. Mécanismes présents / absents

| Mécanisme                           | Présent             | Détail                                                                                                                                            |
| ----------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Activation explicite par restaurant | **Partiel**         | Capabilities + configs marketing/automations + `capacitySpecials` ; pas de registre unique « automatisations actives »                            |
| Autorisations granulaires           | **Partiel**         | Rôles + capabilities ; Companion n'a aucune capability propre ; Copilot via `floorPlan.copilot`                                                   |
| Mode pause                          | **Partiel**         | Campagne : `PAUSED` auto (service plein) et annulation ; pas de pause globale d'un type d'automatisation                                          |
| Arrêt d'urgence                     | **Non**             | Aucun kill switch transverse (sauf désactivation de flags/worker)                                                                                 |
| Limites de fréquence                | **Oui (marketing)** | Fenêtres par client, suppressions ; notifications : 1/appel ou 1/réservation                                                                      |
| Plafonds de coût                    | **Partiel**         | Budget e-mail quotidien, plafond de tentatives réputation, quota Companion (messages) ; pas de plafond par automatisation ni de budget SMS global |
| Validation humaine                  | **Oui**             | Campagnes (sauf automations gated), remboursements, annulations, Copilot                                                                          |
| Prévisualisation                    | **Oui**             | Campagnes, remplissage, placement, retard, Connect                                                                                                |
| Journal d'exécution                 | **Partiel**         | Audit réservation, télémétrie Copilot, statuts campagnes, outbox ; pas de journal unifié                                                          |
| Explication des décisions           | **Oui (local)**     | Raisons Copilot, suggestions, rapport de campagne ; pas d'explication au niveau d'une automatisation                                              |
| Reprise après interruption          | **Partiel**         | Outbox, jobs, dispatchs : oui ; pas de « reprise d'une décision »                                                                                 |
| Prévention des exécutions multiples | **Oui**             | Claims, idempotence, transitions conditionnelles ; pas générale (réactivation legacy non couverte)                                                |
| Gestion des actions obsolètes       | **Partiel**         | Revalidation avant écriture ; campagnes en pause si plein ; messages PENDING sans expiration                                                      |
| Conflits entre automatisations      | **Partiel**         | Priorité/ordre des automations, dédup de dispatchs ; pas d'arbitrage entre une relance et une campagne de remplissage                             |

**Point historique** : `reactivation.worker.ts` (ancien parcours) n'a pas de marqueur de livraison par client (risque de double envoi sur retry) — il est remplacé par le parcours gouverné VIP (e-mail), mais le code legacy reste dans le dépôt. Voir `queue-runtime-map.md`.

## 5. Ce qui peut être proposé rapidement en mode assisté

1. **Récupération de créneau après annulation** (table + liste d'attente compatible + brouillon de message).
2. **Remplissage de service** (existe ; activer un pilote).
3. **Plan de retard** (existe ; remonter dans le centre de décisions).
4. **Réponse aux demandes d'appels** (worklist existante + client enrichi).
5. **Relance de clients à risque** (cycle de vie + segment + brouillon Companion).
6. **Validation des préférences suggérées par la voix** (file dédiée).
7. **Traitement des avis faibles** (tâche existante + brouillon de réponse à valider).

## 6. Ce qui peut être automatique avec garde-fous supplémentaires

- **Rappels et confirmations** : déjà automatiques ; ajouter un plafond par restaurant et un opt-out explicite.
- **Notifications de liste d'attente** : déjà automatiques après promotion ; ajouter une fenêtre calme (pas de message après 22 h) et un plafond journalier.
- **Récupération d'appel** : déjà automatique en SMS unique ; ajouter opt-out marketing/transactionnel clair et contrôle de coût.
- **Demandes d'avis** : déjà automatiques (e-mail J+1) ; conserver les plafonds.
- **Campagnes de remplissage** : automatiques uniquement après passage en revue d'un pilote avec témoin ; garde-fous existants : consentement, suppression, fréquence, budget, pause si plein.
- **Récupération de créneau** : automatique seulement pour « notifier les entrées d'attente compatibles avec consentement » ; la promotion et toute combinaison de tables restent humaines.

## 7. Ce qui doit rester humain

- Remboursements, paiements, prélèvements, gestes commerciaux.
- Annulation/modification de réservations de groupes ou VIP (impact relationnel).
- Fermeture de zone, changement d'horaires, politique de prix/annulation.
- Messages de sensibilité (plainte, avis faible, occasion spéciale).
- Fusion de clients et effacement RGPD.
- Toute action sans possibilité de vérification ou de retour arrière.

## 8. Conditions pour passer au niveau supérieur (grille)

Avant de passer un domaine en **automatique**, exiger : (1) un déclencheur déterministe documenté et testé ; (2) une autorisation explicite par restaurant (registre lisible) ; (3) une preuve d'idempotence et de non-double envoi ; (4) un plafond de coût/fréquence ; (5) une prévisualisation ou un mode « dry-run » ; (6) un journal d'exécution consultable ; (7) un mode pause/arrêt immédiat ; (8) une période d'observation (≥2 semaines) en mode assisté avec taux d'acceptation ; (9) une procédure de retour arrière.

## 9. Principaux risques

- **Réputation** : un message automatique mal ciblé (client déçu, groupe, doublon) coûte plus qu'un message manuel.
- **Coûts** : SMS/WhatsApp et e-mails ont un coût variable ; seuls certains plafonds existent.
- **Concurrence** : deux automatisations peuvent viser le même client (relance + remplissage) ; la fenêtre de fréquence limite mais n'arbitre pas les priorités.
- **Complexité de configuration** : flags env + capabilities + champs restaurant, sans écran unique ; un opérateur ne peut pas voir « ce qui va s'exécuter ce soir ».
- **Réversibilité** : une campagne envoyée ne se rattrape pas ; les envois doivent rester derrière une validation forte.
