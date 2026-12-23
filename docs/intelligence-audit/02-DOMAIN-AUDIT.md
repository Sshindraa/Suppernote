# 02 — Audit par domaine métier

> Méthode : lecture du code, des routes, des services, des modèles Prisma et des tests ; vérification locale de tests isolés (voir `15-EVIDENCE-AND-LIMITATIONS.md`). Les statuts de disponibilité sont ceux de `01-CAPABILITY-MAP.md`. L'état des flags en production n'est pas vérifié.

## 6.1 Réservations et disponibilités

### Ce qui existe

- **Moteur de disponibilité capacité-aware** (`apps/api/src/modules/floor-plan/availability-capacity-aware.service.ts`) :
  - tables actives des plans actifs (`isActive`), contrainte `capacity >= partySize` et `minCapacity <= partySize` (`unassigned-seating.ts:56`) ;
  - placement **virtuel** des réservations et holds sans table sur la plus petite table libre compatible, dans l'ordre d'arrivée ; si aucune table ne peut les absorber, l'intervalle est bloqué (`planUnassignedSeating`, `isWindowBlocked`) ;
  - créneaux de 30 min générés depuis les horaires du jour, fermetures exceptionnelles déduites (`effectiveOpeningHours`), durée de service configurée (`resolveServiceDurationMinutes`, défaut 120 min), délai minimum en ligne (`minLeadTimeMinutes`) ;
  - cache Redis 30 s par `(restaurant, date, partySize, section, version)`, version incrémentée à chaque mutation ; aperçu privé (`excludeReservationId`, `tx`, `defaultFloorOnly`, `allowWithoutTables`) sans cache ;
  - `includePast`, `now` injectable.
- **Création/modification/annulation** : service legacy et service agentique convergent vers `ReservationLifecycleService` pour les transitions d'état (machine à états, projection `state`/`status`, audit, invalidation cache, garantie bancaire). Modification : aperçu de disponibilité avec exclusion de la réservation (`reservation-modification.ts:216,338`), audit `reservation_fields_changed`, limites de changement de canal.
- **Canaux** : PHONE, WEB, MCP, OPENAI_RESERVE, API, ADMIN ; provenance `source` (google, chatgpt, perplexity, restaurant_website, qr_code, etc.) et support QR (`qrSupport`). Regroupement marketing en 5 canaux (`reservation-channels.ts`).
- **Groupes** : pas de modèle de groupe de réservation ; les tables `TableCombination` existent (création/suppression, modèle Prisma `TableCombination`/`TableCombinationMember`) mais **la disponibilité et l'allocation ne les utilisent pas** (« Les combinaisons de tables ne comptent pas : la disponibilité ne les utilise pas », `availability-capacity-aware.service.ts:150`).
- **Liste d'attente** : entrées PENDING avec position, préférence de section, token d'action, expiration ; compatibilité testée via `TableAllocationService.suggest` ; promotion manuelle/route ou via Copilot, consommateur de notifications SMS/e-mail.
- **Doublons** : `IdempotencyRecord` + clés d'idempotence sur réservations agentiques (index partiel) ; rapprochement client par téléphone normalisé ; fusions CRM séparées (`customer-merge.service.ts`).
- **Autres** : liste d'attente promotion, hold TTL 7 min / devis 5 min par défaut, politique d'annulation gratuite 120 min par défaut, no-show `warning|fee|block`, `requireManualValidation`.

### Réponses aux questions prioritaires

