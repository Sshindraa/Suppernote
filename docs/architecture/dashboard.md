# Dashboard Architecture

## Stack

- Next.js 15 App Router.
- React 19, Tailwind 3, Shadcn UI, Lucide.

## UI rules

- **Avant toute intervention UI/UX**, lire `docs/design/07-AGENT-DESIGN-RULES.md` (règles permanentes) et les documents `docs/design/` qu'il cite. En cas de divergence, la décision validée la plus récente (ou signalée par le fondateur) prime ; les contraintes techniques et de sécurité de ce fichier et de `AGENTS.md` restent intégralement applicables.
- French-first copy.
- Tailwind colors must use design tokens / Shadcn CSS vars (`bg-background`, `text-muted-foreground`, `border-border`). No arbitrary hex classes.
- Shadcn UI from `@/components/ui/*`; icons from `lucide-react`; class composition via `cn()`.
- Components must handle loading, empty, error, and data states.
- Interactive elements should include `transition-all duration-200`.
- Layouts should be spacious (`p-6`/`p-8`) and responsive at iPad width.
- Le mode sombre est la référence artistique ; le mode clair doit atteindre le même niveau de finition.
- Pour les surfaces nouvelles, `Card` est privilégié ; ne pas migrer automatiquement les `.suppernote-card` existantes ; conserver les rayons de 16 et 12 px.
- Marketing pages should stay static when possible (`○`, not `ƒ`).

## Style des écrans

Références internes officielles et patterns : `docs/design/04-PAGE-PATTERNS.md` (Nouvelle campagne, Pilotage, Expériences, Widget, Connect, Salle — avec leurs réserves de vérification).

- Pas de sous-titre explicatif générique : les informations nécessaires à la compréhension d'une action restent visibles au bon endroit ; une limite ou une précision d'appoint va dans une infobulle (`Tooltip` avec `Info` en `h-3.5 w-3.5`).
- Pas d'icône décorative. Gardez les icônes fonctionnelles : copier, lien externe, retour, `+`, chevrons, statut.
- Pas de majuscules, de micro-titres en capitales, de `tracking-wide`, `tracking-wider` ou `tracking-widest`, ni de texte sous 12 px (`text-xs` est le minimum). Garde-fou : `no-restricted-syntax` dans `apps/dashboard/eslint.config.mjs`. Les exceptions sont datées et listées dans `ignores` : retirez-les à la refonte de chaque écran.
- Hiérarchie : l'état de l'élément et l'action utile d'abord. La configuration se replie (`<details>` avec chevron, sans marqueur natif, ou bouton « Modifier »). Une action dominante par tâche ; plusieurs actions importantes peuvent coexister si elles appartiennent à des tâches réellement indépendantes ; le reste dans un `DropdownMenu` (…).
- Toute suppression ou déconnexion passe par `ConfirmDialog`.
- Statut : toujours `StatusBadge` (`components/StatusBadge.tsx`), cinq niveaux à remplissage fixe. `action` : à traiter. `progress` : en cours ou actif. `done` : terminé ou succès. `neutral` : neutre ou archivé. `error` : erreur ou annulé. Le niveau se choisit par sens, une seule correspondance explicite par écran.
- Montants, pourcentages, durées et dates relatives : `lib/format.ts` (`formatEUR`, `formatPercent`, `formatDuration`, `formatRelativeDateTime`).
- États vides : distinguer première utilisation, absence normale de données, aucun résultat après filtrage, fonctionnalité non configurée, fonctionnalité indisponible et erreur de chargement ; adapter message et action (`docs/design/07-AGENT-DESIGN-RULES.md`). Pour l'absence normale, une ligne suffit ; une phrase d'accompagnement n'est permise que si elle guide vraiment.
- Erreur d'action : toast (`sonner`). `DataFetchError` seulement au chargement.
- Onglets : deux niveaux de navigation locale maximum — de section en liens texte (`SectionTabs`) ; onglets de page soulignés (`components/ui/tabs`) ; filtres/périodes/catégories = contrôles locaux.
- Tokens Tailwind uniquement, `vous`, `transition-all duration-200` sur les éléments interactifs.
- Statut `action` : pour une action requise, privilégier un contour discret ; réserver les surfaces d'alerte renforcées aux situations qui nécessitent réellement une attention particulière. L'implémentation actuelle du niveau `action` de `StatusBadge` (aplat `warning`) reste à aligner lors d'une intervention dédiée sur le composant, sans migration globale.

## CSS guardrails (stylelint)

`pnpm lint:css` locks the following rules in `apps/*/src/**/*.css` (config `.stylelintrc.json` at root):

- No raw structural element selectors (`header`, `main`, `section`, `nav`, `footer`, `aside`, `article`, `button`, `div`) — they cause global bugs when styled in `globals.css` (see `header { position: fixed }` incident of July 2026).
- No hex colors (`#fff`).
- No `!important` (except a commented `stylelint-disable-next-line` for accessibility).
- No arbitrary z-index (use 0-50 or `var(--z-*)`).
- `font-size` in `rem`/`em` only.

## Copy tone

- Use `vous` everywhere, never `tu`. Suppernote is a B2B SaaS billed monthly to restaurant managers (40-60, non-dev). `tu` feels consumer/developer-tool.
- Includes: onboarding (steps, modal, guard, dashboard), tooltips, error messages, banners, marketing copy.
- Indefinite pronoun `on` → `nous` in user-facing copy (OK in code comments).
- A Vitest test (`onboarding-tone.test.ts`) enforces the convention.
