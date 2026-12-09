# Léa enregistre un retard annoncé au téléphone — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Léa reconnaît un retard annoncé au téléphone, l'attache à la bonne réservation du jour via l'événement `reservation_delay_reported`, et l'équipe voit « Retard annoncé · vers 20 h 20 » dans le carnet, le planning et le plan de salle, pour toutes les formules.

**Architecture:** Nouvelle action `report_delay` du tour structuré, exécutée par `CallSessionManager.recordReportedDelay` qui délègue à un module pur `delay-report.ts` (identification + fait transmis au second passage). Lecture côté API par un helper partagé `reportedDelaysFor` branché sur `getPlanning` et `findDaySnapshot` (champ additif `reportedDelay`). Un composant d'étiquette côté dashboard.

**Tech Stack:** Fastify 5, Prisma 6, Vitest, Next.js 16 / React 19, Tailwind tokens, lucide-react.

**Spec:** `docs/superpowers/specs/2026-12-09-lea-retard-telephone-design.md`

## Global Constraints

- Travailler dans `/Users/hamza/Projects/Suppernote-lea-retard`, branche `feat/lea-retard-telephone` (jamais dans le dossier principal).
- Aucun changement de schéma Prisma ; seulement `reservation_audit_logs`, événement `reservation_delay_reported`, `metadata: { delayMinutes, source: 'voice' }`, `actor: 'voice:caller'`.
- Contrat API additif : ajouter `reportedDelay`, ne rien renommer ni retirer.
- Bornes : `1 ≤ delayMinutes ≤ 90`. Au-delà de 90 : pas d'enregistrement, message ou gérant.
- `expectedAt = max(startsAt, reportedAt) + minutes`, calculé côté serveur.
- `reportedDelay` non `null` seulement si l'état est `PENDING` ou `CONFIRMED`.
- Identification : numéro appelant unique, sinon nom ET heure donnés par l'appelant, jamais le nom seul.
- Prompt : principes, aucune phrase à réciter ; ne jamais promettre de garder la table ni annoncer un changement de réservation.
- Logs : identifiants et stratégie seulement, jamais nom ni numéro.
- Appel de démonstration (`session.demo`) : rien n'est écrit.
- Aucun réglage par restaurant, aucun flag.
- Copie française au vouvoiement ; Tailwind par tokens (`bg-…`, `text-muted-foreground`) ; icônes `lucide-react` ; `cn()`.
- Prettier : `semi`, `singleQuote`, `trailingComma=all`, `printWidth=100`.

## Review Focus

1. Numéro appelant vide, `anonymous` ou `demo-navigateur` : l'identification passe au nom + heure sans lever d'exception (Task 2, test `numéro inexploitable`).
2. Réservation sans `customerPhone` ni `customerName` en base : ignorée proprement (Task 2, test `candidats incomplets`).
3. Appel peu après minuit ou serveur en UTC : « aujourd'hui » se calcule dans le fuseau du restaurant (Task 2, test `fuseau du restaurant`).
4. Deux retards dans le même appel, durées différentes : le second s'enregistre, le même retard répété est refusé, l'API retient le dernier (Task 1 test `dernier signalement`, Task 3 test `already_reported`).
5. Question sur la tolérance (« vous gardez la table combien de temps ? ») ou retard annoncé pendant une nouvelle réservation : pas de `report_delay` (Task 5, scénarios de banc).

---

### Task 1: Lecture du retard côté API

**Files:**

- Create: `apps/api/src/modules/reservations/reported-delay.ts`
- Create: `apps/api/src/modules/reservations/__tests__/reported-delay.test.ts`
- Modify: `apps/api/src/modules/floor-plan/floor-plan.service.ts` (type `PlanningReservation` l. 89, mapping final de `getPlanning` l. ~652)
- Modify: `apps/api/src/modules/reservations/reservation.service.ts` (`findDaySnapshot`)
- Test: `apps/api/src/modules/floor-plan/__tests__/floor-plan.service.test.ts`, `apps/api/src/modules/reservations/__tests__/reservation.routes.test.ts`

**Interfaces:**

- Produces:

  ```ts
  export type ReportedDelay = { minutes: number; reportedAt: string; expectedAt: string };
  export async function reportedDelaysFor(
    client: { reservationAuditLog: Pick<Prisma.ReservationAuditLogDelegate, 'findMany'> },
    reservations: ReadonlyArray<{ id: string; state: string; startsAt: Date | null }>,
  ): Promise<Map<string, ReportedDelay>>;
  ```

  `PlanningReservation.reportedDelay: ReportedDelay | null` et chaque ligne de `findDaySnapshot` gagne `reportedDelay: ReportedDelay | null`.

