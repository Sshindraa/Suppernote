# Rapport QA — V2 de la page Appels

- **Carte** : `t_8439accf` (QA), livrée par `t_5f5e0913` (dev), décomposition `t_d04ccde2`.
- **Date** : 21 décembre 2026, 01:35 → 01:58 CET.
- **Verdict** : **Validation : reprise nécessaire puis OK** — défaut bloquant § 6 corrigé par `t_22f2b8c3` (dev) et revalidé en navigateur réel le 21/12 vers 02:10 (voir § 10, preuve `preuves/revalidation-hermes.txt`). Le reste de la recette était vert dès le premier passage.
- **Branche / arbre** : `wip/connect-19-12`, working tree non commité. Aucun reset, stash, commit, push, revert, aucune PR, aucun déploiement, aucune migration, aucune dépendance ajoutée par la QA. Aucun fichier applicatif ou test modifié par la QA ; seuls les livrables `docs/design/reviews/appels-v2/` ont été écrits.

## 1. État initial et services

- `git status --short` initial (01:35) : working tree non commité, fichiers V2 dans `apps/dashboard/src/app/dashboard/calls/` (page.tsx modifié, page.test.tsx modifié, nouveaux CallDetailPanel, CallsHeatmap, CallsKpiBand, DoneMessagesDialog, HistoryTab, PerformanceSection, PeriodMenu, RequestsPanel, call-format, types, fixtures).
- `git diff --stat apps/api` initial : `call-stats.ts` (+51/−…), `call.routes.ts` (+169), `pino.test.ts` (+22) = 227 insertions / 15 suppressions, fichiers datés du 20/12 23:05–23:07, soit le travail **V1 antérieur** (les fichiers V2 front datent du 21/12 01:31). Les routes utilisées par la V2 (`/calls/history`, `/calls/performance`, `/calls/requests`, `/calls/:id/detail`) existaient déjà côté V1.
- **Codes HTTP initiaux (01:35)** : `GET http://localhost:3000/dashboard/calls` → **200** ; `GET http://127.0.0.1:4000/health` → **200** (`status: degraded` uniquement à cause de `TELNYX_API_KEY not configured`, db/redis/queues ok).
- **Codes HTTP finaux (01:58)** : dashboard → **200** (PID 24480, `next-server v16.4.6`), API → **200** (PID 49118 au moment du contrôle, `tsx watch`). Aucun serveur tué, aucun second serveur lancé sur 3000.
- **Concurrence** : pendant la QA, une autre carte a modifié `apps/api` dans le même working tree (analytics, companion, dashboard, `call-insights.ts`, `evening-report.worker.ts`, tests). Cela a provoqué des redémarrages du watcher API (502 proxy temporaires) et un changement de calcul du résumé (`confirmedCovers` 1 220 → 1 213, `estimatedRevenue` 51 869 € → 51 594 €) entre 01:42 et 01:49. Ce n'est pas attribuable à la V2 front ; les 9 captures finales ont toutes été prises après ce changement (valeurs cohérentes 1 213 / 51 594 €).

## 2. Revue du code V2 (point par point)

Fichiers lus : `page.tsx`, `HistoryTab.tsx`, `PerformanceSection.tsx`, `RequestsPanel.tsx`, `CallDetailPanel.tsx`, `CallsKpiBand.tsx`, `CallsHeatmap.tsx`, `PeriodMenu.tsx`, `DoneMessagesDialog.tsx`, `call-format.ts`, `types.ts`, `page.test.tsx`, `__tests__/fixtures.ts`.

