# Suppernote — Audit stratégique des capacités d'intelligence — Synthèse

> Date : 2026-12-21. Périmètre : code du dépôt local (branche `wip/connect-19-12`). Aucun runtime distant, aucun `.env`, aucune donnée de production n'a été consulté. Les niveaux de preuve (P1–P5) et statuts de disponibilité sont définis dans `01-CAPABILITY-MAP.md` ; les limites dans `15-EVIDENCE-AND-LIMITATIONS.md`.

## En une page

Suppernote possède déjà un socle d'intelligence **déterministe, explicable et testé** : un moteur de disponibilité fondé sur les tables physiques, une allocation best-fit, un Service Copilot de salle (5 règles, prévision de durée, simulation de placement et de retard, actions encadrées), un remplissage de service avec prévision et audience, un assistant vocal structuré, un CRM calculé (cycle de vie, préférences confirmées), et un Companion en lecture seule qui interroge quatre sources agrégées.

Ce qui manque n'est pas « de l'IA » : c'est une **couche de décision unifiée** (un endroit où les signaux existants deviennent des décisions traitables), une **capacité d'action contrôlée** pour Companion, et une **salle de simulation** plus large (fermeture de zone, combinaisons de tables, comparaison avant/après). Les briques sont là ; elles sont dispersées, partiellement visibles, et leurs définitions de chiffres ne sont pas toujours alignées.

## Réponses aux treize questions du fondateur

### 1. Qu'est-ce que Suppernote sait déjà faire intelligemment ?