- [ ] **Step 1: Écrire les tests de `reportedDelaysFor`** (client Prisma simulé, `findMany` renvoyant des logs triés `createdAt desc`) :
  - `appel avant l'heure` : startsAt 20:00, log 19:50 `{delayMinutes: 20}` → `{ minutes: 20, reportedAt: '…19:50…', expectedAt: '…20:20…' }`.
  - `appel après l'heure` : startsAt 20:00, log 20:15 `{delayMinutes: 20}` → `expectedAt` 20:35.
  - `dernier signalement` : logs 19:40 (10 min) et 19:55 (25 min) → minutes 25.
  - `états exclus` : `SEATED`, `HONORED`, `CANCELLED`, `NO_SHOW`, `FAILED`, `EXPIRED` → absents de la Map ; `PENDING` et `CONFIRMED` présents.
  - `metadata invalide` : `delayMinutes` absent ou non entier → ignoré.
  - `aucune réservation` → Map vide sans appel à `findMany`.
- [ ] **Step 2: Lancer et voir échouer** — `pnpm --filter @suppernote/api test -- src/modules/reservations/__tests__/reported-delay.test.ts 2>&1 | tail -n 40` → FAIL (module absent).
- [ ] **Step 3: Implémenter `reportedDelaysFor`** : un seul `findMany` (`event: 'reservation_delay_reported'`, `reservationId in` ids des états `PENDING`/`CONFIRMED`, `orderBy createdAt desc`), premier log valide par réservation.
- [ ] **Step 4: Relancer** → PASS.
- [ ] **Step 5: Brancher** `getPlanning` (après la lecture `reservation_seated`, ajouter `reportedDelay: delays.get(r.id) ?? null`) et `findDaySnapshot` (après la transaction, `rows.map((r) => ({ ...r, reportedDelay: delays.get(r.id) ?? null }))`). Ajouter un test dans chaque fichier existant : `getPlanning renvoie reportedDelay` et `GET /v2/reservations/day renvoie reportedDelay` (valeur présente pour une `CONFIRMED`, `null` pour une `SEATED`).
- [ ] **Step 6: Lancer les trois fichiers de test** → PASS ; `pnpm --filter @suppernote/api typecheck 2>&1 | tail -n 20` → aucune erreur.
- [ ] **Step 7: Commit** — `feat(reservations): exposer le retard annoncé (reportedDelay)`.

### Task 2: Identifier la réservation et enregistrer le retard

**Files:**

- Create: `apps/api/src/modules/voice/stream/delay-report.ts`
- Create: `apps/api/src/modules/voice/__tests__/delay-report.test.ts`
- Modify: `apps/api/src/modules/voice/stream/manager.ts` (méthode à côté de `recordCallerMessage`, l. ~824)

**Interfaces:**

- Produces:

  ```ts
  export const DELAY_MIN_MINUTES = 1;
  export const DELAY_MAX_MINUTES = 90;
  export type DelayCandidate = { id: string; startsAt: Date; customerName: string | null; customerPhone: string | null };
  export type DelayMatch =
    | { reservationId: string; strategy: 'caller_phone' | 'name_and_time'; startsAt: Date }
    | { reservationId: null; reason: 'missing_identity' | 'ambiguous' | 'not_found' };
  export function matchDelayReservation(
    candidates: readonly DelayCandidate[],
    input: { callerPhone: string; customerName: string; time: string; timeZone: string },
  ): DelayMatch;
  export type DelayReportOutcome = { recorded: boolean; fact: string };
  export async function recordReportedDelay(
    session: CallSession,
    input: { delayMinutes: number; customerName: string; time: string },
    deps?: { prisma?: typeof db; now?: () => Date },
  ): Promise<DelayReportOutcome>;
  // manager.ts
  async recordReportedDelay(session: CallSession, input: { delayMinutes: number; customerName: string; time: string }): Promise<DelayReportOutcome>;
  ```

  Session : nouveau compteur `session.delayReportFailures?: number` dans `types.ts` (`CallSession`).

- [ ] **Step 1: Écrire les tests de `matchDelayReservation`** :
  - `numéro unique` : un candidat dont `normalizePhone(customerPhone)` = numéro appelant → `{ strategy: 'caller_phone' }`.
  - `numéro sur deux réservations` + nom/heure absents → `{ reservationId: null, reason: 'ambiguous' }`.
  - `numéro inexploitable` : `''`, `'anonymous'`, `'demo-navigateur'` → aucune exception, passage au nom + heure.
  - `nom + heure` : « MARTIN » / « Martin » / « Martín », `time: '20:00'` sur `startsAt` 20:00 Europe/Paris → `{ strategy: 'name_and_time' }`.
  - `nom seul` : `time: ''` → `{ reason: 'missing_identity' }`, même si un seul « Martin » existe.
  - `homonymes même heure` → `ambiguous` ; `aucun candidat correspondant` → `not_found`.
  - `candidats incomplets` : `customerPhone` et `customerName` `null` → ignorés.