| Question                                                                      | Réponse                                                                                                                                                                                                                                                | Preuve                                                                                                          |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Puis-je accueillir huit personnes vendredi à 20 h ?                           | Oui, si une table active a `minCapacity ≤ 8 ≤ capacity` et est libre sur la fenêtre ; sinon non (sauf `allowWithoutTables`).                                                                                                                           | `getAvailability`, `hasSeatFor`, `fitsParty`.                                                                   |
| Quelles autres heures sont possibles ?                                        | Oui : la réponse donne tous les créneaux 30 min avec `available: true` ; le Copilot propose le prochain créneau crédible sur 7 jours.                                                                                                                  | `getAvailability` ; `service-copilot-simulation.service.ts:479-562`.                                            |
| Puis-je réunir plusieurs tables ?                                             | **Non** pour la disponibilité et l'allocation ; les combinaisons se créent mais ne sont pas consommées.                                                                                                                                                | `availability-capacity-aware.service.ts:150`, absence de `tableCombination` dans `table-allocation.service.ts`. |
| Quelle réservation empêche une disponibilité ?                                | Pas exposé directement ; le cache utilise un placement virtuel déterministe et `excludeReservationId` permet de tester « sans cette réservation ». Aucun endpoint ne nomme les réservations bloquantes.                                                | `planUnassignedSeating` ; paramètre `excludeReservationId`.                                                     |
| Quelle serait la conséquence d'une modification ?                             | Aperçu de disponibilité avec exclusion de la réservation ; la modification revérifie capacité et créneaux, sans simulation d'impact complète (déplacement de plusieurs réservations).                                                                  | `reservation-modification.ts`.                                                                                  |
| Existe-t-il une meilleure répartition des tables ?                            | Partiellement : suggestions best-fit et scénario « changement de section » ; pas d'optimisation globale multi-réservations.                                                                                                                            | `table-allocation.service.ts`, `service-copilot-simulation.service.ts`.                                         |
| Quelles demandes de liste d'attente sont compatibles avec un créneau libéré ? | Oui dans deux cadres : recommandation `waiting-list-compatible` (fenêtre 30 min) et simulation d'impact d'un retard (teste jusqu'à 10 entrées et vérifie la table libérée). Pas de moteur général « créneau libéré → toutes les entrées compatibles ». | `service-copilot.service.ts:594-609`, `service-copilot-delay-impact.service.ts:145-204`.                        |

### Limites et gaps

- Pas de combinaisons de tables ; pas de zones/sections désactivables temporairement dans le calcul ; pas de capacité par service (une seule durée pour tout le restaurant).
- Pas de liste d'attente « auto-promotion » : la promotion exige une action (route ou Copilot), les notifications suivent.
- Les disponibilités sont recalculées par date et par taille ; pas de calcul vectoriel pour plusieurs tailles/services.
- Les `TableCombination` sont un modèle orphelin côté intelligence : bon point de départ pour le scénario 2.

## 6.2 Salle et organisation du service

### Ce qui existe

