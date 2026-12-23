# 01 — Identité visuelle de Suppernote

> Constat au 20 décembre 2026. Ce document décrit **ce qui existe** dans le dashboard (`apps/dashboard`), pas une refonte.
> Il intègre les directives permanentes de conception UI/UX (voir `07-AGENT-DESIGN-RULES.md`) : celles-ci priment sur les recommandations antérieures.
> Sources : `apps/dashboard/src/app/globals.css`, `apps/dashboard/tailwind.config.js`, `apps/dashboard/src/app/brand-palette.css`, `apps/dashboard/src/app/dashboard/_layout-client.tsx`, `docs/architecture/dashboard.md`, `docs/architecture/marketing-site.md`, et observation du rendu local (mode démo, 1440 px, 390 px, 820 px).

## 1. L'identité en une phrase

**Un cockpit minéral sombre, calme et précis** : noir profond, surfaces en verre fumé, ivoire comme unique point d'ancrage, métal champagne en accent discret. La profondeur vient des **couches et des liserés**, jamais d'un dégradé décoratif ni d'une couleur vive. Les seules couleurs sémantiques fortes sont réservées au plan de salle et à la validation d'onboarding.

Le dashboard se reconnaît à quatre marqueurs :

1. **La palette** : noir `#090909`, ivoire `#F5F5F2` / `#F3F1EC`, champagne `#8E877B`.
2. **Le chrome** : rail d'icônes à gauche, sélecteur d'espace centré `Copilot / Salle / Companion`, barre tactile en verre liquide sur mobile/tablette.
3. **Le contraste des surfaces** : tout est sombre, **sauf les aperçus clients** — e-mail, ticket, coupon, aperçu de site — volontairement clairs sur fond sombre. C'est un motif produit, pas un accident.
4. **La posture** : une action dominante par tâche (plusieurs actions importantes possibles si les tâches sont réellement indépendantes), le reste replié dans `Modifier` ou `…` ; les chiffres sont gros et tabulaires, les libellés discrets, jamais de texte en capitales.

## 2. Tokens de couleur existants

Tous les tokens sont définis en HSL dans `apps/dashboard/src/app/globals.css` et exposés à Tailwind dans `apps/dashboard/tailwind.config.js`. **Ne jamais utiliser de valeur hexadécimale ou de classe arbitraire dans le dashboard.**

### 2.1 Thème sombre (défaut) — `.dark`

| Token                   | Valeur réelle (`globals.css`) | Usage                                                |
| ----------------------- | ----------------------------- | ---------------------------------------------------- |
| `--background`          | `0 0% 3.5%` (≈ `#090909`)     | fond général                                         |
| `--foreground`          | `60 13% 95.5%` (≈ `#F5F5F2`)  | texte principal                                      |
| `--card`                | `0 0% 8.6% / 0.8`             | surface de carte                                     |
| `--popover`             | `0 0% 11.4% / 0.96`           | menus, popovers, surfaces flottantes                 |
| `--primary`             | `43 22% 94%` (≈ `#F3F1EC`)    | CTA ivoire, fond des états actifs                    |
| `--primary-foreground`  | `0 0% 6.7%` (≈ `#111111`)     | texte sur CTA / état actif                           |
| `--secondary`           | `0 0% 11.4% / 0.7`            | surfaces secondaires, badges neutres                 |
| `--muted`               | `0 0% 8.6% / 0.8`             | fonds atténués, pistes de contrôles                  |
| `--muted-foreground`    | `40 7.4% 68.2%`               | textes secondaires                                   |
| `--accent`              | `0 0% 11.4% / 0.7`            | fond de survol                                       |
| `--border`              | `0 0% 100% / 0.08`            | bordures et séparateurs                              |
| `--input`               | `0 0% 100% / 0.12`            | bordure de champs                                    |
| `--ring`                | `38 7.8% 52%`                 | anneau de focus (champagne)                          |
| `--brand` / `--metal`   | `38 7.8% 52%` (≈ `#8E877B`)   | accent champagne : nav active, focus, badges passifs |
| `--faint-foreground`    | `36 4% 47.5%` (≈ `#7E7A74`)   | métadonnées très discrètes                           |
| `--destructive`         | `0 25% 48%`                   | surfaces/boutons destructifs                         |
| `--destructive-text`    | `0 35% 60%`                   | **texte** d'erreur (mappé par `.text-destructive`)   |
| `--warning`             | `38 12% 58%`                  | sémantique neutre désaturée                          |
| `--warning-foreground`  | `0 0% 6.7%`                   | texte sur `warning`                                  |
| `--success` / `--info`  | `38 7.8% 52%` (champagne)     | sémantique neutre désaturée                          |
| `--onboarding-complete` | `142 85% 46%`                 | seule touche verte du produit                        |
| `--glass-2`             | `0 0% 11.4% / 0.7`            | panneau imbriqué dans une carte                      |
| `--glass-stroke`        | `0 0% 100% / 0.08`            | liseré spéculaire                                    |
| `--radius`              | `0.75rem`                     | rayon de référence                                   |