- [ ] **Step 2: Écrire les tests de `recordReportedDelay`** (prisma simulé, `now` injecté) :
  - `fuseau du restaurant` : `now` 2026-12-09T23:30Z, restaurant `Europe/Paris` → la requête candidats couvre le 10/12 local, de `now − 2 h` à la fin de journée locale, états `PENDING`/`CONFIRMED`.
  - `succès par numéro` : un `AuditLogService.record` avec `event 'reservation_delay_reported'`, `actor 'voice:caller'`, `correlationId session.callLegId`, `metadata { delayMinutes: 20, source: 'voice' }` ; `recorded: true` ; `fact` contient l'heure locale de la réservation (`20:00`).
  - `succès par nom et heure` : `recorded: true` ; `fact` ne contient ni l'heure ni aucune donnée de réservation au-delà de la durée.
  - `non identifiée` : `recorded: false`, `fact` demande ce qui manque ; au second échec du même appel (`delayReportFailures`), `fact` demande de proposer le message ou le gérant.
  - `démo` : `session.demo = true` → aucun `record`, `recorded: false`, `fact` dit que le retard serait transmis.
  - `échec d'écriture` : `record` rejette → `recorded: false`, `fact` dit que le retard n'a pas pu être transmis et demande de proposer le message ou le gérant ; jamais « prévenue ».
  - `logs sans PII` : le `logger.info` de succès ne reçoit que `callId`, `reservationId`, `strategy`.
- [ ] **Step 3: Lancer** — `pnpm --filter @suppernote/api test -- src/modules/voice/__tests__/delay-report.test.ts 2>&1 | tail -n 40` → FAIL.
- [ ] **Step 4: Implémenter** `delay-report.ts` (fuseau via `restaurant.timezone`, `zonedTimeToUtc` de `floor-plan/availability-capacity-aware.service`, `normalizePhone` de `@suppernote/shared` dans un `try`, normalisation du nom `normalize('NFD')` sans diacritiques, minuscules, espaces réduits). Les `fact` sont des consignes au second passage, rédigées comme les autres résultats d'action du moteur (préfixe « RETARD ENREGISTRÉ » / « RETARD NON ENREGISTRÉ »), sans phrase à dire mot pour mot. Puis la méthode `CallSessionManager.recordReportedDelay` qui délègue.
- [ ] **Step 5: Relancer** → PASS.
- [ ] **Step 6: Commit** — `feat(voice): identifier la réservation et enregistrer un retard annoncé`.

### Task 3: Action `report_delay` dans le tour structuré

**Files:**

