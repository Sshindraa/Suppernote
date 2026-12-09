# Léa enregistre un retard annoncé au téléphone

Date : 2026-12-09 · Statut : validé par Hamza le 2026-12-09, avec les corrections de relecture (points 1 à 3 et points secondaires) · Branche : `feat/lea-retard-telephone`

## Pourquoi

Pendant le service, un client appelle pour dire « j'aurai vingt minutes de retard ». Aujourd'hui
Léa répond qu'elle ne peut pas le noter (consigne explicite dans `structured-turn/prompt.ts`) et
l'équipe n'en sait rien. La capacité existait en juillet (`reportDelay`, mode à outils) et a disparu
avec la suppression de ce mode le 2026-10-03 (#395). Le Service Copilot lit toujours l'événement
`reservation_delay_reported`, mais plus rien ne l'écrit.

Objectif : le retard annoncé par téléphone arrive à l'équipe, là où elle travaille pendant le
service, quelle que soit la formule.

## Objectifs

- Léa reconnaît qu'un appelant annonce un retard, retrouve sa réservation du jour, enregistre le
  retard et le lui confirme.
- L'équipe voit une étiquette « Retard annoncé » sur la réservation, dans le carnet
  (`/dashboard/reservations`), le planning et le plan de salle, pour **toutes les formules**.
- Les restaurants Pro gardent en plus la carte du copilote « X annonce N min de retard » avec
  « Analyser l'impact » (déjà existante, inchangée).

## Hors périmètre

- Notification sonore ou push (décision : notifications plus tard, avec l'app).
- Décaler l'heure de la réservation ou libérer la table automatiquement.
- Annulation ou modification de réservation par téléphone.
- Signalement d'un retard par SMS, web ou MCP.

## Ce qui serait un échec, même si ça « marche »

- Léa promet de garder la table, ou dit que la réservation est déplacée.
- Le retard est attaché à la mauvaise réservation (homonyme, autre client à la même heure).
- Léa enregistre un retard que l'appelant n'a pas annoncé (une question « vous gardez la table
  combien de temps ? » n'est pas un retard).
- Un nom ou un numéro de téléphone apparaît dans les logs.
- Le parcours de réservation existant se dégrade (bench) ou la latence augmente de façon mesurable.

## Contraintes

- Consignes du prompt rédigées en principes, sans phrase à réciter (règle voix).
- Pas de réglage par restaurant : actif pour tous dès la mise en prod.
- Aucun changement de schéma de base : on réutilise `reservation_audit_logs`.
- Champs API seulement ajoutés (contrat additif), aucun renommage.
- Pas de changement de modèle LLM.
- Bench au minimum : scénarios ciblés, un essai, puis un vrai appel de Hamza après livraison.

## Approches considérées

1. **Minimum** : Léa écrit l'événement, seule la carte copilote (Pro, page d'accueil) l'affiche.
   Rapide, mais invisible depuis le plan de salle et pour les clients Essential.
2. **Retenue par Hamza** : (1) + étiquette sur la réservation dans carnet, planning et plan de
   salle, pour toutes les formules. Coût modéré, pas de migration, l'information arrive là où
   l'équipe regarde.
3. **Complète** : (2) + alerte sonore/push + décalage automatique. Écartée : notifications
   prévues avec l'app, et le copilote ne déplace jamais une réservation sans l'équipe.

## Conception

### 1. Léa (tour structuré)

- `schema.ts` : nouvelle action `report_delay` dans `STRUCTURED_TURN_ACTIONS` et nouveau champ
  `delayMinutes` (entier, `0` sauf pour `report_delay`), placé à côté de `message`, avant `say`.
- `prompt.ts` :
  - retirer « signaler un retard » de la ligne « Limites » ;
  - décrire `report_delay` en principe : l'appelant annonce lui-même qu'il arrivera en retard à
    une réservation existante et donne une durée ; `say` vide, le résultat sera fourni ;
    sans durée, demander combien de temps ; ne jamais promettre de garder la table ni annoncer de
    changement de réservation ; une question sur la tolérance n'est pas un retard.
  - Les consignes propres au restaurant (déjà dans le prompt) restent la seule source sur la
    tolérance de retard.
- `fact-guards.ts`, `authorizeStructuredAction` : `report_delay` autorisé seulement si
  `1 ≤ delayMinutes ≤ 90`, compréhension non douteuse, confiance non faible (garde existant des
  actions à effet), une seule fois par appel tant que le retard n'a pas changé.
- Durées (relecture, point 2) : un petit retard (« deux minutes ») s'enregistre comme les autres,
  sans redemander. Au-delà de 90 minutes, ce n'est plus un retard mais un changement d'horaire :
  le prompt demande de proposer le message ou le gérant, sans `report_delay` et sans redemander la
  durée ; le garde refuse aussi `report_delay` au-delà de 90 (filet de sécurité). Une durée absente
  (`0`) est demandée à l'appelant.
- `engine.ts` : `filler?.expectLongWait('report_delay')` (vraie vérification en base, seul cas
  où un mot d'attente est justifié) et `case 'report_delay'` → `mgr.recordReportedDelay(session, { delayMinutes,
  customerName: draft.customerName, time: draft.time })`, puis second passage qui formule la
  réponse à partir du résultat (comme `take_message`).

### 2. Retrouver la réservation (`manager.ts`, nouvelle méthode)

Candidats : réservations du restaurant aujourd'hui (fuseau du restaurant), état `PENDING` ou
`CONFIRMED`, `startsAt` entre maintenant − 2 h et la fin de la journée.

1. Numéro appelant (`session.from`, `normalizePhone` de `@suppernote/shared`) égal à
   `customerPhone` d'**un seul** candidat → cette réservation.
   Le numéro peut manquer (numéro masqué) ou ne pas être un téléphone (`demo-navigateur`) : on
   passe alors à l'étape 2.
2. Sinon, il faut **le nom ET l'heure, donnés par l'appelant** (brouillon `customerName` et
   `time`) : égalité normalisée du nom (casse, accents, espaces) et même heure de début, avec
   **un seul** candidat → cette réservation. Le nom seul ne suffit jamais (relecture, point 3).
3. Sinon : résultat « réservation non identifiée » → Léa demande ce qui manque (le nom ou l'heure
   de la réservation). Au second échec, elle propose le message ou le gérant
   (`managerRecoveryOffer`, comportement existant).

Confidentialité (relecture, point 3) : le résultat transmis au second passage ne contient
l'heure de la réservation que si elle a été retrouvée par le numéro (Léa peut la rappeler, ce qui
permet au client de corriger une erreur). Retrouvée par nom et heure, le résultat ne contient
aucune donnée de la réservation au-delà de ce que l'appelant a dit ; Léa n'en annonce rien.

Échec d'enregistrement : le résultat dit que le retard n'a pas pu être transmis ; Léa le dit et
propose le message ou le gérant. Elle n'annonce jamais « l'équipe est prévenue » sans succès réel.

Enregistrement : `AuditLogService.record({ event: 'reservation_delay_reported', reservationId,
actor: 'voice:caller', actorHash, correlationId: session.callLegId, metadata: { delayMinutes,
source: 'voice' } })` — même forme qu'en juillet, déjà lue par le copilote.

Appel de démonstration (`session.demo`) : rien n'est écrit ; le résultat dit que le retard serait
transmis à l'équipe.

Logs : uniquement identifiants (appel, réservation) et stratégie (`caller_phone` / `name`), jamais
nom ni numéro.

### 3. API (champ additif)

`reportedDelay: { minutes: number; reportedAt: string; expectedAt: string } | null` ajouté à :

- `FloorPlanService.getPlanning` (planning et plan de salle), sur le modèle de la lecture
  `reservation_seated` déjà présente ;
- `GET /v2/reservations/day` (carnet).

Règle : dernier `reservation_delay_reported` de la réservation ; non `null` seulement si l'état
est `PENDING` ou `CONFIRMED`. `null` si la réservation est installée (`SEATED`), annulée, marquée
non venue ou terminée.

Heure d'arrivée prévue (relecture, point 1), calculée côté serveur, jamais par Léa :
`expectedAt = max(startsAt, reportedAt) + minutes`. Appel à 19 h 50 pour 20 h, « 20 minutes » →
20 h 20 ; appel à 20 h 15 pour 20 h, « 20 minutes » → 20 h 35.

### 4. Dashboard

Étiquette « Retard annoncé · vers 20 h 20 » (tokens du design system, icône `lucide-react`),
sur la ligne du carnet, la carte du planning et la réservation à venir de la table dans le plan de
salle. Aucune action nouvelle : pour Pro, la carte copilote existante garde « Analyser l'impact ».

## Vérification

- Tests unitaires : autorisation `report_delay` (1 et 90 acceptés, 0 et 91 refusés, doute,
  confiance), identification (numéro unique, numéro masqué, nom + heure unique, nom seul refusé,
  homonymes, aucun candidat, démo), heure absente du résultat quand l'identification vient du nom,
  dispatch moteur, échec d'enregistrement → résultat d'échec transmis (pas de « prévenu »).
- Tests API : `reportedDelay` présent, dernier signalement retenu, `expectedAt` avant et après
  l'heure de réservation, `null` une fois installé, annulé ou non venu.
- Test dashboard : étiquette affichée / absente.
- Bench `voice-structured-bench.ts` (`BENCH_ONLY`, un essai, configuration Luna de prod) :
  retard avec numéro reconnu, retard sans durée, retard sans réservation, question sur la tolérance
  (ne doit pas déclencher `report_delay`), plus les scénarios de réservation existants pour
  vérifier l'absence de régression et de surcoût de latence.
- Après déploiement : un vrai appel de Hamza sur Chez Suppernote avec une réservation du jour.

## Laissé au développeur

- Libellés exacts de l'étiquette et emplacement précis dans chaque vue.
- Découpage des commits.

## Ordre de fusion

Le carnet (`codex/carnet-service`) d'abord, puis la continuité de conversation
(`codex/voice-conversation-continuity`), et ce chantier en dernier, remis à jour sur les deux.

## Points d'attention

- La branche `codex/voice-conversation-continuity` modifie aussi `structured-turn/` (4 fichiers) :
  risque de conflit à la fusion.
- La branche `codex/carnet-service` (non poussée, dossier principal) modifie
  `reservation.routes.ts` : risque de conflit sur `/v2/reservations/day`.
- Le runbook `service-copilot-pilot.md` décrit déjà un test par appel ; il redevient exécutable.
