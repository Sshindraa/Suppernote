# Contexte Suppernote

> État courant; historique : [[Journal]]. Archives : [[archive/Context-log-2026]] (activité), [[archive/Context-decisions-2026]] (décisions).
>
> Activité → `Journal.md`; décisions >30 j → `archive/Context-decisions-2026.md`.
>
> TODOs et décisions du mois uniquement; cible <8 Ko (`scripts/quality/check-vault-size.sh`).

## TODOs actifs

- [ ] Audience : avant tout déploiement de l’inscription publique (`claude/audience-inscription`), valider les mentions et la condition d’âge.

### À finir

- [ ] Pilotage V2 : livré et validé localement (`t_1ed737c4`, working tree `wip/connect-19-12`, aucun commit/push). Livrables `docs/design/reviews/pilotage-v2/` (5 docs, 160 captures après, 10 avant, planche contact). Reste : décision Hamza commit/PR + validation du champ additif `services[].indicators/arrivals` de `GET /dashboard/service-context` ; test utilisateur (compréhension < 5 s) ; arbitrage R1 (cibles 32–40 px à 820×1180 uniquement) ; réserves R2–R4 (fixtures/traçabilité/cosmétique). Confirmation depuis Pilotage, Salle et Réservations (22/12) : `POST /reservations/:id/confirm` (précondition obligatoire ; API puis dashboard, 404 sans écriture sinon). À traiter à part : `.latest-hash` non réécrit au rollback.
- [ ] Appel réel Chez Suppernote : valider compréhension et épellation (« A, deux L, O, N »), délai de relecture, prosodie et répétitions, confirmations, FAQ (terrasse, parking, animaux, inconnu → gérant), anti-bruit (#580, #586–#588). Lire le premier rapport (`voice_call_audio.py report <id>`, statut `linked`), puis décider du style par restaurant pour tous. Renseigner la FAQ pratique de Chez Suppernote, puis étendre à Connect, widget et MCP. Voir `voice-conversation-continuity.md` (#595).
- [ ] Renommage sokar→suppernote : palier 1 TERMINÉ (staging 24/11, prod 24/11, prod déployée 25/11). Reste : cleanup-compat (≥ 30/11, conditions §3.9 du runbook `docs/runbooks/rename-suppernote-vps.md`), correctif signal du script publié le 10/12 (#799 ; script lancé à la main, jamais par le déploiement). #796 fermée : Deploy Production fonctionne sur le groupe `deploy-prod`. Palier 2 en attente de décision Hamza.
- [ ] Suppernote : suivre `migration-suppernote.md` (webhooks, monogramme, paquets et démo).
- [ ] RGPD et marketing : effacement et opposition ouverts en production le 03/12 (recette staging réussie). Parcours client `/mes-donnees` (Connect) en production le 10/12 (PR #864) : opposition par lien e-mail, effacement par code SMS (décision Hamza) ; recette staging réussie, parcours prod non joué (vrai e-mail ou SMS) et captcha prod à vérifier. Un convive sans e-mail ne peut pas s’opposer en ligne. Restent : photo et checkout ouvert manuels (runbook `rgpd-reopening.md`), validation juridique du registre et mention du ciblage dans `privacy-client-annex.md`.
- [ ] Audits locaux à qualifier en staging : retries ciblés, claims et réparations outbox (Redis, fournisseurs) ; OAuth, limites Redis, clés MCP, dédup SMS/WhatsApp ; retransmissions voix et journaux Nginx à protéger ; sessions voix en mémoire, reprise après redémarrage non garantie. L'isolation des réponses sur numéro partagé n'est pas garantie (`docs/runbooks/inbound-reply-review.md`).
- [ ] SEO : vérifier que Search Console a rattrapé les inspections du 16/11 et que l'URL racine Clerk sort de l'index (`noindex` présent) ; comparer GSC après la couverture 16–22/10 ; valider notice et annexe client, rétention, contrats Google/Resend, mentions légales (`privacy-client-annex.md`).
- [ ] Réponses SMS/WhatsApp Telnyx : définir une corrélation fiable et qualifier la revue opérateur en staging ; SMS via Brevo, Telnyx en secours. Voir `docs/runbooks/inbound-reply-review.md`.
- [ ] WhatsApp : flags off ; WEB avec consentement, téléphone SMS seul. Callbacks Meta (7 j/ID, sinon revue manuelle) ; qualifier fournisseur, abonnement et staging. Voir `whatsapp-reservation-activation.md`.
- [ ] Notifications : #484 qualifiée staging, off en prod ; WEB/outbox/WhatsApp locaux. Annulation/modification #485–#487 actives en prod (17/11), règle par défaut : 2 h avant (#770). Après délai : contact, aucun frais auto.
- [ ] Cartes cadeaux : finir le compte Stripe sandbox démo (encaissements/versements) et qualifier les notifications avant ouverture commerciale.
- [ ] Expériences : migration et qualification Stripe/CGV/TVA/notifications en staging ; garder `EXPERIENCE_BOOKING_ENABLED=false`.
- [ ] Onboarding v2 #404–#411 : attribution automatique depuis un pool Telnyx réservée (migration et branchement API additifs, non déployés ; aucune écriture prod). Reste : recette staging après merge, ajouter `TELNYX_CONNECTION_ID` via la carte ops dédiée après confirmation de Hamza, valider le transfert Clerk réel. Paiement après onboarding ; compte Stripe après audit 1.6.
- [ ] Appel en direct onboarding : compléter un appel de bout en bout avec réservation simulée (écho, latence, disponibilité, confirmation), puis déployer `microphone=(self)` (nginx prod) avant la mise en ligne.
- [ ] Renvoi d'appel : statut déclaratif livré (carte 1/3) ; reste la vérification par appel réel (carte 2/3) et les relances J+1/J+3/J+7 (3/3).
- [ ] Croissance : ICP-01/METRIC-01 prêts localement (§10.23), essais exclus. France entière ; présélection publique, contacts et envois autorisés par Hamza. Entretiens et SEO en parallèle ; deux pilotes, recette avant activation.
- [ ] Évals de contenu : variante « une action par message » **non retenue** (M4 +16,7 pts < +25 ; W2 −13 ; 0/5 bloqueurs ; held-out 4/15 inchangé ; `t_ea81110c`, QA GO `t_4ece0b57`). Prochaine piste P1 : validateur mécanique avant envoi (`docs/TECHNICAL_BACKLOG.md`, EVAL-001). Prompt de production **inchangé** ; toute adoption attend un GO Hamza.
- [ ] Tracking d'ouverture e-mail — SUSPENDU le 07/12 00:46 (hors chemin critique, volume insuffisant pour une lecture statistique ; priorité `t_018bce98`). WIP local non poussé : `feat/email-open-tracking` (commit `9b1db645`, `EmailOpenEvent` + `GET /api/internal/marketing/email-open-rate`, sans tests ni doc) et `t_f06bb5c0` (bascule séquentielle de l'objet J-3, worktree scratch). En l'état le webhook marketing convertit `email.opened` en `DELIVERED` : aucun taux calculable. Ne rien activer sans décision explicite de Hamza.
- [ ] Créneau et rôles (local, non commité) : faire valider à Hamza « absent » gardé sur table installée et les commandes STAFF masquées.

### En attente (externe)

- [ ] ChatGPT/OpenAI Reserve : Cloudflare Pages publié, CORS prod vérifié ; accord « ChatGPT merchants » non confirmé, attendre avant activation.
- [ ] Places : valider CGU, attribution, stockage et compatibilité OSM avant activation.
- [ ] CRM #659 : migration corrective qualifiée en staging ; surveiller les rafales même client avant promotion ; PR sans auto-merge.
- [ ] Vitrine : suivi démo manuel à 12 mois, sans purge auto. Avant clôture : identité légale, TVA, garanties Resend/Google, conservation et « Support prioritaire 7j/7 » à valider.
- [ ] Relais LLM : GPT-6 Luna fast principal en prod depuis le 20/10, doublon 700 ms, repli Cerebras ; conservation sans UE acceptée pour l'instant. Suivre `hedge_won`/`primary_won`. Chez Suppernote prêt (#521), sur feu vert de Hamza.

## Décisions récentes

- 2026-11-11 — [Tarifs] Hamza autorise l’ouverture publique Pro/Multi après qualification staging ; décision du 09/11 remplacée. Aucun pilote externe n’est attesté ; PILOTS reste OPEN et différé.
- 2026-11-19 — [Voix, confirmation] Après une création sans empreinte, la confirmation se dit à partir du brouillon vérifié, sans second appel au modèle. Avec empreinte, le second passage reste. L'ordre des champs ne change pas : `say` reste en dernier (mesuré, gain de 7 caractères seulement).