### 2.2 Thème clair — `.light`

Variante du **même** système minéral, sans bleu : fond ivoire `60 13% 95.5%`, surfaces blanc cassé `60 17% 97.6%`, texte `0 0% 6.7%`, CTA noir, accents champagne. Le thème est choisi par le toggle de la sidebar et persisté (`localStorage`, clé `sokar-dashboard-theme`, défaut sombre — `src/features/theme/dashboard-theme.tsx`).

### 2.3 Tokens dédiés au plan de salle

Groupes `--floor-status-*` (free, reserved, upcoming, late, occupied), `--floor-table-*` (surface, chair, idle, held, lit, lit-text, lit-chair, accent, text, muted) et `--floor-table-glow-near/far`. En sombre, une table assise s'éclaire (`table-lit` ivoire) avec un halo de bougie ; en clair, la même logique passe sur une surface blanche et un rail gris métal. Le parquet du plan est décoré par `.floor-plan-parquet`.

### 2.4 Couleurs du marketing public (hors dashboard)

`apps/dashboard/src/app/brand-palette.css` remplace les tokens sous `.brand-palette` (bleu nuit → ardoise : `213 28% 52%`, `--background 218 30% 4.5%`, etc.) et sur `.day-home`/`.day-paper` (palette narrative « journée de service »). Les pages publiques Suppernote vivent donc dans **un autre univers chromatique** que le dashboard : c'est voulu. Voir §6.

### 2.5 Contrastes calculés (vérifiables)

À partir des valeurs HSL des tokens (formule WCAG) :

| Paire                               | Sombre | Clair                   |
| ----------------------------------- | ------ | ----------------------- |
| `foreground` sur `background`       | 18,2:1 | 17,3:1                  |
| `muted-foreground` sur `background` | 9,2:1  | **4,7:1** (limite AA)   |
| `faint-foreground` sur `background` | 4,7:1  | **2,0:1 — insuffisant** |
| `destructive-text` sur `background` | 5,7:1  | 6,5:1                   |
| `warning-foreground` sur `warning`  | 6,6:1  | —                       |
| `primary-foreground` sur `primary`  | 16,7:1 | —                       |

À retenir : en **mode clair**, `--faint-foreground` et les textes champagne deviennent sous le seuil lisible ; de même, certains segments beige de barres (`Soir · 62 %`) paraissent faibles en clair. **Le mode sombre est la référence artistique ; le mode clair doit atteindre le même niveau de finition.** Ces écarts sont donc à corriger (contrastes compris), pas à accepter comme un confort secondaire.

## 3. Typographie

- **Famille** : `Inter, system-ui, -apple-system, sans-serif` déclarée sur `body` (`globals.css`). `apps/dashboard` n'embarque pas Inter (les fichiers présents sont `fraunces-latin.woff2`, `outfit-latin.woff2`, `plus-jakarta-sans-latin.woff2`). Sur un poste sans Inter, la pile système s'applique.
- **Marque** : `font-brand` = Fraunces (chargée dans `apps/dashboard/src/app/dashboard/layout.tsx` via `next/font/local`, variable `--font-brand`), réservée au mot-symbole et aux usages éditoriaux. Les pages publiques (`MarketingShell.tsx`) chargent en plus Outfit (`--font-display`) et Plus Jakarta Sans (`--font-sans`).
- **Échelle observée dans le dashboard** — **décision (prompt maître)** : deux niveaux de titres assumés, `font-semibold tracking-tight`, un seul `h1` sémantique par page ; les exceptions existantes justifiées par une contrainte métier ou opérationnelle sont conservées.