| Exigence                                                                                                  | État                | Preuve / observation                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plus d'onglets locaux ni navigation secondaire                                                            | ✅                  | Aucun `Tabs` dans `page.tsx` ; `role="tab"` = 0 en navigateur ; seuls la navigation globale et `Réservations / Briefing / Appels` subsistent.                                                                                                                                      |
| En-tête = titre Appels + période compacte                                                                 | ✅                  | `h1` « Appels » + `PeriodMenu` (« Tout l'historique »).                                                                                                                                                                                                                            |
| KPI uniques partagés depuis `calls/history`                                                               | ✅                  | `CallsKpiBand` alimentée par `summary` remonté par `HistoryTab` ; aucun second GET KPI ; `PerformanceSection` ne contient plus de `CallsKpiBand` (1 seule section KPI mesurée).                                                                                                    |
| Action `Voir/Réduire les statistiques`, chevrons, `aria-expanded`                                         | ✅                  | Bouton `aria-expanded=false/true`, `aria-controls="calls-stats-section"`, libellés et chevrons bas/haut.                                                                                                                                                                           |
| Stats repliées par défaut, lazy, 1 GET par période, masquées sans refetch                                 | ✅                  | `perfRequests` : 0 à l'init → 1 à l'ouverture → 1 après réduction → 1 après réouverture.                                                                                                                                                                                           |
| Erreur stats isolée                                                                                       | ✅                  | `DataFetchError` local dans `PerformanceSection` ; test « erreur locale des statistiques sans bloquer l’historique ».                                                                                                                                                              |
| Demandes indépendantes de la période, 3 max desktop, réductible, jamais réouvertes automatiquement        | ✅                  | 4 demandes fixture : 3 cartes + « Afficher les demandes supplémentaires » ; réduction persistée après changement de période (test + `userCollapsed`) ; aucune carte si `pending=0`.                                                                                                |
| Accès discret « Messages traités » y compris sans `callId`                                                | ✅                  | Lien « Messages traités (1) » ; dialogue vérifié : message DONE sans `callId` affiché, sans bouton « Ouvrir l’appel », avec « Remettre à traiter ».                                                                                                                                |
| Actions Rappeler (`tel:` sans PATCH), Marquer traité, Remettre à traiter, Ouvrir détail, Consulter client | ✅                  | `href="tel:+33…"` sans PATCH ; PATCH `status=DONE` puis `PENDING` vérifiés (compteur 4→3→4, autres demandes conservées, feedback + annulation) ; lien CRM et ouverture détail depuis le menu vérifiés.                                                                             |
| Historique pleine largeur sans sélection                                                                  | ✅                  | Capture 01 (bloc demandes réduit) : tableau 6 colonnes pleine largeur, aucun panneau vide.                                                                                                                                                                                         |
| Mode compact 4 colonnes max + filtres regroupés                                                           | ✅                  | `compact` : Client / Heure / Résultat / Durée + chevron ; filtres primaires/secondaires dans le bouton « Filtres » (dialogue).                                                                                                                                                     |
| Détail inline sticky sans overlay desktop, plein écran mobile                                             | ✅                  | 1440 : panneau 499 px, `position: sticky`, `top: 84`, grille 1312 px ; 1280 : panneau 438 px, grille 1152 px ; overlay visible = 0 ; < 1024 px conteneur : `role="dialog"` `fixed inset-0` exactement 820×1180 / 390×844 / 375×812.                                                |
| `CallDetailContent` partagé                                                                               | ✅                  | Contenu métier unique rendu par les variantes `inline` et `fullscreen`.                                                                                                                                                                                                            |
| Réponses obsolètes ignorées                                                                               | ✅                  | Garde `result.loadKey === loadKey` + abort ; test « remplace le contenu par un squelette au changement d’appel et ignore une réponse obsolète ».                                                                                                                                   |
| Audio arrêté                                                                                              | ✅ (code + test)    | Pause + `currentTime = 0` au changement/fermeture (`RecordingContent`) ; test « met en pause l’audio au changement d’appel et à la fermeture ». Non vérifiable en direct : 0/942 enregistrements en démo.                                                                          |
| Échap + focus/scroll restaurés                                                                            | ⚠️ partiel          | Après ouverture par clic : Échap ferme, focus restauré sur le déclencheur, scroll 600→600. **Depuis une URL directe, Échap/×/Retour ne ferment pas** (défaut § 6).                                                                                                                 |
| URL (`appel=`, pas de PII, pas d’entrée par clic successif, `tab=performances`/`a-traiter` compatibles)   | ⚠️ partiel          | `appel=<uuid>` uniquement, aucun nom/téléphone dans l’URL ; `tab=performances` ouvre les stats et retire `tab` ; `tab=a-traiter` ouvre les demandes (desktop et mobile) et retire `tab`. **La mise à jour de l’URL par `replaceState` ne rafraîchit pas le panneau** (défaut § 6). |
| Erreurs indépendantes                                                                                     | ✅ (tests)          | Tests dédiés : erreur stats sans bloquer l’historique, erreur demandes sans bloquer l’historique, erreur détail sans fermer la liste, retry.                                                                                                                                       |
| Aucun changement backend V2                                                                               | ✅ à l'état initial | `git diff --stat apps/api` initial = travail V1 antérieur (3 fichiers, 20/12 23:05–23:07) ; routes V2 déjà présentes côté V1. Modifications API ultérieures = autre carte concurrente (voir § 1 et § 8).                                                                           |

## 3. Tests ciblés, lint, typecheck

| Commande                                                                                                                                                 | Résultat                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @suppernote/dashboard exec vitest run src/app/dashboard/calls`                                                                            | **1 fichier, 35 tests passés, 0 échec** (1er run 18,43 s ; run final 7,96 s ; aucun test ajouté/modifié : compteurs avant/après identiques 35/35). |
| `pnpm --filter @suppernote/dashboard exec eslint src/app/dashboard/calls`                                                                                | **0 problème**, exit 0.                                                                                                                            |
| `pnpm --filter @suppernote/dashboard typecheck`                                                                                                          | **OK**, exit 0, 0 erreur.                                                                                                                          |
| `pnpm --filter @suppernote/api exec vitest run src/modules/calls/__tests__/call-insights.routes.test.ts src/modules/calls/__tests__/call.routes.test.ts` | **2 fichiers, 28 tests passés** (auth 401, scope 404 détail/recording hors restaurant, READ_ONLY 403/200, messages filtrés par restaurant).        |

### Couverture § 14 du prompt

- Absence des 3 onglets : test 1 (`queryByRole('tab')`/`tablist` absents) + mesure navigateur 0.
- Historique principal, stats déployées/réduites, absence de doublon KPI : tests 1–2 + mesure 1 section KPI.
- Demandes : apparition, 3 max, réduction sans réouverture, développement, supplémentaires/pagination : tests 10–14.
- Traitées consultables (y compris sans `callId`), traitement/réouverture : tests 15–16.
- Période/recherche/filtres/pagination : tests 3–5.
- Panneau intégré, consultation successive, fermeture/restauration : tests 6–8 (mocks) ; **la consultation successive réelle échoue** (§ 6).
- Changement de sélection pendant chargement : test 9.
- Clavier, URL directe, anciens liens : tests 7–8, 19–22 (⚠️ fermeture URL directe réelle en échec § 6).
- Mobile/tablette : tests 32–34 + mesures 820/390/375.
- READ_ONLY / isolation établissements : test 13 (front READ_ONLY) + 28 tests API ciblés ci-dessus.
- Protections existantes (audio, messages, rôles) : tests conservés et verts.

## 4. Recette visuelle réelle

- Navigateur : Playwright Chromium headless piloté contre `http://localhost:3000` uniquement (aucun appel externe, aucune donnée réelle).
- Période : `?periode=all` (la démo locale a 942 appels du 27/07 au 31/10/2026 ; la période par défaut 7 jours est vide).
- Fixtures locales isolées sur la base démo `sokar_preview` (hôte `localhost` vérifié) : 5 messages `qa-v2-fixture-msg-1..5` — 4 `PENDING` dont 3 avec `callId` (appels démo `22967717…`, `e593efa7…`, `c2e340d8…`) et 1 sans `callId` (Julie Bernard), + 1 `DONE` sans `callId` (Camille Robert). Nettoyées après recette : `DELETE 5`, 0 fixture restante, table `messages` revenue à 0.
- Viewports contrôlés : **1440×900, 1280×800, 820×1180, 390×844, 375×812**.
- Mesures clés :
  - 1440 hybride : grille 1312 px, liste 797 px (**60,8 %**), panneau 499 px (sticky, `top: 84`), overlay 0, ligne sélectionnée `aria-current="true"` + bordure/fond `bg-accent/60`.
  - 1280 hybride : grille 1152 px, liste 698 px (**60,6 %**), panneau 438 px, thème clair `html.light`, fond `rgb(245, 245, 242)`.
  - 820 / 390 / 375 : détail plein écran `fixed`, dimensions exactement 820×1180 / 390×844 / 375×812, pas de 2 colonnes.
  - Mobile 390 / 375 : KPI grille 2×2 (`178px 178px` / `170.5px 170.5px`), valeurs `942`, `447`, `1 213`, `51 594 €` ; `valueOverflow = 0` sur les 4 cellules, `white-space: nowrap`, aucun `€` isolé ; `scrollWidth = innerWidth` (390/375, aucun débordement horizontal).
  - Demandes : desktop 3 cartes + bouton « Afficher les demandes supplémentaires » ; mobile résumé « 4 demandes à traiter » replié par défaut (`aria-expanded=false`), déployable ; `?tab=a-traiter` mobile déploie et retire `tab`.
  - Retour mobile/tablette après ouverture par clic : dialogue fermé, URL sans `appel`, focus restauré sur la carte, scroll conservé (390 : 500→500 ; 820 : 764→764).
- Console / réseau : `consoleErrors: []`, `pageErrors: []`, aucune réponse HTTP ≥ 400 sur les scénarios finaux ; seuls des `net::ERR_ABORTED` correspondant aux fetch annulés par les navigations/rechargements (comportement normal).

### Tableau des 9 captures

| Fichier                                                  | Viewport | Dimensions réelles | Données                                                                            | Observation `vision_analyze`                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------- | -------- | ------------------ | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01-page-initiale-desktop-historique-pleine-largeur.png` | 1440×900 | **1440×900**       | Démo, `periode=all`, thème sombre, aucune sélection, demandes réduites à une ligne | Conforme : titre Appels + période, 4 KPI uniques (942 / 447 / 1 213 / 51 594 €), « Voir les statistiques », ligne « 4 demandes à traiter » repliée, historique pleine largeur avec tableau Client/Heure/Motif/Résultat/Durée, aucune colonne vide à droite, pas d'onglets locaux. (Recapturée après un 1er cadrage où le bloc demandes déployé repoussait l'historique hors viewport.) |
| `02-statistiques-deployees-desktop.png`                  | 1440×900 | **1440×900**       | Démo, stats ouvertes                                                               | Conforme : action « Réduire les statistiques » + chevron haut, une seule bande de 4 KPI, section conversion 47,5 % + comparaison indisponible (période all) + graphique hebdomadaire + début des cartes motifs/résultats ; aucun doublon KPI, aucun chevauchement.                                                                                                                     |
| `03-demandes-a-traiter-desktop.png`                      | 1440×900 | **1440×900**       | 4 demandes PENDING (fixtures), bloc déployé                                        | Conforme : en-tête « 4 demandes à traiter », 3 cartes visibles max (Vincent Fournier avec `callId`, Julie Bernard sans `callId`, Nathan Durand avec `callId`), bouton « Afficher les demandes supplémentaires », actions Rappeler / Marquer comme traité / menu, début de l'historique dessous.                                                                                        |
| `04-hybride-detail-reservation-desktop.png`              | 1440×900 | **1440×900**       | Appel réservation `f0a43ec1…` (Nathan Durand, 3 couverts, 141 €)                   | Conforme : 2 colonnes dans le flux, liste ~60,8 % / panneau 499 px, aucun fond assombri ni overlay, tableau compact 4 colonnes cliquable, panneau sticky, ligne sélectionnée avec bordure/fond, détail « Réservation confirmée » complet + « Informations client » replié.                                                                                                             |
| `05-hybride-detail-message-desktop.png`                  | 1440×900 | **1440×900**       | Appel message `22967717…` (Vincent Fournier, message fixture)                      | Conforme visuellement : 2 colonnes, panneau 499 px sans overlay, ligne sélectionnée, « Message laissé », contenu de la demande, « Marquer comme traité » + « Rappeler ». Capture initiale obtenue par URL directe avant correctif ; après `t_22f2b8c3`, la consultation successive réelle (Nathan → Vincent) est revalidée et le rendu du panneau est inchangé.                        |
| `06-hybride-theme-clair-desktop.png`                     | 1280×800 | **1280×800**       | Appel réservation, thème clair                                                     | Conforme : thème clair lisible, 2 colonnes, panneau 438 px, aucun overlay, ligne sélectionnée (fond gris clair + barre noire), détail réservation complet, contrastes corrects.                                                                                                                                                                                                        |
| `07-mobile-historique.png`                               | 390×844  | **390×844**        | Démo, thème sombre, `periode=all`                                                  | Conforme : pas d'onglets locaux, KPI 2×2 complets sans troncature ni `€` isolé, « Voir les statistiques », résumé « 4 demandes à traiter » replié, recherche + Filtres, historique dense en cartes groupées par jour, aucune barre horizontale.                                                                                                                                        |
| `08-mobile-detail.png`                                   | 390×844  | **390×844**        | Appel réservation ouvert depuis la liste                                           | Conforme : plein écran 390×844, bouton « Retour », client/téléphone/date/durée, réservation confirmée (date, heure, couverts, 141,00 €), « Informations client » replié, aucune troncature ni débordement.                                                                                                                                                                             |
| `09-tablette-consultation-appel.png`                     | 820×1180 | **820×1180**       | Appel réservation ouvert depuis la liste                                           | Conforme : détail plein écran 820×1180 (pas de 2 colonnes illisibles), bouton Retour, contenu complet et lisible, aucun débordement.                                                                                                                                                                                                                                                   |

## 5. Checklist fonctionnelle V2 (navigateur)

- ✅ Pas d'onglets locaux ; header + période ; KPI uniques ; stats lazy (0→1→1→1 GET) ; stats sans 2e bande KPI ; stats repliées par défaut.
- ✅ Bloc demandes : 3 max desktop, réductible, déployable, supplémentaires, indépendant de la période, 0 carte si vide (test), Messages traités sans `callId`, actions rappel/traitement/annulation/ouvrir détail/consulter client.
- ✅ Historique pleine largeur, tableau compact 4 colonnes + filtres regroupés en hybride, ligne sélectionnée identifiable, panneau inline sticky sans overlay, plein écran mobile/tablette, `CallDetailContent` partagé.
- ✅ Échap (après clic) ferme, focus et scroll restaurés ; fermeture ×/Échap/Retour après clic mobile/tablette OK.
- ✅ `?tab=performances` et `?tab=a-traiter` compatibles (desktop + mobile), `tab` retiré de l'URL ; URL sans PII ; première ouverture par `pushState`.
- ❌ **Consultation successive** : URL mise à jour, panneau figé sur l'ancien appel (aucune requête `/detail`).
- ❌ **Appel précédent/suivant** (boutons et flèches clavier) : URL mise à jour, panneau figé.
- ❌ **Fermeture depuis URL directe** : ×/Échap (desktop) et Retour (mobile) vident l'URL mais laissent le panneau/dialogue ouvert.
- ⚠️ Audio arrêté : couvert par test unitaire uniquement (0/942 enregistrements en démo) ; édition de réservation non incluse (limite V2 documentée dans le code et le Journal) ; erreurs isolées couvertes par tests unitaires (pas d'injection de panne en direct).

## 6. Défaut bloquant

**Titre** : `replaceState(window.history.state)` est court-circuité par Next 16 → `useSearchParams` ne reflète plus l'URL.

- **Fichier** : `apps/dashboard/src/app/dashboard/calls/page.tsx`
  - ligne 209 : `openDetail` (2e sélection / consultation successive)
  - ligne 231 : `navigateDetail` (précédent/suivant + page voisine)
  - ligne 245 : `closeDetail` quand `detailPushedRef.current === false` (URL directe)
  - ligne 102 : canonisation `tab` (même pattern, sans impact visuel constaté car l'état initial est lu une fois)
- **Reproduction** (démo locale, `http://localhost:3000/dashboard/calls?periode=all`) :
  1. Cliquer l'appel réservation `f0a43ec1-273c-4525-911c-09150e9a14f4` → panneau réservation, URL `?appel=f0a43ec1-…`.
  2. Cliquer l'appel message `22967717-417b-4d65-adcb-614e23e2cfb0` → l'URL passe à `?appel=22967717-…`, **le panneau reste sur Nathan Durand / Réservation confirmée**, 0 requête `/detail` supplémentaire.
  3. Ouvrir `?periode=all&appel=f0a43ec1-…` en direct puis cliquer × ou appuyer sur Échap → l'URL perd `appel`, **le panneau reste ouvert**.
  4. Mobile 390 : ouvrir `?appel=…` en direct puis « Retour » → URL sans `appel`, **dialogue toujours ouvert**.
  5. Bouton « Appel suivant » → URL vers l'appel suivant, panneau inchangé.
- **Cause racine** : `window.history.state` contient `__NA: true` (clés observées : `["__NA","__PRIVATE_NEXTJS_INTERNALS_TREE"]`). Dans Next 16.4.6, `window.history.replaceState` est patché (`node_modules/next/dist/client/components/app-router.js:302-312`) et retourne immédiatement si `data?.__NA || data?._N`, sans appeler `applyUrlFromHistoryPushReplace` → le routeur Next ne voit pas le changement d'URL et `useSearchParams()` conserve l'ancien `appel`.
- **Confirmation inverse** : `window.history.replaceState(null, '', url)` met bien à jour `useSearchParams` et le panneau (vérifié : bascule vers Vincent Fournier / Message laissé). Piste : ne plus passer `window.history.state` à `replaceState` (ou utiliser `router.replace`), et ajouter une régression réelle (les tests Vitest mockent `useSearchParams`/history et ne détectent pas ce comportement).
- **Preuve** : `docs/design/reviews/appels-v2/preuves/defaut-replaceState.txt`.
- **Impact** : signature UX « consultation successive » et « précédent/suivant » cassées, contenu obsolète sous nouvelle URL (violation § 10.4 / § 9), fermeture impossible depuis un lien direct. Carte de correction : **`t_22f2b8c3`** (suppernote-dev, priorité 95, workspace `dir` `/Users/hamza/Projects/Suppernote`, parent `t_8439accf`).
- **Résolution** : `t_22f2b8c3` a remplacé les 4 appels par `window.history.replaceState(null, '', url)` et ajouté le harnais de régression Next (`__NA`/`_N`) dans `page.test.tsx` (13 échecs avant, 38/38 après). Revalidation Hermes réelle ci-dessous.

## 7. Limites et écarts

- **Édition de réservation** : non incluse dans la V2 (consultation contextuelle + lien « Consulter la réservation » uniquement) ; limite documentée dans `CallDetailPanel` et le Journal.
- **Audio** : aucun enregistrement en démo (942/942 `NOT_REQUESTED`), donc arrêt audio vérifié par code + test uniquement.
- **Erreurs** : états d'erreur isolés couverts par Vitest, pas de panne réseau injectée en recette visuelle.
- **READ_ONLY** : non basculé visuellement (rôle local OWNER) ; test front READ_ONLY vert + tests API 403/200 verts.
- **Concurrence** : modifications API d'une autre carte dans le même working tree pendant la QA (redémarrages API, valeurs de synthèse modifiées 1 220/51 869 → 1 213/51 594). Non attribuables à la V2 ; ne pas interpréter comme un changement backend V2.
- **Aucun commit/push/PR/déploiement** ; working tree laissé tel quel (hors `docs/design/reviews/appels-v2/`).

## 8. Fixtures et état final

- Fixtures créées : 5 lignes `messages` (`qa-v2-fixture-msg-1..5`) sur `sokar_preview` (localhost) ; contenus et noms fictifs, 4 `PENDING` (3 avec `callId`, 1 sans) + 1 `DONE` sans `callId`.
- Nettoyage : `DELETE FROM messages WHERE id LIKE 'qa-v2-fixture-%'` → **5 supprimées**, `remaining_fixtures = 0`, `total_messages = 0`.
- Services finaux : dashboard `http://localhost:3000/dashboard/calls` → **200** ; API `http://127.0.0.1:4000/health` → **200** ; processus laissés actifs.

## 9. Attestation d'observation visuelle

Les 9 fichiers PNG ont été ouverts un par un avec `vision_analyze` après vérification `sips` de leurs dimensions réelles (tableau § 4). Constats : aucune capture ne montre d'onglet local résiduel, de seconde bande KPI, de fond assombri/overlay en mode hybride, de `€` isolé ou de troncature KPI mobile ; 01 a été recapturée pour montrer l'historique pleine largeur. La capture 05 avait été prise initialement par URL directe en raison du défaut § 6 ; après le correctif `t_22f2b8c3`, la consultation successive réelle est revalidée (§ 10) et le rendu du panneau est identique. Seuls écarts mineurs de cadrage : bas de tableau/cartes coupé par le viewport (scroll normal), barre basse mobile recouvrant une carte en cours de défilement (padding bas prévu en fin de liste).

## 10. Revalidation post-correctif (`t_22f2b8c3`)

- **Date / opérateur** : 21 décembre 2026 ~02:10 CET, Hermes (navigateur Chromium piloté, dashboard local 3000, API locale 4000, base démo locale).
- **Correctif** : 4 appels `window.history.replaceState(window.history.state, '', url)` → `window.history.replaceState(null, '', url)` dans `apps/dashboard/src/app/dashboard/calls/page.tsx` (canonisation `tab`, `openDetail`, `navigateDetail`, `closeDetail`). Tests dashboard : **38/38** (13 échecs reproduits avant correctif selon le worker dev).
- **Consultation successive** : clic Nathan Durand (réservation, URL `?appel=f0a43ec1…`) → clic Vincent Fournier (message, URL `?appel=22967717…`) : le panneau passe bien à Vincent Fournier / « Message laissé », l'ancien contenu disparaît, `history.length` reste à 3 (aucune entrée supplémentaire).
- **Appel suivant** : Nathan Durand (`?appel=f0a43ec1…`, heading panneau « Nathan Durand ») → clic « Appel suivant » → `?appel=195c342a…`, heading « Quentin Garnier », `history.length` inchangé (7).
- **Fermeture URL directe desktop** : `?periode=all&appel=f0a43ec1…` → clic « Fermer le détail de l’appel » → URL `?periode=all`, panneau disparu, tableau présent.
- **Fermeture URL directe mobile 390** : `?periode=all&appel=f0a43ec1…` → panneau plein écran → clic « Retour » → URL `?periode=all`, aucun dialogue Appels ouvert, contenu réservation absent.
- **Services finaux** : dashboard **200**, API **200**.
- **Preuve** : `docs/design/reviews/appels-v2/preuves/revalidation-hermes.txt`.
- **Verdict final** : **OK après reprise**. Limites inchangées : édition de réservation non incluse (documentée), audio non vérifiable en direct (0 enregistrement en démo), READ_ONLY couvert par tests, aucune action distante.
