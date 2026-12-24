# Inventaire : cas réels e-mail/SMS pour les evals de contenu (EVALS-1)

Carte `t_0ef78e7b`, chantier « evals contenu » (carte mère `t_7f37b8fe`). Tâche mesurée : **rédiger
l'e-mail ou le SMS Suppernote de cycle de vie à partir d'un brief + données** (hypothèse H, non
confirmée par le responsable).

- **Base** : `origin/main` @ `2f21a5a3` (worktree `~/Projects/Suppernote-worktrees/evals-content`,
  branche `evals/content-harness`). Aucun envoi, aucun push, aucun secret, aucune donnée personnelle.
- **Résultat** : **25 cas** (20 `dev` + 5 `heldout`), **18 e-mails + 7 SMS**. L'objectif de 25 est
  atteint, mais avec les réserves de la section « Cas douteux » (briefs reconstitués, deux familles
  de SMS marketing jamais confirmées en envoi réel).
- **Vérification** : `python3 evals/content/cases/validate.py --expect-dev 20 --expect-heldout 5` →
  `OK 20 dev + 5 heldout`.

## Ce que contient un cas

- `reference` = **texte réellement produit par le code** de `apps/api/src`, obtenu en _exécutant_ le
  vrai constructeur avec les valeurs d'exemple des tests (`extract/render-references.ts`), pas copié à
  la main. Pour un e-mail : `Objet : …`, éventuellement `Préheader : …` (e-mails de facturation), puis
  le corps converti du HTML en texte brut (`libellé (URL)` pour les liens).
- **Gabarit de marque retiré de la référence** (et dit dans le brief) : wordmark « Suppernote »,
  slogan et pied de page (« Vous recevez cet e-mail parce que… », « Mon espace · Gérer mon
  abonnement »), ligne « Suppernote — Plateforme de réservation pour restaurants ». Ce sont des
  habillages ajoutés par le système ; le rédacteur évalué écrit le contenu.
- `brief` : réécrit à la main en français, **sans** le texte livré. `data.variables` : valeurs
  d'exemple des tests. Le contrôle de fuite de `validate.py` bloque tout passage commun de 50
  caractères ou plus entre la référence et le brief ou les données (URLs exclues des données).
- `must_include` : chaînes **littérales** (noms, montants, dates, URLs, `STOP`, variables `{{…}}`),
  toutes vérifiées présentes dans la référence par `validate.py`. Les exigences de fond (ton,
  structure, règles métier) sont dans le brief.
- `length` : `subject_max` 70 (toutes les références ≤ 70), `body_max_chars` = 1,5 × le corps de
  référence arrondi à la centaine supérieure (minimum 600) ; `sms_max_chars` 160 (1 segment), ou 306
  pour les deux _modèles_ marketing mesurés avec leurs variables non rendues. `validate.py` vérifie
  que la référence respecte ses propres limites.
- `source.ref` = `chemin@sha7` où `sha7` est le **dernier commit qui touche le fichier à la base
  `2f21a5a3`** (pas forcément le commit qui a introduit le texte).

## Inventaire exhaustif (ce qui a été regardé)

### Retenus