| Usage                                                                                | Classes réellement utilisées                       | Taille rendue          |
| ------------------------------------------------------------------------------------ | -------------------------------------------------- | ---------------------- |
| Titre de page — parcours, éditeurs, pages de travail (majorité)                      | `text-xl font-semibold tracking-tight md:text-2xl` | 20 → 24 px             |
| Titre de page — pages principales (Pilotage, Briefing, Connect, Expériences, Widget) | `text-2xl … md:text-3xl` ou `sm:text-3xl`          | 24 → 30 px             |
| Titre de section                                                                     | `text-lg font-semibold sm:text-xl`                 | 18 → 20 px             |
| Titre de carte / ligne                                                               | `text-base font-semibold`                          | 16 px                  |
| Texte courant                                                                        | `text-sm`                                          | 14 px                  |
| Libellés, boutons, champs                                                            | `text-sm` / `text-base` (input sur mobile)         | 14–16 px               |
| Métadonnées, badges, aides                                                           | `text-xs`                                          | 12 px (minimum imposé) |
| Chiffre héros (couverts du jour)                                                     | `text-4xl … lg:text-5xl tabular-nums`              | 36 → 48 px             |
| Chiffre KPI                                                                          | `text-2xl … lg:text-3xl tabular-nums`              | 24 → 30 px             |

- **Règle de titre de page (décision)** : pages principales = `text-2xl font-semibold tracking-tight md:text-3xl` ; parcours de création, éditeurs et pages de travail = `text-xl font-semibold tracking-tight md:text-2xl` ; un seul `h1` sémantique par page ; conserver les exceptions justifiées par une contrainte métier ou opérationnelle.
- Les chiffres utilisent `tabular-nums` sur les KPI (Pilotage, etc.). Les titres utilisent `tracking-tight`.
- **Interdit par ESLint** (`apps/dashboard/eslint.config.mjs`, règle `no-restricted-syntax`) : `uppercase`, `tracking-wide/wider/widest`, `text-[10px]`, `text-[11px]`. Les exceptions datées du 2026-10-28 sont listées dans `ignores` (ex. `GaugeDial.tsx`, `FloorPlanCanvas.tsx`, `customers/page.tsx`) et doivent disparaître à la refonte de chaque écran.
- `docs/architecture/dashboard.md` et les directives interdisent les **sous-titres explicatifs génériques** : les informations nécessaires à la compréhension d'une action restent visibles au bon endroit ; une précision d'appoint va dans une infobulle (`Tooltip` + `Info` en `h-3.5 w-3.5`).

## 4. Espacements, formes, élévation

- **Shell desktop** (`_layout-client.tsx` + `globals.css`) : rail d'icônes de 64 px (variante compacte par défaut), sidebar étendue à 16 rem ; contenu `padding: 0 2rem 2rem 6rem` en compact (mesuré), 16 rem à gauche en étendu. Le sélecteur d'espace flotte en haut au centre (`top-3`, pilule `h-12`).
- **Conteneur** : `.suppernote-container` = `max-w-7xl px-6 py-8 md:px-8` (1280 px max).
- **Blocs** : `space-y-4` pour un flux serré (Pilotage), `space-y-6` pour une page (Campagnes, Connect), cartes en `p-4`/`p-6`, listes en `divide-y divide-border`.
- **Rayons** : cartes `rounded-2xl` (16 px), contrôles/boutons `rounded-lg` (12 px via `--radius`), pills `rounded-full`. **Décision** : conserver les rayons de 16 et 12 px selon les composants existants ; ne pas lancer de migration de rayons. Le `tailwind.config.js` redéfinit `rounded-lg` = `--radius` (12 px) et `rounded-xl` (natif) vaut aussi 12 px : les deux classes sont équivalentes dans le code actuel, sans qu'il faille modifier la config pour autant.
- **Hauteurs** : boutons `h-10` (40 px), `sm` 36 px, `lg` 44 px ; champs `h-10` ; segmented controls `h-11`/`h-12` ; cibles tactiles 44 px sur les actions mobiles clés (`min-h-11`, `min-h-[44px]`).
- **Élévation** : `shadow-sm` sur les cartes du quotidien, `shadow-2xl` + `backdrop-blur-xl` sur les surfaces flottantes (menus, dialogues, barre mobile). Les cartes n'ont pas d'ombre colorée ; la profondeur est portée par le liseré `border-border` et les couches `bg-card/95`.
- **Verre** : combinaisons récurrentes `bg-card/95 backdrop-blur-xl` (dialogues), `bg-popover/95 border-border shadow-2xl` (menus), `bg-background/60 backdrop-blur-sm` (voile). La barre mobile (`dashboard-mobile-nav__inner`) pousse le verre plus loin (dégradés radiaux, liserés, lentille liquide) — c'est le seul endroit où le « liquid glass » est pleinement assumé.
- **Animations** : `transition-all duration-200` par défaut sur les interactifs ; `tailwindcss-animate` pour les ouvertures de dialogues ; courbes `cubic-bezier(0.22, 1, 0.36, 1)` pour la nav mobile ; `@media (prefers-reduced-motion: reduce)` neutralise animations et transitions (`globals.css`).