- **Observer** : journal d'audit réservation append-only (27 événements, trigger SQL), finalisation d'appel idempotente et monotone à partir des faits (réservation créée, transfert accepté, message enregistré), timeline client, outbox transactionnelle, analytics de visite Connect/widget/QR, santé système et réconciliation des notifications. Réfs : `04-EVENT-MAP.md`.
- **Comprendre** : reconnaissance de l'appelant par téléphone et injection d'un profil vocal (visites passées, réservation à venir, taille habituelle, préférences **confirmées** ou saisies par l'équipe, étiquettes, VIP, occasion ; jamais les notes libres) ; cycle de vie client (nouveau, actif, régulier, à risque, dormant) ; segments CRM bornés ; explication d'écart (drivers + variations simultanées, sans causalité) ; 5 règles Service Copilot.
- **Calculer** : disponibilité capacité-aware (tables, `minCapacity`, placement virtuel des réservations sans table, fermetures, horaires, délai minimum, cache invalidé par version) ; allocation best-fit expliquée ; compatibilité liste d'attente ; statistiques Pilotage, appels (séries, comparaison, heatmap), ROI, jours sous-réservés, no-show ; estimation d'audience et de coût de campagne ; recommandation de montant de carte cadeau.
- **Anticiper** : prévision de durée de repas (médiane historique par table/groupe, bornes q25–q75, confiance), prévision des places vides d'un service (médiane des arrivées tardives sur services comparables), couverts habituels du service, politique no-show (avertissement/blocage/frais).
- **Simuler** : placement (direct, changement de section, refus + prochain créneau sur 7 jours), impact d'un retard (table alternative + groupe de liste d'attente installable), disponibilité en aperçu privé (exclusion d'une réservation, sans cache), prévisualisation de campagne/remplissage (places, audience, témoin, coût).
- **Recommander** : recommandations Service Copilot (retard signalé, réservation en retard, table bientôt libre, liste d'attente compatible, rééquilibrage serveur), suggestions de services creux, brouillon de campagne Companion, brouillons de messages après un retard, suggestions de table.
- **Décider/exécuter** : assistant vocal (vérifier disponibilité, créer une réservation, prendre un message, transférer, signaler un retard, raccrocher) ; MCP (devis, hold, réservation, liste d'attente, modification, annulation, statut) ; automations bornées (confirmation, liste d'attente, récupération d'appel, emails réputation, relances VIP, 3 automations marketing) ; actions Service Copilot (rééquilibrage serveur, application/réversion d'un plan de retard) ; campagnes et remplissage sur validation humaine.
- **Vérifier/apprendre** : télémétrie des recommandations Copilot + page qualité ; rapports de campagne et attribution ; claims de notification et réconciliation ; journal d'audit et réversibilité des plans de retard ; QA vocale interne (rapports, évaluation sémantique).

### 2. Quelles capacités puissantes existent sans être suffisamment exploitées ?

- **La télémétrie Service Copilot** (vue, ouverte, appliquée, ignorée, expirée, en conflit, annulée ; revue manuelle) : instrumentée et affichée sur `/dashboard/copilot/quality`, mais les recommandations restent cantonnées à la Salle et à 3 éléments.
- **Le plan de retard + brouillons** : simulation, apply transactionnel idempotent, revert, télémétrie — invisible hors du plan de salle.
- **Les demandes d'appels** (`Message` PENDING/DONE, panneau « demandes à traiter ») : c'est déjà une boîte de décisions, mais limitée aux messages vocaux et sans échéance, priorité, ni lien avec les autres signaux.
- **La carte « Ce soir »** : calcul serveur riche (couverts, habituels, demandes spéciales, attente, motifs de vigilance, VIP/réguliers), mais rendue seulement dans l'état vide du panneau Companion, lui-même masqué aux rôles STAFF et READ_ONLY.
- **Le remplissage de service** : prévision, paliers, témoin, budget, coût, suggestions ; en attente d'activation (`MARKETING_SENDS_ENABLED=false` par défaut) et encore peu découvrable.
- **Les combinaisons de tables** : modèle et CRUD existent (`TableCombination`), mais la disponibilité et l'allocation déclarent explicitement ne pas les utiliser — un groupe de 12 personnes n'a aucune solution combinée.
- **Les données d'attribution** (Connect, widget, QR par support, campagnes) : stockées et exposées, mais jamais reliées à une décision (« ce créneau a été rempli par quel canal ? »).
- **Les préférences vocales suggérées** (extraites d'appels, non confirmées, TTL) : bien conçues (jamais répétées au client avant confirmation), mais sans file de validation visible.
- **La politique no-show** : existe dans les policies et le parcours en ligne, mais pas dans le centre de décisions ni dans les recommandations.
- **Les segments et métriques client** (dépense réelle, fréquence, récence) : utilisés pour les campagnes, pas pour l'accueil ou la décision de service hors profil vocal.

### 3. Qu'est-ce que Companion est réellement capable de faire ?

Companion (`apps/api/src/modules/companion/`) est un **analyste en lecture seule** :

- 8 outils : `reservation_stats`, `call_stats`, `query_data`, `explain_change`, `upcoming_days`, `no_shows`, `monthly_roi`, `draft_campaign`. Chaque outil réutilise le calcul serveur de l'écran correspondant.
- 4 sources : réservations, appels, liste d'attente (si activée), avis (si formule `reputation.feedback`). Aucune donnée nominative, aucun texte client, jamais de notes.
- Réponse ancrée : le modèle ne calcule rien ; chaque chiffre doit venir d'un outil ; pour `draft_campaign`, chaque chiffre du brouillon est vérifié contre les résultats d'outils (`grounding.ts`). Sinon, chiffre = `[à compléter]`.
- Limites : 8 tours d'outils max, budget 60k tokens d'entrée, 20 s par appel, 1024 tokens de sortie, raisonnement `low` ; 100 messages/jour/restaurant ; modèle par défaut `anthropic/claude-sonnet-5.5` via OpenRouter (`provider.data_collection = 'deny'`).
- **Pas de contexte d'écran** : `CompanionPanel` n'envoie ni page, ni réservation sélectionnée, ni période Pilotage. **Pas de mémoire** : historique en `sessionStorage` du navigateur (20 derniers messages renvoyés au modèle), conversations séparées par site. **Pas d'écriture** : `draft_campaign` produit un brouillon pour l'éditeur ; rien n'est envoyé. **Pas de proactivité** : aucun job ne déclenche Companion.
- « Ce soir » : carte déterministe (`tonight.ts`) + résumé IA de 3 points max (`brief.ts`), ancré, en cache 30 min, sans nom ni texte client.
  Détail exhaustif : `03-COMPANION-AUDIT.md`.

### 4. Quelles fonctionnalités sont codées mais indisponibles commercialement ?

Au-delà de l'état des flags en production (non vérifié), le dépôt les verrouille par défaut : envois marketing (`MARKETING_SENDS_ENABLED=false`), WhatsApp (`MARKETING_WHATSAPP_ENABLED=false`, consentement WhatsApp séparé), protection bancaire des réservations (`RESERVATION_PAYMENTS_ENABLED=false`), CRM groupe (`CUSTOMER_GROUPS_ENABLED=false`), expériences et réservation publique (`EXPERIENCES_ENABLED=false`, `EXPERIENCE_BOOKING_ENABLED=false`), événements (`EVENTS_ENABLED=false`), distribution (`DISTRIBUTION_ENABLED=false`, aucun adaptateur ni worker), connecteurs POS (`POS_CONNECTORS_ENABLED=false` ; seul l'import de fichier CSV est actif selon `product-gates.json` P6), évaluation sémantique vocale interne (`VOICE_SEMANTIC_AUTO_EVAL_ENABLED=false`), enregistrement d'appels test-only. Les portes P2–P9 sont `OPEN`/`LOCAL_ONLY` dans `docs/release/product-gates.json`. Les fonctionnalités de test internes (rapport d'appel, bancs d'évaluation) ne sont pas des fonctions restaurant. Détail par domaine : `02-DOMAIN-AUDIT.md` §6.

### 5. Sommes-nous capables de construire un centre de décisions avec l'existant ?

**Oui pour une V1 en agrégation, non pour un objet universel en l'état.** Les briques existent : recommandations Copilot horodatées et expirantes, messages PENDING/DONE, tâches de récupération réputation, campagnes à valider, suggestions de remplissage, conflits de synchronisation distribution, plans de retard. Mais il n'existe **aucun modèle `Decision`** (seul `ReputationRecoveryTask` porte un statut), aucune résolution qui propage aux autres écrans, aucun assigné/échéance, aucune déduplication inter-sources. Une V1 réaliste : un **agrégateur en lecture** (`GET /decisions`) au-dessus de 4–5 sources + actions existantes, sans nouvelle table au départ, puis un modèle fin pour l'état traité/ignoré/expiré. Voir `06-DECISION-CENTER.md`.

### 6. Sommes-nous capables de simuler un service ou une réservation aujourd'hui ?

**Partiellement.** Oui : tester un placement sans écrire (`/service-copilot/simulate`), simuler un retard et son plan de récupération (`/delay-impact`), prévisualiser une disponibilité en excluant une réservation, prévisualiser un remplissage (capacité, places vides prévues, audience, témoin, coût) et une campagne. Non : fermeture de zone/terrasse, retrait temporaire d'une table, combinaisons de tables, journée complète de service, comparaison avant/après persistée, simulation de recette ou de coût d'un scénario. La prévision est statistique simple (médianes) ou heuristique (probabilités par palier posées à la main), pas un modèle prédictif. Voir `07-SIMULATION.md`.

### 7. Quelles tâches déléguer rapidement en mode assisté ?

- **Remplir un service creux** : le plan, l'audience, le témoin et le coût sont calculés ; il manque l'activation et la mesure pilote.
- **Rattraper un retard** : impact + brouillons de messages + apply/revert déjà là ; à rendre visible dans Pilotage.
- **Répondre aux demandes d'appels** : la liste PENDING est déjà un worklist ; à relier à la fiche client et au carnet.
- **Rédiger une relance** : Companion produit un brouillon ancré ; il faut un lien direct brouillon → éditeur → prévisualisation → validation.
- **Proposer un placement** : suggestions explicables ; à exposer dans la fiche réservation (pas seulement en Salle).
- **Traiter les retours faibles** : tâche de récupération créée automatiquement ; réponse assistée possible.
- **Relances VIP** : préparation hebdomadaire + validation humaine déjà en place.

### 8. Quelles tâches peuvent devenir automatiques avec garde-fous ?

Déjà automatiques/encadrées ou prêtes à l'être : rappels de confirmation J-1 (17 h), notification de promotion de liste d'attente, SMS de récupération d'appel avec intention, demandes de retour J+1 après visite honorée (e-mail, plafond 10/jour, désinscription), rappels de cartes cadeaux, 3 automations marketing (première visite honorée, dormant, anniversaire — gated par consentement, suppressions, fenêtres de fréquence, plafond journalier e-mail et `MARKETING_SENDS_ENABLED`), relances VIP validées, expiration des sessions. Ce qui doit rester humain : remboursements/paiements, annulation de groupes, changement de politique/prix, fermeture de zone, messages sensibles. Avant d'élargir : registre par restaurant, plafonds de coût, arrêt d'urgence, journal d'actions lisible. Voir `08-AUTOPILOT.md`.

### 9. Quelles fondations techniques manquent ?

1. **Couche décision** (agrégat, déduplication, échéance, résolution propageante, journal).
2. **Verrou d'écriture pour agents** : aucun outil d'écriture Companion, pas de cadre « proposer → confirmer → exécuter → vérifier » réutilisable ; pas de registre d'actions exposé.
3. **Registre d'automatisations et coupe-circuit** : flags implicites (env), pas d'état par restaurant lisible ni d'arrêt global.
4. **Moteur de scénarios** (état hypothétique) : disponibilité/allocation acceptent des exclusions mais rien ne représente un plan alternatif complet.
5. **Alignement des indicateurs** : `periodStart` en fuseau serveur, `isTest` non filtré dans les stats dashboard, sources/périodes divergentes entre Pilotage, Appels, Companion.
6. **Événements métier consommables** : outbox partielle, topic `crm` sans consommateur connu, pas de bus décisionnel.
7. **Combinaisons de tables** non intégrées à l'allocation.
8. **Agrégation multi-établissements** absente (tout est par site ; pas de vue compte).

Détail et corrections minimales : `12-ARCHITECTURE-READINESS.md`.

### 10. Principaux risques de complexité, confiance et fiabilité

- **Fausse précision** : les estimations (CA estimé, places vides, probabilités de palier) sont efficaces mais simplifiées ; à afficher comme telles (déjà fait sur plusieurs écrans).
- **Divergences de chiffres** entre écrans : risque direct pour la confiance ; voir dictionnaire dans `09-MEMORY-AND-DATA.md`.
- **Données de test** : `isTest` est filtré dans les lectures Companion/fill/marketing, pas dans `computeDashboardStats` ni `computeEmptySlots`.
- **Automatisations invisibles ou concurrentes** : plusieurs workers peuvent agir sur la même réservation (confirmation, liste d'attente, récupération, réputation) ; les claims protègent l'envoi, pas encore la décision métier.
- **PII** : Companion n'en reçoit pas ; la voix envoie les coordonnées au fournisseur LLM et les profils confirmés, jamais les notes ; les brouillons de messages contiennent des prénoms — le fournisseur est en `data_collection: deny`.
- **Complexité** : chaque nouvel outil Companion doit rester borné et ancré ; le risque est la multiplication d'outils redondants avec les modules.

### 11. Fonctionnalités réellement différenciantes

- **Centre de décisions + journal d'actions** : transforme le socle déterministe en pilotage quotidien visible.
- **Service Copilot complet** (règles + prévision de durée + simulation + apply/revert + télémétrie) : peu d'éditeurs de réservation offrent ce niveau d'explication et de réversibilité sur la salle.
- **Remplissage de service avec témoin** : mesurable, honnête, différent des « campagnes IA » opaques.
- **Mémoire client vocale limitée aux faits confirmés** : confiance et conformité.
- **Disponibilité explicable** (« pourquoi c'est impossible » + prochain créneau) : différenciant sur le refus, pas seulement sur l'acceptation.
- **Distribution agentique (MCP)** : déjà outillée (12 outils, OAuth, scopes, idempotence).

### 12. Cinq prochains développements recommandés

1. **Centre de décisions V1** (agrégation de 5 sources existantes + résolution ; panel Pilotage et Companion) — `14-ROADMAP.md` H1.
2. **Fiabilisation des indicateurs** (filtre `isTest`, fuseau restaurant, définitions partagées Pilotage/Appels/Companion) — quick win avant toute décision fondée sur les chiffres.
3. **Contexte Companion + premiers outils d'action encadrés** (contexte d'écran, proposer → confirmer → exécuter, idempotence) — rend Companion utile au travail, pas seulement au reporting.
4. **Simulation V2 : disponibilité hypothétique** (exclure une zone/table, combinaisons de tables, comparaison avant/après) — réutilise le moteur existant.
5. **Pilote du remplissage de service** (activation boutique, garde-fous, mesure par témoin) — la brique est déjà complète, il manque la preuve terrain.

### 13. L'évolution stratégique à construire maintenant

**Le centre de décisions, adossé à un journal d'actions.** Raison : c'est le seul chantier qui **rend visible et actionnable tout ce qui existe déjà** (Copilot, appels, réputation, marketing, remplissage) sans réécrire le moteur de disponibilité ni inventer de nouveaux modèles. Il crée aussi la structure d'accueil de l'autopilot (qui décide, qui valide, qui exécute) et prépare Companion comme interface commune. Incertitude principale : la qualité des sources de décision sans données de production (volume réel de réservations, taux de messages PENDING, qualité des données d'appels) ; d'où la V1 en lecture, mesurée sur une semaine avant d'ajouter un modèle. Dépendances : fiabiliser les indicateurs et définir les actions/résolutions (déjà existantes : modification réservation, promotion attente, marquage message, validation campagne). Preuves et détails : `06-DECISION-CENTER.md`, `14-ROADMAP.md`.

## Ce qu'il ne faut pas conclure

- Que Suppernote aurait besoin d'un « moteur IA » : le moteur de disponibilité et le Service Copilot sont déjà solides ; le manque est l'orchestration produit.
- Que Companion est inutile : il est fiable et ancré, mais volontairement limité à la lecture agrégée.
- Que les automatisations sont actives : elles dépendent de flags lus au runtime, non vérifiés ici.

## Guide de lecture

`01-CAPABILITY-MAP.md` (inventaire) → `02-DOMAIN-AUDIT.md` (par domaine) → `03-COMPANION-AUDIT.md` → `04-EVENT-MAP.md` → `05-ACTION-CATALOG.md` → `06-DECISION-CENTER.md` → `07-SIMULATION.md` → `08-AUTOPILOT.md` → `09-MEMORY-AND-DATA.md` → `10-END-TO-END-SCENARIOS.md` → `11-OPPORTUNITIES.md` → `12-ARCHITECTURE-READINESS.md` → `13-UX-INTEGRATION.md` → `14-ROADMAP.md` → `15-EVIDENCE-AND-LIMITATIONS.md`.
