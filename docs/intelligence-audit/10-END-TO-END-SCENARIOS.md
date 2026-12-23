# 10 — Dix scénarios transversaux de bout en bout

> Pour chaque scénario : chemin logique `Événement → Données → Analyse → Proposition → Validation → Exécution → Vérification → Historique`, ce qui est disponible (✅), partiel (🟡) ou manquant (❌), puis conclusion. Aucune action réelle n'a été exécutée.

## Scénario 1 — Annulation d'une table de 8 personnes 2 h avant le dîner

| Étape        | État          | Détail                                                                                                                                                                                           |
| ------------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Événement    | 🟡            | Audit `reservation_cancelled` émis ; aucun déclencheur « récupération »                                                                                                                          |
| Données      | ✅            | Créneau libéré recalculable (disponibilité), liste d'attente PENDING, historique clients, consentements                                                                                          |
| Analyse      | 🟡            | Le Copilot propose `waiting-list-compatible` seulement dans une fenêtre de 30 min (ici 2 h → hors fenêtre) ; le remplissage cible le service (pas le créneau précis)                             |
| Proposition  | 🟡            | Aucune proposition automatique « 8 places libérées à 20 h → ces entrées sont compatibles ». Un humain peut ouvrir la liste d'attente et promouvoir (route), ou créer une campagne de remplissage |
| Validation   | ✅ (manuelle) | Promotion manuelle + notification ; campagne de remplissage à valider                                                                                                                            |
| Exécution    | 🟡            | Promotion (route) + jobs de notification ; campagne (worker) si envois autorisés                                                                                                                 |
| Vérification | 🟡            | Audit `waiting_list_promoted`, statut campagne ; pas de mesure « créneau récupéré »                                                                                                              |
| Historique   | 🟡            | Audit réservation + campagnes ; pas de décision tracée                                                                                                                                           |

**Conclusion : réalisable par orchestration de briques existantes**, avec un déclencheur et une règle de compatibilité à ajouter (extension limitée : détecter annulation/groupe, lister entrées compatibles, proposer). Automatique seulement pour la notification après validation.

## Scénario 2 — Demande pour 12 personnes sans table unique

| Étape        | État | Détail                                                                                                  |
| ------------ | ---- | ------------------------------------------------------------------------------------------------------- |
| Événement    | ✅   | Appel/dashboard/MCP : demande reçue                                                                     |
| Données      | ✅   | Tables, `TableCombination` (CRUD) mais non consommées                                                   |
| Analyse      | ❌   | `getAvailability` et `suggest` ne testent jamais les combinaisons ; `simulate` renvoie « aucune table » |
| Proposition  | 🟡   | Refus + prochain créneau crédible 7 j ; pas de proposition de combinaison                               |
| Validation   | —    | Sans proposition, pas de validation                                                                     |
| Exécution    | 🟡   | Création manuelle de deux réservations liées possible (aucun lien de groupe)                            |
| Vérification | ❌   | Pas de vérification de coexistence des tables                                                           |
| Historique   | 🟡   | Deux réservations séparées                                                                              |

**Conclusion : réalisable avec une extension limitée** — réutiliser `TableCombination` dans la disponibilité/allocation/simulation (union de tables libres, capacité cumulée) et créer une réservation « groupe » ou deux réservations liées. Pas de réécriture du moteur.

## Scénario 3 — Fermeture de la terrasse pour le dîner

| Étape        | État | Détail                                                                                                                           |
| ------------ | ---- | -------------------------------------------------------------------------------------------------------------------------------- |
| Événement    | ❌   | Aucune action « fermer une zone » ; seule la fermeture d'une journée existe (`closures`) ; pas de zone inactive à la volée       |
| Données      | ✅   | Tables et sections ; réservations affectées (`tableId`) ou sans table (placement virtuel)                                        |
| Analyse      | ❌   | Le moteur n'exclut pas une section ; `suggest(excludeTableIds)` existe mais non exposé ; pas de liste « réservations impactées » |
| Proposition  | ❌   | Pas de simulation de fermeture ni de solutions de replacement                                                                    |
| Validation   | ❌   | —                                                                                                                                |
| Exécution    | 🟡   | Modifications de réservations/réaffectations manuelles une par une                                                               |
| Vérification | 🟡   | Audit par réservation                                                                                                            |
| Historique   | 🟡   | Audit                                                                                                                            |