| Source (`apps/api/src/…`)                                       | Cas                               | Brief d'origine retrouvé                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modules/billing/billing-notification-emails.ts`                | c01, c02, c03, c04                | Messages de commit `d599005f` (#467) et `e20980bc` (#470) : intention J-3 / coupure, bilan réel, cas sans appel = renvoi de ligne absent. **Fidélité A**                                                                                                                              |
| `modules/restaurants/onboarding-reminder.ts`                    | c05, c06, c07, c08                | Commit `ad953c79` (#414) : état réel à l'envoi, interdits (« X étapes sur 5 », Google Agenda, « on vous appelle »), cas sans relance. Tests `onboarding-reminder.test.ts`. **Fidélité A**                                                                                             |
| `modules/reputation/reputation-email.service.ts`                | c09                               | Commit `64c2f4f2` sans corps ; brief reconstitué depuis `docs/architecture/adr-reputation-feedback-foundation.md` (message de service, sans lien d'avis public, 24 h après la visite) et le code. **Fidélité B**                                                                      |
| `modules/reservations/reservation-confirmation-email.ts`        | c10                               | Commits `437358ac`, `4d9af2f0` (#726) : parlent des canaux, pas du texte ; règles de rédaction prises dans le commentaire de code (« aucune offre dans le corps », ligne de consentement discrète). **Fidélité B**                                                                    |
| `modules/gift-cards/gift-card-email.service.ts`                 | c11, c12, c13, c14, c15, c16, c20 | Commit initial `820531bc` (« stripe payment, pdf, emails, whatsapp, commission ») et `docs/gift-cards-spec.md` (étape 4 « Envoi email/SMS » et règles d'affichage code court / référence) : aucune consigne de texte. Briefs reconstitués depuis le code et les tests. **Fidélité C** |
| `modules/agentic-reservations/emails/waiting-list-promotion.ts` | c17, c18                          | Aucune spec ; contrainte « un segment » du commit `6ecafb61` (#727). Brief reconstitué. **Fidélité C**                                                                                                                                                                                |
| `shared/messaging/confirmation-text.ts`                         | c19                               | Commits `549fb1e9` (#484) et `6ecafb61` (#727). Règle « sans accents » **inférée du comportement du code** (non écrite dans un brief). **Fidélité B**                                                                                                                                 |
| `shared/queue/workers/call-recovery.worker.ts`                  | c21, c22                          | Commit initial `4cedf82e`, ajustement `6ecafb61`. Brief reconstitué depuis le commentaire du worker (SMS unique après appel non abouti). **Fidélité B**                                                                                                                               |
| `modules/reservation-payments/reservation-guarantee.sms.ts`     | c23                               | Commit `16b0d942` (#713, empreinte bancaire voix + SMS : « SMS de l'expiration »). **Fidélité B**                                                                                                                                                                                     |
| `modules/marketing/legacy-reactivation.service.ts`              | c24                               | Commit `46f65ac1` (#171, « messaging usage telemetry ») sans rapport avec le texte. Brief reconstitué ; contraintes `{{unsubscribeUrl}}` obligatoire et variables autorisées issues de `marketing-campaign.service.ts`. **Fidélité C**                                                |
| `modules/marketing/fill-service.service.ts`                     | c25                               | Commit `bc00af60` (« remplissage d'un service creux ») et commentaire de code (« pas de promotion, un lien de réservation et la désinscription obligatoire »). **Fidélité B**                                                                                                         |

### Écartés

| Source                                                                                                                                                     | Raison                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apercu-emails-essai.html` (racine)                                                                                                                        | Aperçu statique **périmé** (ancien slogan « assistant téléphonique des restaurants »), généré à partir des mêmes constructeurs que c01–c03. Doublon avec texte obsolète : on rend le code actuel à la place.                                                                                                                                       |
| `shared/messaging/confirmation-text.ts`, variante avec lien court (`Gerer: …/r/<code>`)                                                                    | Chemin réel mais **désactivé par défaut** (`RESERVATION_MANAGEMENT_ENABLED=false`, `docs/runbooks/environment.md:280`) et lien retiré du SMS par `bf063ea4` (#737) : des opérateurs supprimaient le message. Cas initialement extrait puis remplacé par c20.                                                                                       |
| `modules/reservation-payments/reservation-guarantee.sms.ts`, variante « lien d'empreinte »                                                                 | URL signée par un secret (jeton dans le texte) et deux segments ; l'entrée complète exigerait un secret même factice dans le cas.                                                                                                                                                                                                                  |
| `modules/sms/sms-marketing-stop.ts`, `sms/reply-handler.ts`, `reply-parser.ts`, `inbound-review.ts`, `sms-inbound.routes.ts`, `brevo-sms-events.routes.ts` | Traitement des SMS **entrants** et des événements fournisseur : n'envoient aucun texte (`sms-marketing-stop` : « n'envoie aucun SMS »).                                                                                                                                                                                                            |
| `modules/restaurants/account-email.service.ts`                                                                                                             | Résolution de l'adresse du propriétaire (Clerk) : aucun texte.                                                                                                                                                                                                                                                                                     |
| `shared/queue/workers/reengagement.worker.ts`, `modules/billing/billing-notification.worker.ts`                                                            | Orchestration : le texte vient de `onboarding-reminder.ts` et `billing-notification-emails.ts` (couverts).                                                                                                                                                                                                                                         |
| `shared/queue/workers/evening-report.worker.ts` + `modules/analytics/report.service.ts`                                                                    | E-mail « 📊 Résumé Suppernote — date » : gabarit tabulaire (4 compteurs + estimation), presque aucune rédaction ; peu discriminant pour mesurer un rédacteur. Ajoutable si le responsable le veut.                                                                                                                                                 |
| `shared/queue/workers/sms-confirmation.worker.ts` (alerte gérant « Table libérée… »)                                                                       | Pas de fixture de réservation dans les tests (le test envoie `message: 'alert'`) : entrée complète absente, rien n'est inventé.                                                                                                                                                                                                                    |
| `modules/gift-cards/gift-card-delivery.service.ts` (SMS gérant « Nouvelle vente carte cadeau… »)                                                           | Une ligne dont le contenu est presque entièrement des variables ; pas de fixture dédiée. `sendRestaurantSaleNotification` et `sendRefundNotificationRestaurant` écartés pour ne pas sur-représenter les cartes cadeaux (déjà 7/25).                                                                                                                |
| `modules/gift-cards/*` WhatsApp (`sendRecipientWhatsApp`) et `shared/messaging/sender.ts` (rappel J-1)                                                     | Canal **WhatsApp** (gabarit fournisseur), hors périmètre e-mail/SMS.                                                                                                                                                                                                                                                                               |
| `modules/voice/telnyx.pipeline.ts` (alerte « ⭐ VIP en ligne… »)                                                                                           | Derrière `VIP_PUSH_ENABLED`, texte quasi fixe d'une ligne, destinataire interne.                                                                                                                                                                                                                                                                   |
| `modules/rgpd/identity-verification.service.ts` (SMS de code RGPD)                                                                                         | Message porteur d'un code à usage unique ; gabarit fixe, rien à rédiger.                                                                                                                                                                                                                                                                           |
| `modules/demo-requests/demo-request.service.ts`, `shared/observability/alert-dispatcher.ts`                                                                | Notifications **internes** à l'équipe (demande de démo, alertes d'exploitation), pas du cycle de vie client.                                                                                                                                                                                                                                       |
| `modules/voice/stream/*` (accueil, relance sans entrée, tours structurés)                                                                                  | Prompts et réponses **vocales**, pas d'e-mail ni de SMS.                                                                                                                                                                                                                                                                                           |
| Modèles par défaut du dashboard (`apps/dashboard/.../marketing/campaigns/new/page.tsx`, `marketing/page.tsx`)                                              | Textes proposés dans l'interface, pas des messages livrés ; deux modèles marketing côté API sont déjà retenus (c24, c25).                                                                                                                                                                                                                          |
| `docs/runbooks/marketing-email-pilot.md` (objet « Pilote Suppernote — test »)                                                                              | Exemple de procédure de pilote, pas un message livré.                                                                                                                                                                                                                                                                                              |
| Historique `git log`                                                                                                                                       | Messages de commit relus (`git log`) pour les 11 fichiers retenus, plus les documents `docs/` cités ; les diffs (`git log -p`) n'ont pas été relus ligne à ligne. Les briefs d'origine ne sont que des messages de commit et deux documents (ADR réputation, spec cartes cadeaux). Il n'existe **aucun brief « prompt » archivé** pour ces textes. |
| Recherche large `sendEmail`/`sendSms` hors `apps/api` (`apps/connect`, `apps/dashboard`, `apps/widget`)                                                    | Aucune émission d'e-mail ou de SMS dans ces applications.                                                                                                                                                                                                                                                                                          |

## Les 25 cas

`C` = fidélité du brief : **A** le commit décrit l'intention et les interdits ; **B** brief assemblé
depuis un ADR/commentaire de code + tests ; **C** brief reconstitué depuis le seul code et les tests.

| id                                        | split   | canal | type         | `source.ref`                                                      | C   |
| ----------------------------------------- | ------- | ----- | ------------ | ----------------------------------------------------------------- | --- |
| `c01-essai-j3-bilan`                      | dev     | email | essai        | `…/billing/billing-notification-emails.ts@0372c69`                | A   |
| `c02-essai-j3-aucun-appel`                | dev     | email | essai        | `…/billing/billing-notification-emails.ts@0372c69`                | A   |
| `c03-essai-termine-service-suspendu`      | heldout | email | essai        | `…/billing/billing-notification-emails.ts@0372c69`                | A   |
| `c04-abonnement-termine-service-suspendu` | dev     | email | facturation  | `…/billing/billing-notification-emails.ts@0372c69`                | A   |
| `c05-onboarding-salle-horaires`           | dev     | email | onboarding   | `…/restaurants/onboarding-reminder.ts@4369fee`                    | A   |
| `c06-onboarding-deux-canaux`              | dev     | email | onboarding   | `…/restaurants/onboarding-reminder.ts@4369fee`                    | A   |
| `c07-onboarding-un-canal-en-ligne`        | dev     | email | onboarding   | `…/restaurants/onboarding-reminder.ts@4369fee`                    | A   |
| `c08-onboarding-assistant-attend`         | dev     | email | relance      | `…/restaurants/onboarding-reminder.ts@4369fee`                    | A   |
| `c09-reputation-retour-prive`             | heldout | email | reputation   | `…/reputation/reputation-email.service.ts@63001c1`                | B   |
| `c10-confirmation-reservation-email`      | dev     | email | confirmation | `…/reservations/reservation-confirmation-email.ts@4d9af2f`        | B   |
| `c11-cadeau-recu-expediteur`              | dev     | email | cadeau       | `…/gift-cards/gift-card-email.service.ts@795e07d`                 | C   |
| `c12-cadeau-recu-destinataire`            | dev     | email | cadeau       | `…/gift-cards/gift-card-email.service.ts@795e07d`                 | C   |
| `c13-cadeau-cagnotte-prete`               | dev     | email | cadeau       | `…/gift-cards/gift-card-email.service.ts@795e07d`                 | C   |
| `c14-cadeau-expiration-proche`            | dev     | email | cadeau       | `…/gift-cards/gift-card-email.service.ts@795e07d`                 | C   |
| `c15-cadeau-remboursement-expediteur`     | dev     | email | cadeau       | `…/gift-cards/gift-card-email.service.ts@795e07d`                 | C   |
| `c16-cadeau-contribution-confirmee`       | dev     | email | cadeau       | `…/gift-cards/gift-card-email.service.ts@795e07d`                 | C   |
| `c17-liste-attente-sms`                   | dev     | sms   | confirmation | `…/agentic-reservations/emails/waiting-list-promotion.ts@6ecafb6` | C   |
| `c18-liste-attente-email`                 | dev     | email | confirmation | `…/agentic-reservations/emails/waiting-list-promotion.ts@6ecafb6` | C   |
| `c19-sms-confirmation-sans-lien`          | dev     | sms   | confirmation | `…/shared/messaging/confirmation-text.ts@6ecafb6`                 | B   |
| `c20-cadeau-contribution-createur`        | heldout | email | cadeau       | `…/gift-cards/gift-card-email.service.ts@795e07d`                 | C   |
| `c21-sms-recuperation-appel-lien`         | heldout | sms   | relance      | `…/shared/queue/workers/call-recovery.worker.ts@6ecafb6`          | B   |
| `c22-sms-recuperation-appel-telephone`    | dev     | sms   | relance      | `…/shared/queue/workers/call-recovery.worker.ts@6ecafb6`          | B   |
| `c23-sms-garantie-carte-expiree`          | dev     | sms   | autre        | `…/reservation-payments/reservation-guarantee.sms.ts@6ecafb6`     | B   |
| `c24-sms-reactivation-modele`             | dev     | sms   | relance      | `…/marketing/legacy-reactivation.service.ts@46f65ac`              | C   |
| `c25-sms-places-libres-modele`            | heldout | sms   | relance      | `…/marketing/fill-service.service.ts@63001c1`                     | B   |

(`…` = `apps/api/src/modules` sauf `…/shared/…`, qui est `apps/api/src/shared/…`. Les fichiers JSON
portent le chemin complet.)

Répartition : **canal** email 18 / sms 7 ; **type** cadeau 7, relance 5, confirmation 4, essai 3,
onboarding 3, facturation 1, réputation 1, autre 1 ; **split** dev = 15 e-mails + 5 SMS, held-out =
3 e-mails + 2 SMS.

## Tirage du held-out

- **Graine fixe** : `20261206` (`random.Random(20261206)`, Python 3.9), script
  `extract/build_cases.py`, fonction `draw_heldout`.
- **Stratification** : on tire 5 ids dans les 25 et on garde le premier tirage qui vérifie : ≥ 2
  e-mails, ≥ 2 SMS, ≥ 4 types différents, **au plus 1 cas par fichier source**. Le premier tirage
  (n = 1) est accepté.
- **Résultat** : `c03` (e-mail, essai), `c09` (e-mail, réputation), `c20` (e-mail, cadeau), `c21`
  (SMS, relance), `c25` (SMS, relance) → 3 e-mails + 2 SMS, 4 types.
- **Limite connue** : 3 des 5 cas held-out ont des « frères » dans `dev` **dans le même fichier
  source** (c03 avec c01/c02/c04, c20 avec les six autres cartes cadeaux, c21 avec c22) et c25 un
  « cousin » du même genre (modèle SMS marketing, c24). Un modèle réglé sur `dev` peut donc en tirer
  un avantage sur le held-out. Alternative sans fuite de famille : held-out = les 5 cas dont le
  fichier source n'a qu'un cas (`c09`, `c10`, `c23`, `c24`, `c25` : 2 e-mails + 3 SMS, 4 types),
  mais ce n'est plus un tirage. Décision à prendre par le lead ; `build_cases.py` se relance en une
  commande.

## Cas douteux (à lire avant d'utiliser les scores)

1. **Tous les briefs sont reconstitués.** Aucun brief « prompt » d'origine n'est archivé pour ces
   textes. Fidélité A (c01–c08) : le message de commit décrit l'intention. B/C : le brief est écrit à
   partir du code, des tests, d'un ADR ou d'un commentaire. Les faits donnés dans `data.variables.faits`
   sont des règles produit lues dans le code, reformulées (les passages communs avec la référence sont
   bloqués sous 50 caractères, mais certaines formulations restent proches).
2. **c24 et c25 : modèles marketing, envoi jamais confirmé.** `MARKETING_SENDS_ENABLED=false` par défaut
   (`docs/runbooks/environment.md:270`) et le pilote d'e-mail est interne. Le texte existe dans le code
   et serait envoyé tel quel, mais rien ne prouve qu'un client réel l'a reçu. La `reference` est le
   **modèle avec ses variables** `{{…}}`, pas un rendu.
3. **c23** dépend d'un réglage restaurant (empreinte bancaire, #713) ; la fixture du test utilise le
   restaurant « Chez Test ».
4. **c19** : la consigne « sans accents, ASCII » est déduite du comportement de `buildConfirmationText`.
   Le test ne vérifie que le segment unique.
5. **Les e-mails sont du HTML en production**, comparés ici en texte brut converti : la `reference` de
   c01–c04 contient donc des lignes d'habillage (pastille « Essai gratuit », « 3 jours d'essai
   restants », chiffres du bilan sur des lignes séparées). Un correcteur humain doit juger le contenu,
   pas la mise en page.
6. **Cartes cadeaux sur-représentées** (7/25), avec une fidélité de brief C : à pondérer si le score
   global sert à décider.
7. **Valeurs d'exemple** : dates 2026/2099 des fixtures (le code utilise `Europe/Paris` ; heure
   d'attente rendue sous `TZ=Europe/Paris`), numéros fictifs `+33123456789` / `+33612345678` des tests.
   Le numéro Suppernote de c08 (`04 51 22 19 99`) est la fixture de `onboarding-reminder.test.ts` :
   non vérifié comme fictif au sens ARCEP ; à remplacer par `04 65 71 xx xx` si on veut une garantie
   formelle.
8. **Environnement de rendu** : `API_URL=https://api.suppernote.com`, `CONNECT_URL=https://suppernote.com`,
   `SITE_URL=https://suppernote.com`, jetons `TOKEN_EXEMPLE` (jamais un vrai jeton).

## Reproduire les références

Le worktree n'a pas de `node_modules` : les références ont été rendues depuis une **copie jetable**
de `apps/api/src` + `packages/shared` avec `node_modules` du checkout principal en lecture seule
(aucun fichier du checkout touché), un `tsconfig` mappant `@suppernote/shared`, et `bun` :

```bash
M=$(mktemp -d)/mirror && mkdir -p $M/apps/api $M/packages
cp -R apps/api/src $M/apps/api/ && cp -R packages/shared $M/packages/
ln -s ~/Projects/Suppernote/node_modules $M/node_modules
ln -s ~/Projects/Suppernote/apps/api/node_modules $M/apps/api/node_modules
echo '{"compilerOptions":{"baseUrl":".","paths":{"@suppernote/shared":["packages/shared/src/index.ts"]}}}' > $M/tsconfig.json
cp evals/content/cases/extract/render-references.ts $M/render.ts
(cd $M && TZ=Europe/Paris EVALS_API_SRC=$M/apps/api/src bun run render.ts) > evals/content/cases/extract/references.json
python3 evals/content/cases/extract/build_cases.py   # régénère dev/ et heldout/ (relancer prettier ensuite)
python3 evals/content/cases/validate.py --expect-dev 20 --expect-heldout 5
```

`render-references.ts` stubbe uniquement l'envoi d'e-mail, le logger, Redis, la base et les files ;
les constructeurs de texte, `fitToOneSegment`, `buildConfirmationText` et le traitement des jobs
`call-recovery` / `card-guarantee` sont ceux du dépôt.