## 5. Iconographie et composants visuels

- **Icônes** : `lucide-react` uniquement, taille 14–20 px selon le contexte, `strokeWidth` 1.75–2.25. Le style d'écran actuel demande de **garder les icônes fonctionnelles** (copier, lien externe, retour, `+`, chevrons, statut) et de **supprimer les icônes décoratives** (`docs/architecture/dashboard.md`).
- **Badges de statut** : `StatusBadge` (`src/components/StatusBadge.tsx`) — cinq niveaux sémantiques : `action` (à traiter), `progress` (contour 2 px), `done` (fond ivoire), `neutral` (fond `secondary`), `error` (fond `destructive`). À utiliser pour tout statut, le niveau se choisit par sens. **Décision (prompt maître)** : pour une action requise, privilégier un **contour discret** ; réserver les surfaces d'alerte renforcées aux situations qui nécessitent réellement une attention particulière. L'implémentation actuelle du niveau `action` (fond `warning`) est un écart à aligner lors d'une intervention dédiée sur le composant, pas par une migration globale (cf. `docs/architecture/dashboard.md`).
- **Badges génériques** : `Badge` (`ui/badge.tsx`) existe pour les libellés non statutaires (ex. `Pro`, `Démo`, compteurs). Il ne doit pas porter un statut.
- **Séparateurs** : `border-border` / `divide-border`, jamais de trait plus clair que 8 % en sombre.
- **Aperçus clairs** : e-mail (campagne, relances VIP), ticket d'expérience, coupon fidélité, aperçu de page publique. Ils utilisent `bg-primary`/`bg-background` inversés, en contraste volontaire avec l'écran sombre. C'est à préserver.

## 6. Trois univers visuels (à ne pas confondre)

| Univers                                                 | Surface                                             | Langage                                                                                                                                                                                                                                              |
| ------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dashboard Suppernote** (Copilot, Salle, Companion)    | `apps/dashboard`                                    | minéral sombre par défaut, ivoire/champagne, pas de photo, icônes lucides, densité maîtrisée                                                                                                                                                         |
| **Site public Suppernote** (accueil, tarifs, démo, SEO) | `apps/dashboard` pages publiques + `MarketingShell` | `brand-palette` bleu nuit, `day-home`/`day-paper`, Fraunces + Outfit + Plus Jakarta, titres éditoriaux, narration « journée de service » (`docs/architecture/marketing-site.md`)                                                                     |
| **Sites publics des restaurants** (Connect)             | `apps/connect`                                      | **identité propre de chaque établissement** (ex. Carmelo : crème, rouge brique, script + serif + sans, photo de salle). Le widget et la page de réservation s'adaptent aux couleurs du restaurant (`lib/widget-colors.ts`, `widget-preview-url.ts`). |

Le dashboard et les sites publics partagent la même exigence de soin, pas la même palette. **Ne jamais appliquer la palette bleu nuit ou les polices marketing au dashboard**, et ne pas imposer la palette minérale aux sites des restaurants.

## 7. Règles existantes à préserver (opposables à tout agent)