- **Plan de salle** : plans multiples, sections, tables (positions, capacité, `minCapacity`, `assignedServer`, états), walk-ins, réservations sans table.
- **Service Copilot** (`floor-plan/service-copilot*.ts`) :
  - Pulse : retard, à installer, arrivées 30 min, tables occupées, attente, confirmées.
  - 5 types de recommandations : `reported-delay`, `late-reservation` (>15 min), `table-soon-free` (≤15 min, prévision de durée), `waiting-list-compatible` (≤30 min), `server-rebalance` (déséquilibre ≥4).
  - Prévision de durée : audit `seated`/`honored` 90 jours, médiane par table et tranche ; bornes q25/q75 ; repli restaurant (≥12) ; sinon durée configurée.
  - Simulation de placement et d'impact retard.
  - Actions : rééquilibrage serveur (PATCH table, garde `assignedServer` d'origine, journal télémétrie) ; apply/revert du plan de retard (2 réservations + entrée d'attente, hash d'idempotence, verrous).
  - Télémétrie : jetons signés, événements, revue manuelle, page qualité (`/dashboard/copilot/quality`) ; résumé 7/30/90 jours.
- **Briefing** : page `/dashboard/briefing` calcule côté dashboard un résumé à partir des réservations du jour et des badges de fiche de service (allergies, régime, accessibilité, occasion, risques no-show, habitués) ; réservations à venir filtrées ; **pas de génération IA**.
- **Fiche de service** : `customer-service-card.ts` — badges déterministes à partir des préférences **confirmées**, demandes spéciales, anniversaires (±3 j), no-shows 365 j ; les notes et suggestions vocales non confirmées n'apparaissent pas.
- **Multi-utilisateur** : actions protégées par rôles (STAFF limité aux routes de service), verrous transactionnels, invalidation de cache.

### Réponses aux questions

| Question                                                 | Réponse                                                                                                                     |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Prévoir les prochaines arrivées                          | Oui : pulse `arrivalsNext30Minutes`, liste du jour, briefing.                                                               |
| Identifier un pic d'activité                             | Partiellement : comptages par fenêtre et heatmap côté Appels ; pas de détection de pic de salle.                            |
| Détecter un conflit de placement                         | Oui à l'écriture (revalidation capacité/verrous) ; pas de détection proactive « conflit à venir » hors règles Copilot.      |
| Suggérer une table                                       | Oui (`suggest` + scénarios).                                                                                                |
| Replacer une réservation                                 | Oui manuellement (réallocation) et via plan de retard ; pas de « re-placer N réservations » en masse.                       |
| Anticiper une table disponible                           | Oui à ~15 min près via prévision de durée, avec confiance affichée.                                                         |
| Conséquences de la fermeture d'une zone                  | **Non** : aucune simulation ni exclusion de zone.                                                                           |
| Détecter une réservation en retard                       | Oui : règle 15 min, et prise en compte d'un retard annoncé par téléphone.                                                   |
| Identifier une surcharge potentielle                     | Partiellement : déséquilibre serveurs (seuil arbitraire), compteurs ; pas de prévision de charge.                           |
| Briefing adapté à l'équipe                               | Partiel : briefing déterministe (compteurs et badges), pas de texte adapté ni de résumé IA.                                 |
| Représenter l'état complet du service à un instant donné | Non : l'état est reconstruit par requêtes (tables, réservations, attente) ; pas d'objet « snapshot de service » persistant. |

### Limites

- Les règles et seuils sont codés en dur (15/30 min, 6 personnes, seuil de déséquilibre 4, durée de service unique).
- Le rééquilibrage serveur est une suggestion à un clic ; pas de contrainte de compétence/zone.
- Le briefing et la fiche de service sont côté dashboard pour l'assemblage (calcul serveur pour les badges).
- Le Copilot n'est pas accessible aux rôles STAFF ? Si : `STAFF_RULES` autorise `/restaurants/:id/service-copilot` (below), donc oui, l'équipe de service y a accès ; Companion, non (DIRECTION_ONLY).

## 6.3 Appels et assistant vocal

### Ce qui existe

- **Pipeline** : Telnyx (webhooks, media stream), STT ElevenLabs (Deepgram dans les rapports d'analyse), TTS Cartesia, LLM via routeur avec repli ; tours structurés (schéma JSON strict), spéculation, vérification de compréhension, nom épelé, filler, etc. (module volumineux, 123 fichiers de tests).
- **Actions du tour structuré** : `check_availability`, `create_reservation`, `take_message`, `transfer`, `end_call`, `report_delay`. **Pas d'annulation ni de modification vocale.**
- **Connaissance du client** : lookup par téléphone, profil vocal (visites, prochaine réservation, taille habituelle, préférences confirmées, tags, VIP, occasion), nom de retour, `practicalInfo` (FAQ pratique saisie par le restaurant). Les notes libres ne sont pas envoyées.
- **Post-appel** : finalisation idempotente (faits → outcome/intent), message au gérant (`Message`), récupération SMS si intention de réserver sans réservation (hors transfert/message), rapport d'appel (outil interne), télémétrie par tour, évaluation sémantique hebdomadaire **interne** (flag off par défaut), enregistrement test-only.
- **Page Appels (refonte en cours, fichiers non suivis)** : KPI, performance (comparaison, séries, heatmap), onglets, panneau « Demandes à traiter » (`Message` PENDING/DONE avec lien vers l'appel et le client apparié), détail (transcript, contexte, réservation liée), messages. Les routes `GET /calls/performance`, `/calls/requests`, `/calls/:id/detail`, `PATCH /calls/messages/:id` existent et sont testées.
- **QA** : `voice/call-report/*` (outil d'analyse audio/alignement), `semantic-signals/*` (juge sémantique, bancs A/B, auto-éval), non exposés au restaurant.

### Ce qui est réellement accessible au restaurant vs interne

| Élément                                                                                    | Statut                                                                                                    |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Assistant vocal (prise de réservation, message, transfert, retard, horaires/menus via FAQ) | Produit, sous conditions d'installation/activation                                                        |
| Historique, transcription, statut, demande de message, performance des appels, détail      | Produit (page Appels)                                                                                     |
| Résumé/suggestion après appel, classification fine                                         | Non exposé : seules les colonnes `intent`/`outcome` sont produit ; les analyses poussées restent internes |
| QA sémantique, rapports d'appel, bancs                                                     | Interne                                                                                                   |
| Enregistrement                                                                             | Test-only (`isTestCallRecordingEnabled`)                                                                  |
| Annulation/modification par la voix                                                        | Non                                                                                                       |

### Limites

- Classification d'intention/résultat par regex et faits : robuste mais grossière ; le journal d'audit du 2026-12-20 sur la démo relevait 225 `outcome=MESSAGE` sans `Message` (données de démo anciennes, mais illustre qu'un outcome n'est pas une preuve de message).
- Pas de « résumé d'appel » produit ni de « suggestion après appel ».
- Les messages/demandes ne sont pas transformés en décisions structurées : ce sont des `Message` à marquer `DONE`.

## 6.4 CRM et mémoire client

### Ce qui existe

- **Identité** : `Customer` par restaurant, téléphone unique par restaurant, `CustomerIdentity` (téléphone/e-mail/ autres), normalisation, recherche multi-variantes, fusions avec audit (`customer-merge.service.ts`, 1 820 lignes, idempotence, prévisualisation, résolution des préférences) et RGPD (export/effacement/opposition, consentements).
- **Historique** : timeline (`CustomerTimelineEvent`) + projection des réservations ; visites calculées (états `HONORED`, `SEATED`, `CONFIRMED` passés non annulés), `noShows365d`, `lastVisitAt` ; métriques `CustomerMetricSnapshot` (honored30d/90d/365d, cancelled365d, noShow365d, covers365d, estimatedSpend365d, actualSpend365d, actualLifetimeSpend).
- **Cycle de vie** : `new/active/regular/at_risk/dormant` avec seuils centralisés (3 visites/90 j pour régulier ; à risque après 45 j et >2× l'intervalle médian ; dormant >180 j).
- **Préférences** : 8 clés (`preferred_section`, `preferred_table`, `dietary_restrictions`, `accessibility_needs`, `preferred_language`, `occasion_type`, `service_preference`, `group_pattern`) avec `source`, `confidence`, `confirmedAt`, `expiresAt` ; ne jamais écraser une valeur équipe/confirmée avec une suggestion vocale ; suggestion TTL, non utilisée par la voix tant que non confirmée.
- **Tags** (système + manuels), **segments** (règles bornées, preview, refresh), **notes** masquées selon politique de rôles (`CRM_SENSITIVE_NOTE_ROLES`, défaut OWNER/MANAGER).
- **Profil vocal** : visite, préférence confirmée, tags (8 max), VIP, occasion ; **jamais les notes**.
- **Rapprochement** : par téléphone normalisé et e-mail ; doublons scorés (`/crm/duplicates`), fusion idempotente avec `Idempotency-Key` et rôle OWNER.

### Réponses aux questions

| Question                                      | Réponse                                                                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reconnaître un client fidèle                  | Oui : lookup téléphone + profil vocal + cycle de vie + VIP.                                                                                                                     |
| Identifier un client qui ne revient plus      | Oui : `at_risk`/`dormant` + filtres CRM + relances VIP (90–180 j).                                                                                                              |
| Détecter les préférences récurrentes          | Partiellement : préférences saisies/confirmées, suggestions vocales extraites (non confirmées), statistiques de visites ; pas d'inférence automatique de préférence sans revue. |
| Préparer un accueil personnalisé              | Oui : fiche de service (badges), profil vocal (nom, visites, préférences), TonightCard (VIP/réguliers).                                                                         |
| Retrouver l'origine d'une préférence          | Oui : `source` (MANUAL/RESERVATION/VOICE_SUGGESTION/POS/IMPORT), `confidence`, `confirmedAt`, timeline.                                                                         |
| Distinguer information confirmée et déduction | Oui dans le modèle et pour la voix ; **partiellement** dans l'UI (badges/fiche), les suggestions vocales restent séparées.                                                      |
| Proposer une action de fidélisation           | Oui via campagnes/segments/relances VIP/fill ; pas de « prochaine meilleure action » par client.                                                                                |
| Relier les interactions entre canaux          | Oui par la timeline (réservations, appels, messages, cartes cadeaux, marketing, PRÉFÉRENCES) ; pas d'unification temps réel multi-canal conversationnel.                        |

### Limites

- `lastSeenAt`/`visitCount` legacy existent encore à côté des métriques recalculées ; le code indique que les écrans utilisent les nouvelles (à vérifier écran par écran).
- Dépense « réelle » = tickets POS importés (CSV) ; l'estimation reste `estimatedRevenue`/`confirmedRevenue` des réservations.
- Consentements : marketing par canal et transactionnel séparés ; l'historique de preuve de consentement est conservé (`MarketingPermissionEvent`, `CustomerConsent`).

## 6.5 Marketing et campagnes

### Ce qui existe

- **Permissions & consentement** : par canal (EMAIL/SMS/WHATSAPP), événements, opposition/suppression, opt-out public tokenisé, rétention, purge ; consentements transactionnels pour les messages de service.
- **Segments** : constructeur borné (20 conditions), aperçu serveur, rafraîchissement du nombre.
- **Campagnes** : brouillon → `READY` → `SCHEDULED` → `SENDING` → `SENT`/`FAILED`/`CANCELLED`, avec `PAUSED` automatique si le service visé devient complet (`marketing-campaign.worker.ts:650`) ; audience figée par membres (`CampaignAudienceMember`), messages `CampaignMessage` avec statuts, claims avant provider, plafond e-mail quotidien, `MAX_SENDS_PER_FREQUENCY_WINDOW`, suppression/opposition relues avant envoi, réconciliation des callbacks provider.
- **Automatisations** : `AFTER_FIRST_HONORED`, `DORMANT` (≥30 j inactif paramétrable), `BIRTHDAY` (daysBefore paramétrable) → création de campagne snapshot, dispatchs dédupliqués (client+trigger), priorité et ordre, scan horaire.
- **Remplissage de service** : prévision des places vides (médiane des arrivées tardives), audience par paliers (CRÉNEAU 30 %, RÉGULIER 15 %, CONNU 8 %, SANS VISITE 3 % — probabilités posées à la main), exclusions même jour/±7 j, témoin 30 % (min 20 clients), budget e-mail, coût estimé si tarif, aperçu, création de campagne, suggestions 7 jours, dismiss 7 jours.
- **Relances VIP** : sélection hebdo lundi 10 h (VIP, dernière visite 90–180 j, sans relance en cours), campagne à valider, e-mail après validation, ancien SMS bloqué.
- **Attribution** : liens tokenisés, clics, conversions locales (réservation rattachée), rapport CSV, statistiques par campagne, témoin.
- **Contenu** : génération de contenu ? Vérifié : pas de génération IA de texte marketing hors Companion `draft_campaign` (brouillon ancré) et templates avec variables. Les « suggestions » de message sont des modèles par objectif côté dashboard (`campaigns/new`), pas un modèle génératif.

### Réponses aux questions

| Question                               | Réponse                                                                                                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identifier une date à remplir          | Oui : `fill-suggestions` (7 jours, midi/soir, capacité/dispo/historique/campagnes en cours).                                                                        |
| Trouver une audience pertinente        | Oui : paliers de remplissage ou segments bornés, avec exclusions et consentements.                                                                                  |
| Préparer une campagne automatiquement  | Oui en mode assisté : aperçu + création de brouillon via validation (ou Companion → brouillon).                                                                     |
| Estimer sa portée                      | Oui : audience calculée, exclusions par motif, témoin.                                                                                                              |
| Estimer son coût                       | Oui si tarif daté disponible ; sinon `NOT_AVAILABLE`. Plafond e-mail quotidien.                                                                                     |
| Proposer un horaire d'envoi            | Heure d'envoi configurée pour les automations (`sendHour`), pas de recommandation d'horaire optimisé.                                                               |
| Suspendre une campagne devenue inutile | Oui : `PAUSED` automatique quand le service visé est complet (worker, avant chaque lot), annulation possible ; contrôle « service plein » aussi à la planification. |
| Mesurer ses résultats                  | Oui : livrés/acceptés/échecs/conversions, attribution locale, rapport, témoin (pas de calcul d'effet causal automatisé).                                            |
| Évaluer les performances passées       | Oui : rapport de campagne et compteurs ; pas de classement ni de recommandation apprise.                                                                            |

### Limites

- Les envois sont coupés par défaut (`MARKETING_SENDS_ENABLED=false`) ; toute promesse commerciale dépend d'un pilote.
- Le calcul de coût dépend d'un catalogue de tarifs saisi par script (`import-usage-tariffs`), pas d'une facturation en temps réel.
- Les probabilités de palier ne sont pas mesurées ; le témoin permet justement de les valider plus tard.
- Politique de fréquence et suppressions : présentes ; pas de moteur d'arbitrage entre plusieurs campagnes concurrentes (priorité simple dans les automations).

## 6.6 Pilotage et analyse

### Ce qui existe

- `/dashboard/stats` (période today/7d/30d) : appels, réservations comptées (`CONFIRMED/SEATED/HONORED`), couverts, CA estimé (confirmé sinon estimé), taux de conversion = réservations liées à un appel / appels (plafonné 100 %), taux de réponse, `revenue_recovered` (proxy : panier moyen × appels récupérables), canaux.
- `/dashboard/analytics` : séries par jour/heure (réservations prises).
- `/dashboard/empty-slots` : 7 jours, ouverture, seuil <3 réservations, CA à risque = (3−n)×panier moyen 30 j.
- `/dashboard/no-show-stats` : 90 jours, taux, CA perdu, groupe avec SMS (usage `SMS_SEGMENTS` source `reservation_reminder`) vs sans SMS, `impact` si ≥5 dans chaque groupe.
- `/analytics/roi` : ROI mensuel, commissions estimées économisées, coût formule.
- Appels : performance riche (voir 6.3), période fuseau restaurant, comparaison période précédente ajustée du temps écoulé, séries, heatmap, motifs/résultats, durée, après horaires, transferts, messages.
- Connect/widget : visites uniques, conversions, provenances, QR par support, réservations attribuées, montants nets/estimations.
- Rapports : email du soir (flags), rapport de campagne, export CSV.

### Dictionnaire des indicateurs (extrait ; voir aussi `09-MEMORY-AND-DATA.md`)

| Indicateur                 | Définition réelle (code)                                                                   | Source                | Période / fuseau                                                                            | Inclus / exclus                                       | Utilisé par                               | Fiabilité / divergences                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Réservations comptées      | `state ∈ {CONFIRMED, SEATED, HONORED}`                                                     | `Reservation`         | Selon écran : `createdAt` (Pilotage/Companion stats) ou `reservedAt` (Ce soir, jours creux) | Exclut annulées, no-show, attente, échouées, expirées | Pilotage, Companion, Ce soir              | Le Pilotage ne filtre pas `isTest` ; Companion oui (`catalog.ts`) — divergence potentielle                     |
| Couverts                   | Somme `partySize` des réservations comptées                                                | idem                  | idem                                                                                        | idem                                                  | idem                                      | idem                                                                                                           |
| CA estimé                  | Somme `confirmedRevenue ?? estimatedRevenue`                                               | idem                  | idem                                                                                        | idem                                                  | Pilotage, Companion                       | Estimation, pas encaissement ; arrondi euros                                                                   |
| Taux de conversion         | `min(100, arrondi(100 × réservations avec callId / appels))`                               | `Call`, `Reservation` | `createdAt`, période `periodStart` (heure serveur)                                          | Appels avec ou sans outcome                           | Pilotage, Companion (`reservation_stats`) | Ne mesure que les réservations téléphoniques ; plafonné ; période en fuseau serveur (Europe/Paris en pratique) |
| Taux de no-show            | `NO_SHOW / (CONFIRMED+SEATED+HONORED+NO_SHOW)` sur réservations passées créées depuis 90 j | `Reservation`         | 90 j, `reservedAt < now`, `createdAt ≥ since`                                               | Exclut annulées/échouées/expirées                     | Companion `no_shows` / widget             | Groupes SMS via `UsageEvent` ; exclut les rappels sans preuve durable ; min 20 réservations pour conclusion    |
| Appels                     | Compte `Call`                                                                              | `Call`                | Fuseau restaurant (page Appels) / heure serveur (Pilotage)                                  | Inclut tous                                           | Pilotage, Appels, Companion               | Périmètres de période différents : `periodStart` (serveur) vs `resolveCallsPeriod` (restaurant)                |
| Places vides prévues       | `max(0, free − médiane(arrivées tardives comparables))`                                    | Réservations, tables  | 12 semaines, même jour/service, même délai avant service                                    | `isTest: false`, états comptés                        | Suggestions remplissage                   | Médiane sans saison/fériés/annulations ; ≥4 services requis                                                    |
| Panier moyen (jours creux) | Moyenne `confirmedRevenue ?? estimatedRevenue` des réservations comptées 30 j              | `Reservation`         | 30 j avant aujourd'hui                                                                      | mêmes états                                           | Empty slots                               | 0 si pas d'historique ; CA à risque = heuristique seuil 3                                                      |
| CA perdu (no-show)         | Somme `confirmedRevenue ?? estimatedRevenue` des NO_SHOW                                   | `Reservation`         | 90 j                                                                                        | NO_SHOW passés                                        | Companion/widget                          | Estimation, pas une perte comptable                                                                            |

### Divergences et points d'attention

1. `periodStart` dans `dashboard.routes.ts` utilise `new Date().setHours(0,0,0,0)` (fuseau du serveur, Europe/Paris en pratique) alors que la page Appels et les campagnes utilisent explicitement le fuseau du restaurant (`restaurant.timezone`). Pour un restaurant hors Europe/Paris, les fenêtres diffèrent.
2. Les statistiques dashboard n'excluent pas `isTest`, contrairement à Companion (`catalog.ts`), au remplissage, au marketing et à la plupart des lectures récentes. Si le test de réservation est utilisé, les chiffres peuvent être pollués.
3. La page Appels et Pilotage ne calculent pas le taux de conversion de la même façon (Pilotage : réservations liées/appels ; Appels : `summary` avec `linkedReservations`, `confirmedReservations`).
4. Le Companion `call_stats` compte `byOutcome.RESERVED` comme appels terminés par réservation, y compris annulées depuis, alors que Pilotage ne compte que les réservations encore valables — le prompt de l'outil le signale explicitement.
5. Le résumé de la page Appels (fichiers non suivis) ne couvre que la période sélectionnée, tandis que le panneau demandes est global (`pending`/`done` toutes périodes) : choix explicite documenté dans le composant.

## 6.7 Connect, widget et distribution

### Ce qui existe

- **Connect** : site public par restaurant (slug/adresse), éditeur de site (sections, carte, identité, publication versionnée avec contrôle de révision), liens et QR par support (7 supports + général), provenance transmise (UTM, source, QR), suivi de visite anonyme (identifiant Redis 24 h, compteurs 32 jours), performances (visites, conversions, réservations attribuées), SEO/JSON-LD, Google Places (lecture), fiche restaurant, widget embarqué et formulaire `/book`.
- **Widget** : page autonome, aperçu dashboard sans réservation, modes d'intégration, statistiques d'ouverture, QR.
- **Distribution** : fondation provider-neutral (connexions, snapshots de disponibilité, runs, liens de réservation, inbox webhook), **sans adaptateur ni worker** ; `DISTRIBUTION_ENABLED=false` ; aucune synchronisation réelle possible.
- **MCP / OpenAI Reserve** : serveur MCP (12 outils), OAuth, scopes ; feed OpenAI Reserve présent ; accord marchand non confirmé.
- **Synchronisation** : Connect lit les disponibilités en temps réel via le moteur ; horaires/fermetures/menus lus depuis la base ; pas de synchronisation vers des tiers (distribution non branchée).

### Ce qui peut être synchronisé / incohérences détectables

- Oui : disponibilités, horaires, fermetures, informations pratiques, menus/carte, photos, réservations (temps réel côté Suppernote).
- Non : publication vers Google/Meta/plateformes (pas d'adaptateur) ; pas de détection programmée d'incohérence fiche/site (un score Connect existe : `connect-score.service.ts`, complétude de la fiche).
- La provenance multi-supports est suivie mais pas reliée à une décision.

## 6.8 Expériences, événements et cartes cadeaux

- **Expériences** : catalogue Pro, sessions avec capacité, réservation avec advisory lock PostgreSQL, snapshot de prix, checkout Stripe Connect, remboursements à l'annulation, worker d'expiration, page dashboard. Flags `EXPERIENCES_ENABLED=false`, `EXPERIENCE_BOOKING_ENABLED=false`. Pas de recommandation ni de détection d'offre incomplète (le dashboard affiche l'état de préparation et la recette brute à pleine capacité).
- **Événements** : catalogue, sessions/tarifs, jauge atomique, commandes, billets hashés, check-in, liste d'attente ordonnée, remboursement/annulation **locaux** ; paiement et distribution désactivés (`EVENTS_ENABLED=false`). Worker d'expiration.
- **Cartes cadeaux** : cartes, packs, contributions, rédemption, remboursements, Stripe, emails de livraison (outbox), rappels d'expiration (worker), suggestion de montant par règles, suggestion de créneaux pour utiliser une carte (`gift-card-slots.service.ts` réutilise la disponibilité capacité-aware !), suivi financier/export. Détection d'offres incomplètes : non ; rapprochement client/automatisations : partiel (timeline, CRM).
- **Pilote/désactivé** : expériences et événements sont locaux/pilote ; cartes cadeaux dépendent de la config Stripe (sandbox démo selon la doc).

## 6.9 Avis et e-réputation

- Feedback **privé** post-visite par e-mail (J+1 après `HONORED` via outbox, consentement/e-mail, plafond 10 tentatives/jour, désinscription), score 1–5 + commentaire, note ≤2 → tâche de récupération `OPEN` (priorité, échéance ?), transitions humaines `OPEN → IN_PROGRESS → RESOLVED/DISMISSED` avec motif et note, expiration des demandes 15 min worker, page dashboard avec synthèse des 100 derniers avis.
- **Pas** d'intégration Google/TripAdvisor/plateformes, pas de collecte d'avis public, pas de génération de réponse (le dashboard permet la note de clôture), pas de publication, pas de détection de problèmes récurrents par thème.
- Demandes créées automatiquement (outbox) ou à la main (route) ; le site public de feedback est une page tokenisée sans lien vers une plateforme.

## 6.10 Caisse, paiement et exploitation

- **POS** : fondation provider-neutral ; import de **fichiers CSV/JSON** de tickets (nouveau, P6) avec reconnaissance de colonnes par IA (`imports/column-ai.ts`, formes masquées, jamais les valeurs) et repli sans IA ; normalisation montants, hash, curseur, matcher réservation-ticket (`ReservationCheckMatch`), revue manuelle des matchs, page `/dashboard/caisse`. Connecteurs fournisseurs **non implémentés**, `POS_CONNECTORS_ENABLED=false`.
- **Paiements** : Stripe (abonnements, cartes cadeaux, expériences, protection réservation), webhooks signés, idempotence, remboursements.
- **Ce qui n'existe pas** : commandes, stocks, coûts matière, recettes par plat, marge, prévision des besoins, historique d'achats exploitable au-delà des tickets importés ; pas de P&L. `CustomerMetricSnapshot.actualSpend*` dépend uniquement des tickets POS importés.
- **Ne pas déduire** une gestion financière complète de `estimatedRevenue`/`confirmedRevenue` : ce sont des estimations de panier, pas des encaissements.

## 6.11 Multi-établissements et équipe

- **Comptes** : `RestaurantAccount`, `RestaurantAccountMembership` (site ou compte), `RestaurantAccountBilling`, rôles `OWNER/MANAGER/STAFF/READ_ONLY/ORG_MEMBER`, `siteStatus` (actif/suspendu/archivé), sélection de site dans le dashboard (cookie/header), isolation par `restaurantId` sur toutes les requêtes.
- **Permissions** : politique de rôles par route (`role-policy.ts`) — STAFF limité aux routes de service, READ_ONLY lecture sauf routes direction, OWNER pour facturation/équipe/établissements ; capabilities de formule par restaurant (`PLAN_ENTITLEMENTS`, override ConfigCat).
- **Équipe** : invitations Clerk, changement de rôle, transfert de propriété, retrait, journal d'audit membership.
- **CRM multi-site** : `CustomerGroupProfile`/`CustomerGroupMembership` (consentement explicite, flag off), téléphones masqués dans les vues groupe.
- **Ce qui manque** : aucune **vue consolidée** multi-établissements (pas de routes account-level d'agrégation : `dashboard`, `analytics`, `calls` lisent tous `restaurantId` d'un site). Le sélecteur de site change de site. Pas de comparaison entre sites, pas de coordination de tâches, pas de notification inter-sites. La supervision intelligente d'un groupe exigerait : agrégats par compte, rôles de groupe, consentements inter-sites, et un centre de décisions « groupe ».