**Conclusion : réalisable avec une extension limitée** pour la simulation (filtrer les tables par section, lister les réservations de la zone, suggérer des alternatives avec `excludeTableIds`, afficher l'impact), et orchestration pour l'application (N modifications). Nécessite un développement structurel si l'on veut une « fermeture de zone » transactionnelle et réversible.

## Scénario 4 — Déjeuner de mardi prochain insuffisamment rempli

| Étape        | État | Détail                                                                                          |
| ------------ | ---- | ----------------------------------------------------------------------------------------------- |
| Événement    | ✅   | Suggestion de service creux calculée (7 jours, midi/soir)                                       |
| Données      | ✅   | Capacité, réservé, places libres, historique, clients joignables, consentements, budget         |
| Analyse      | ✅   | Prévision places vides (médiane), paliers d'audience, exclusions même jour/±7 j, coût           |
| Proposition  | ✅   | Aperçu chiffré + bouton « Préparer » ; brouillon de campagne avec audience figée et témoin 30 % |
| Validation   | ✅   | Écran de campagne, aperçu du message, planification/envoi explicite                             |
| Exécution    | 🟡   | Worker d'envoi (flag `MARKETING_SENDS_ENABLED`), plafond e-mail, pause si service plein         |
| Vérification | ✅   | Messages, conversions, rapport, témoin                                                          |
| Historique   | ✅   | Campagne, membres, résultats                                                                    |

**Conclusion : réalisable aujourd'hui en mode assisté**, sous conditions (flag d'envoi, capacité connue, historique ≥4 services comparables, budget). C'est le scénario le plus proche de bout en bout.

## Scénario 5 — Appel d'un client fidèle

| Étape        | État | Détail                                                                                                                                                |
| ------------ | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Événement    | ✅   | Appel entrant Telnyx                                                                                                                                  |
| Données      | ✅   | Lookup téléphone → fiche, profil vocal (visites, prochaine résa, taille habituelle, préférences confirmées, tags, VIP, occasion)                      |
| Analyse      | 🟡   | Reconnaissance par numéro uniquement (pas de vérification d'identité ; si le numéro est partagé, le prompt demande de ne pas supposer) ; pas de notes |
| Proposition  | ✅   | Prompt enrichi : l'agent utilise le contexte au moment utile (table habituelle, réservation à venir)                                                  |
| Validation   | —    | Le client confirme oralement                                                                                                                          |
| Exécution    | ✅   | Réservation / message / transfert                                                                                                                     |
| Vérification | 🟡   | Finalisation d'appel, réservation liée ; pas de contrôle que le contexte a amélioré l'accueil                                                         |
| Historique   | ✅   | Call, transcript, audit, timeline                                                                                                                     |

**Conclusion : réalisable aujourd'hui** (avec les limites du numéro comme preuve d'identité). « Préparer un accueil personnalisé » côté équipe existe via fiche de service + briefing (déterministe), pas sous forme de consigne générée.

## Scénario 6 — Appel complexe à transférer au directeur

| Étape        | État | Détail                                            |
| ------------ | ---- | ------------------------------------------------- |
| Événement    | ✅   | `take_message` ou `transfer`                      |
| Données      | ✅   | `Message` (nom, téléphone, contenu) ou transfert  |
| Analyse      | 🟡   | Pas de qualification (urgence, thème, montant)    |
| Proposition  | ❌   | Pas de recommandation de traitement               |
| Validation   | ✅   | Page Appels → Demandes (PENDING), marquage DONE   |
| Exécution    | 🟡   | Traiter = appeler hors produit, puis marquer DONE |
| Vérification | ❌   | Aucune trace de l'issue (qui a traité, résultat)  |
| Historique   | 🟡   | Message conservé, statut                          |

**Conclusion : réalisable aujourd'hui pour la conservation et le suivi dans la page Appels ; l'intégration au centre de décisions unifié (échéance, assignation, journal) est une extension limitée.**

## Scénario 7 — Demande de privatisation

| Étape        | État | Détail                                                                                                                                                 |
| ------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Événement    | 🟡   | Appel/message ; détection éventuelle par mots-clés dans le transcript, pas de modèle « demande de privatisation »                                      |
| Données      | 🟡   | Message, réservation, tables, sections ; pas de capacité de privatisation ni d'offre packagée (les événements existent mais en `EVENTS_ENABLED=false`) |
| Analyse      | ❌   | Pas de faisabilité groupe/combo, pas de chiffrage                                                                                                      |
| Proposition  | ❌   | Pas de proposition commerciale générée                                                                                                                 |
| Validation   | ❌   | —                                                                                                                                                      |
| Exécution    | ❌   | —                                                                                                                                                      |
| Vérification | ❌   | —                                                                                                                                                      |
| Historique   | 🟡   | Message                                                                                                                                                |

**Conclusion : nécessite un développement structurel** (objet « demande de privatisation » avec critères, faisabilité combinée, chiffrage, proposition, suivi). Briques réutilisables : `Message`, réservations, combinaisons, événements (offres), campagnes.