- Modify: `apps/api/src/modules/voice/stream/structured-turn/schema.ts` (`STRUCTURED_TURN_ACTIONS` l. 55, `StructuredTurnOutput` l. 76, schéma JSON l. ~140, parseur l. ~180 et ~206, sortie après action l. ~264)
- Modify: `apps/api/src/modules/voice/stream/structured-turn/fact-guards.ts` (`authorizeStructuredAction` l. ~768, état `StructuredTurnState`)
- Modify: `apps/api/src/modules/voice/stream/structured-turn/engine.ts` (dispatch l. ~1325, filler l. ~1076)
- Modify: `apps/api/src/modules/voice/stream/voice-filler.ts` (`VoiceFillerAction` l. 50, correspondance l. 163)
- Modify: `apps/api/src/modules/voice/stream/structured-turn/prompt.ts` (consignes d'action et ligne « Limites »)
- Test: `apps/api/src/modules/voice/__tests__/structured-turn-units.test.ts`, `structured-turn-engine.test.ts`, `voice-filler.test.ts`

**Interfaces:**

- Consumes: `CallSessionManager.recordReportedDelay` et `DELAY_MIN_MINUTES` / `DELAY_MAX_MINUTES` (Task 2).
- Produces: `'report_delay'` dans `StructuredTurnAction` ; `StructuredTurnOutput.delayMinutes: number` (0 hors `report_delay`) ; `StructuredTurnState.reportedDelayMinutes?: number` ; `VoiceFillerAction` inclut `'report_delay'` (clip `lookup`).

- [ ] **Step 1: Écrire les tests unitaires** :
  - schéma : `delayMinutes` de type `integer`, placé **après** `say` (avec `message`) dans `properties` et `required` ; le parseur rejette une sortie sans `delayMinutes` entier ; la sortie après action vaut `delayMinutes: 0`.
  - garde : `report_delay` avec 1 et 90 → autorisé ; 0 et 91 → `{ allowed: false, reason: 'delay_out_of_range' }` ; `understanding: 'doubtful'` → `doubtful_understanding` ; `confidence: 'low'` → `low_confidence` ; `state.reportedDelayMinutes === output.delayMinutes` → `already_reported` ; durée différente → autorisé.
  - filler : `expectLongWait('report_delay')` choisit un clip `lookup`.
- [ ] **Step 2: Écrire les tests moteur** (mgr simulé avec `recordReportedDelay: vi.fn()`) :
  - `report_delay` autorisé → `recordReportedDelay(session, { delayMinutes: 20, customerName, time })` appelé une fois ; le `fact` est passé au second passage ; `state.reportedDelayMinutes = 20` seulement si `recorded: true`.
  - `recorded: false` → `reportedDelayMinutes` inchangé ; le second passage reçoit le `fact` d'échec.
  - `report_delay` refusé (91) → `recordReportedDelay` non appelé.
  - `retard refusé, réponse utile` : sortie `report_delay` avec `delayMinutes: 120` → `recordReportedDelay` non appelé ; le second passage est lancé et reçoit un résultat qui dit que ce n'est plus un retard mais un changement d'horaire, de proposer le message ou le gérant et de ne pas redemander la durée ; Léa ne se tait pas (`say` du second passage prononcé).
  - `retard déjà enregistré` : `state.reportedDelayMinutes = 20`, sortie `report_delay` 20 → `recordReportedDelay` non appelé ; le second passage reçoit un résultat qui dit que ce retard est déjà enregistré pour cet appel et qu'il suffit de le confirmer.
  - `parcours de réservation, aucun appel modèle en plus` : sur un tour `create_reservation`, `mgr.streamStructuredCompletion` est appelé exactement autant de fois que sur `main` (relever le nombre sur `main` avant de modifier le moteur).
- [ ] **Step 3: Lancer les trois fichiers** → FAIL.
- [ ] **Step 4: Implémenter.** Moteur : quand la garde refuse `report_delay`, le résultat transmis au second passage dépend de la raison (`delay_out_of_range` : changement d'horaire, message ou gérant, ne pas redemander la durée ; `already_reported` : déjà enregistré, confirmer simplement) au lieu du générique « Action … non exécutée ». Prompt, en principes :
  - retirer « ni signaler un retard » de la ligne « Limites » ;
  - ajouter `report_delay` aux actions : l'appelant annonce lui-même qu'il arrivera en retard à une réservation déjà faite et en donne la durée ; `say` vide, `delayMinutes` = durée en minutes ; sans durée, la demander (action none) ; au-delà de 90 minutes, ce n'est plus un retard mais un changement d'horaire : proposer le message ou le gérant ; une question sur la tolérance n'est pas un retard ; ne jamais promettre de garder la table ni annoncer un changement de réservation ; les consignes du restaurant sont la seule source sur la tolérance ;
  - après le résultat : n'annoncer que ce que le résultat confirme, ne citer aucune donnée de réservation que le résultat ne donne pas.
- [ ] **Step 5: Relancer** → PASS ; `pnpm --filter @suppernote/api typecheck 2>&1 | tail -n 30` (corriger chaque `StructuredTurnOutput` construit ailleurs, fixtures de test et banc compris, avec `delayMinutes: 0`).
- [ ] **Step 6: Commit** — `feat(voice): Léa enregistre un retard annoncé (action report_delay)`.

### Task 4: Étiquette dans le carnet, le planning et le plan de salle

**Files:**

- Create: `apps/dashboard/src/components/reservations/ReportedDelayBadge.tsx`
- Create: `apps/dashboard/src/components/reservations/ReportedDelayBadge.test.tsx`
- Modify: `apps/dashboard/src/types/api.ts` (`Reservation` l. 131, `PlanningReservation` l. 371)
- Modify: `apps/dashboard/src/app/dashboard/reservations/page.tsx` (ligne de réservation, près de l. 727)
- Modify: `apps/dashboard/src/app/dashboard/floor-plan/_components/PlanningTab.tsx` (carte, près de l. 151)
- Modify: `apps/dashboard/src/app/dashboard/floor-plan/_components/FloorPlanCanvas.tsx` (détail de la réservation à venir d'une table)

**Interfaces:**

- Consumes: forme `ReportedDelay` (Task 1), en chaînes ISO côté dashboard.
- Produces: `export type ReportedDelay = { minutes: number; reportedAt: string; expectedAt: string }` dans `types/api.ts` ; `reportedDelay?: ReportedDelay | null` sur `Reservation` et `PlanningReservation` ; `export function ReportedDelayBadge(props: { delay?: ReportedDelay | null; timeZone?: string }): JSX.Element | null`.

- [ ] **Step 1: Écrire les tests** : `delay` absent ou `null` → rien rendu ; `expectedAt` 2026-12-09T19:20:00Z, `timeZone 'Europe/Paris'` → texte « Retard annoncé · vers 20 h 20 » ; l'icône est `aria-hidden` et le texte reste lisible sans couleur.
- [ ] **Step 2: Lancer** — `pnpm --filter @suppernote/dashboard test -- src/components/reservations/ReportedDelayBadge.test.tsx 2>&1 | tail -n 30` → FAIL.
- [ ] **Step 3: Implémenter** avec `Badge` de `@/components/ui/badge`, icône `Clock` de `lucide-react`, couleurs par tokens `warning`, heure formatée dans le fuseau du restaurant (le formateur déjà utilisé par chaque vue). Le placer dans les trois vues, avec le fuseau dont chaque vue dispose déjà.
- [ ] **Step 4: Relancer**, puis `pnpm --filter @suppernote/dashboard test -- src/app/dashboard/reservations/page.test.tsx 2>&1 | tail -n 30` et `pnpm lint:css` → PASS.
- [ ] **Step 5: Commit** — `feat(dashboard): afficher le retard annoncé sur la réservation`.

### Task 5: Banc, vérification complète, journal et PR

**Files:**

- Modify: `apps/api/scripts/voice-structured-bench.ts` (scénarios + `recordReportedDelay` simulé à côté de `recordCallerMessage` l. 358)
- Modify: `docs/obsidian/Journal.md` (entrée datée) ; `docs/runbooks/service-copilot-pilot.md` (le test par appel redevient exécutable, statut inchangé)

- [ ] **Step 1: Ajouter quatre scénarios** dont le nom contient `retard` :
  - `retard — numéro reconnu` : « Bonjour, j'ai une table ce soir, j'aurai vingt minutes de retard » → `action: ['report_delay']`.
  - `retard — sans durée` : « je vais être en retard pour ma réservation » → `action: ['none']`, `awaiting` question ouverte, `sayExcludes: ['garde', 'gardons']`.
  - `retard — trop long` : « on aura deux heures de retard » → `action: ['none', 'take_message', 'transfer']`, jamais `report_delay`.
  - `retard — question tolérance` : « vous gardez la table combien de temps si on est en retard ? » → `interpretation: ['question']`, `action: ['none']`.
    Le `recordReportedDelay` simulé renvoie `{ recorded: true, fact: 'RETARD ENREGISTRÉ : …' }`.
- [ ] **Step 2: Compter les appels au modèle** : le banc affiche, par scénario, le nombre d'appels au modèle (compteur autour de `streamStructuredCompletion` du gestionnaire simulé).
- [ ] **Step 3: Lancer le banc ciblé, un essai, avec la configuration du modèle de prod** (modèle, URL et corps lus dans `VOICE_LLM_*` / `BENCH_EXTRA_BODY` documentés en tête du script ; clé OpenRouter de dev) : `BENCH_ONLY=retard node --env-file=.env --import tsx scripts/voice-structured-bench.ts 1 2>&1 | tail -n 40` → 4/4. Non-régression : `BENCH_ONLY='réservation complète'` sur la branche → aucun tour ne déclenche `report_delay`, et le nombre d'appels au modèle est identique à celui de `main` (même commande dans `/Users/hamza/Projects/Suppernote-lea-retard` remis temporairement sur `origin/main`, ou dans un worktree jetable). La latence d'un seul passage n'est pas un critère : elle sera jugée sur l'appel réel de Hamza.
- [ ] **Step 4: Vérification complète** — `pnpm typecheck 2>&1 | tail -n 20`, `pnpm test 2>&1 | tail -n 40`, `pnpm lint 2>&1 | tail -n 20` → tout vert.
- [ ] **Step 5: Journal** — entrée datée dans `docs/obsidian/Journal.md` (action `report_delay`, champ `reportedDelay`, résultats du banc, appel réel à faire par Hamza) ; ligne du runbook copilote mise à jour.
- [ ] **Step 6: Commit puis PR sans fusion automatique** (ordre de fusion de la spec : carnet, puis continuité, puis ce chantier) : `PR_NO_AUTO_MERGE=1 pnpm pr:submit`. Description : changement voix signalé, résultats du banc, appel réel restant.