1. **Tokens uniquement** : classes sémantiques Tailwind (`bg-background`, `text-muted-foreground`, `border-border`), jamais de hex ni de valeur arbitraire (`marketing-claims.test.ts` et `stylelint` contrôlent une partie).
2. **Pas de couleur décorative** : le champagne est un accent fonctionnel (focus, nav active, métadonnées), pas une décoration.
3. **Pas de dégradé dans le dashboard** sauf les effets de verre de la nav mobile et les tokens `floor-table-glow` du plan de salle.
4. **Pas de sous-titre explicatif générique** ; les informations nécessaires à la compréhension d'une action restent visibles au bon endroit, une précision d'appoint va dans `Tooltip` + `Info`.
5. **Pas de majuscules, tracking large, ni texte < 12 px** hors exceptions ESLint datées.
6. **Une action dominante par tâche** ; plusieurs actions importantes peuvent coexister si elles appartiennent à des tâches réellement indépendantes ; le reste dans `DropdownMenu` ou via un bouton `Modifier`.
7. **Toute suppression/déconnexion passe par `ConfirmDialog`**.
8. **Statuts = `StatusBadge`**, niveau choisi par sens ; pour une action requise, privilégier un contour discret ; réserver les surfaces d'alerte renforcées aux situations qui nécessitent réellement une attention particulière.
9. **Montants, %, durées, dates relatives = `lib/format.ts`** (`formatEUR`, `formatPercent`, `formatDuration`, `formatRelativeDateTime`).
10. **États vides typés** : distinguer première utilisation, absence normale de données, aucun résultat après filtrage, fonctionnalité non configurée, fonctionnalité indisponible (`FeatureLockCard`), erreur de chargement (`DataFetchError`) ; adapter message et action ; une ligne factuelle suffit pour l'absence normale.
11. **Erreur d'action = toast `sonner`** ; `DataFetchError` seulement au chargement. Un verrou de formule n'est pas une erreur : `FeatureLockCard`.
12. **Navigation locale : deux niveaux maximum** (`SectionTabs` + onglets de page `ui/tabs`). Filtres de données, périodes et catégories = contrôles locaux.
13. **`vous` partout**, jamais `tu`, jamais « on » → « nous » (test `onboarding-tone.test.ts`).
14. **`transition-all duration-200`** sur les interactifs ; animations décoratives interdites.
15. **CSS global interdit** : pas de sélecteur d'élément structurel (`header`, `div`…) dans `globals.css`, pas de `!important`, pas de z-index arbitraire, tailles en `rem/em` (stylelint, `packages/config/.stylelintrc.json`).
16. **Préserver l'identité** : ne pas modifier styles globaux, tokens, navigation, polices ou composants partagés pour une seule page sans analyse des conséquences transversales ; ne jamais transformer une amélioration locale en refonte globale.
17. **Le mode sombre est la référence artistique ; le mode clair doit atteindre le même niveau de finition.**
18. **Préserver les identifiants techniques nécessaires au fonctionnement** même lorsque leur présentation doit évoluer ; retirer les termes internes, références techniques, noms de fonctionnalités expérimentales et jargon incompréhensible pour un restaurateur.

## 8. Arbitrages intégrés (décisions validées)

- **Échelle de titres** : deux niveaux assumés (§3), un seul `h1` par page, exceptions justifiées conservées.
- **Mode clair** : même niveau de finition que le sombre ; le sombre reste la référence.
- **`StatusBadge` niveau `action`** : contour discret privilégié ; surfaces d'alerte renforcées réservées aux attentions réelles ; alignement du composant lors d'une intervention dédiée.
- **Surfaces et rayons** : `Card` privilégié pour les nouvelles surfaces ; pas de migration automatique des `.suppernote-card` existantes ; conserver les rayons de 16 et 12 px.
- **États vides** : taxonomie à six situations (§7.10), message et action adaptés.

## 9. Références internes officielles

- **Nouvelle campagne** — parcours guidés, étapes, choix visuels, aperçus, actions de progression.
- **Pilotage** — visualisation des données, hiérarchie des indicateurs, densité, graphiques.
- **Expériences** — interactions métier, planification, manipulation directe, simulation du résultat.
- **Widget** — configuration progressive, aperçu client.
- **Connect** — édition de contenu et personnalisation en temps réel, **sous réserve de vérification fonctionnelle**.
- **Salle** — interactions opérationnelles et tactiles, **sous réserve de validation pendant un service représentatif**.

S'inspirer des qualités précises de ces interfaces sans reproduire leurs défauts ni leurs structures : une page de gestion de clients n'a pas à ressembler à un éditeur de campagne.

Captures (références historiques — le code et les interfaces actuelles permettent de vérifier les évolutions) : `docs/design/captures/` — `pilotage.png`, `campagne-new.png`, `experiences.png`, `widget.png`, `connect.png`, `salle-desktop2.png`, `public-restaurant-desktop.jpg`, `widget-public-desktop.jpg`.