## Scénario 8 — Briefing du service du lendemain

| Étape        | État | Détail                                                                                                                                                            |
| ------------ | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Événement    | ✅   | Minuit/ouverture du lendemain                                                                                                                                     |
| Données      | ✅   | Réservations du jour (briefing), badges de fiche de service (allergies, régime, accessibilité, occasion, habitués, risque no-show), demandes spéciales (compteur) |
| Analyse      | 🟡   | Résumé déterministe (compteurs) côté dashboard ; pas de groupes, pas de contraintes salle/serveurs, pas de texte de demandes spéciales                            |
| Proposition  | ❌   | Pas de « briefing à lire » généré ni de synthèse IA                                                                                                               |
| Validation   | —    | —                                                                                                                                                                 |
| Exécution    | ❌   | Pas de partage/impression/export                                                                                                                                  |
| Vérification | —    | —                                                                                                                                                                 |
| Historique   | ❌   | Pas d'archive de briefing                                                                                                                                         |

**Conclusion : réalisable par orchestration de briques existantes** pour un briefing déterministe enrichi (ajouter groupes, demandes spéciales, tables, serveurs, liste d'attente), avec une extension limitée pour la génération/le partage. Aujourd'hui : couverture partielle via `/dashboard/briefing`.

## Scénario 9 — Propriétaire de trois établissements

| Étape        | État | Détail                                                                     |
| ------------ | ---- | -------------------------------------------------------------------------- |
| Événement    | ✅   | Connexion ; sélection de site                                              |
| Données      | ✅   | Comptes, memberships, sites (isolation par site)                           |
| Analyse      | ❌   | Aucune agrégation multi-sites : chaque écran/service lit un `restaurantId` |
| Proposition  | ❌   | Pas d'anomalies ni décisions consolidées                                   |
| Validation   | —    | —                                                                          |
| Exécution    | 🟡   | Actions site par site                                                      |
| Vérification | —    | —                                                                          |
| Historique   | —    | —                                                                          |

**Conclusion : nécessite un développement structurel** — endpoint d'agrégats par compte (réservations, couverts, CA estimé, appels, remplissage), rôles de groupe, puis décisions consolidées ; les consentements inter-sites (CRM groupe) sont un prérequis pour toute donnée client partagée.

## Scénario 10 — Fin de journée

| Étape        | État | Détail                                                                                                                                           |
| ------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Événement    | ✅   | 23 h (scheduler)                                                                                                                                 |
| Données      | ✅   | Appels, réservations, couverts, CA estimé, annulations ; audit ; campagnes ; tâches                                                              |
| Analyse      | 🟡   | Rapport du soir (email, flag) : appels décrochés, réservations, annulations, CA estimé, couverts ; pas d'analyse d'écarts ni d'actions réalisées |
| Proposition  | 🟡   | Aucune synthèse « ce qui reste à traiter »                                                                                                       |
| Validation   | —    | —                                                                                                                                                |
| Exécution    | 🟡   | Email envoyé si flag ; Companion peut répondre à la demande                                                                                      |
| Vérification | 🟡   | Claim de notification ; pas de bilan vérifié                                                                                                     |
| Historique   | 🟡   | Statuts, audit ; pas de journal d'actions agrégé                                                                                                 |

**Conclusion : réalisable par orchestration de briques existantes** pour un bilan déterministe (ajouter actions réalisées et sujets ouverts via audit/télémétrie/décisions), avec une extension limitée pour un « bilan de journée » unifié dans le dashboard.

## Synthèse

| #   | Scénario                     | Conclusion                                                               |
| --- | ---------------------------- | ------------------------------------------------------------------------ |
| 1   | Annulation 8 pers. 2 h avant | Réalisable par orchestration (+ règle de récupération)                   |
| 2   | Groupe 12 pers., combinaison | Extension limitée (combinaisons dans le moteur)                          |
| 3   | Fermeture terrasse           | Extension limitée (simulation) / orchestration (application)             |
| 4   | Déjeuner creux → campagne    | **Réalisable aujourd'hui** (assisté, flag d'envoi)                       |
| 5   | Client fidèle au téléphone   | **Réalisable aujourd'hui** (sous réserve du numéro)                      |
| 6   | Appel complexe → directeur   | Réalisable aujourd'hui (page Appels) ; centre unifié = extension limitée |
| 7   | Privatisation                | Développement structurel                                                 |
| 8   | Briefing du lendemain        | Orchestration / extension limitée                                        |
| 9   | Trois établissements         | Développement structurel                                                 |
| 10  | Bilan de fin de journée      | Orchestration / extension limitée                                        |

Aucun scénario n'est « non vérifiable » sur le plan du code ; l'état runtime des flags et des données réelles reste hors de portée.
