# 06 — Liste de contrôle qualité

> À appliquer avant de déclarer une interface « terminée », lors de toute intervention UI/UX du dashboard (`apps/dashboard`) ou des surfaces publiques (`apps/connect`, `apps/dashboard` marketing).
> Chaque case cochée doit pouvoir être justifiée par une observation, un test ou une commande. Pas de « ça a l'air bon ».
> Les règles de référence et la méthode obligatoire sont dans `07-AGENT-DESIGN-RULES.md` ; les directives permanentes priment sur les recommandations antérieures.

## 0. Cadre (avant d'écrire une ligne)

- [ ] J'ai lu `AGENTS.md`, `docs/architecture/dashboard.md` (et `marketing-site.md` pour une page publique), ainsi que les documents `docs/design/01` à `04` utiles.
- [ ] J'ai observé la page actuelle dans le navigateur avec des données représentatives, identifié sa famille et répondu aux 10 questions de méthode (`07` §1).
- [ ] J'ai analysé en **CONSERVER / AMÉLIORER / SUPPRIMER / AJOUTER**.
- [ ] J'ai identifié le **niveau d'intervention** : 0 conservation, 1 polissage, 2 optimisation, 3 réinvention — le niveau minimal suffisant, justifié par des observations concrètes. Une demande d'amélioration n'est pas une demande de refonte ; en cas de doute, je conserve.
- [ ] J'ai vérifié qu'un composant/pattern existe déjà (`02-COMPONENT-LIBRARY.md`, `04-PAGE-PATTERNS.md`) avant d'en créer un.
- [ ] J'ai relu la page dans le navigateur (pas seulement le code), en mode démo/local, sans déclencher d'action externe.

## 1. Identité et tokens

- [ ] Seuls les tokens sont utilisés : `bg-background`, `text-muted-foreground`, `border-border`, `bg-card`, `text-primary`, etc. Aucun hex, aucune classe arbitraire (`[#…]`, `bg-[hsl…]`) dans le dashboard.
- [ ] Aucun dégradé, glow ou ombre colorée décorative (hors verre de la barre mobile et tokens `floor-*`).
- [ ] Le champagne (`--brand`/`--metal`) reste un accent : pas de grande surface champagne.
- [ ] Les icônes sont `lucide-react`, fonctionnelles uniquement, taille cohérente, `aria-hidden` si décoratives.
- [ ] Les aperçus clients (e-mail, ticket, coupon) restent **clairs sur fond sombre** lorsqu'ils existent.
- [ ] Le mode clair a été vérifié si l'écran l'utilise : il doit atteindre le même niveau de finition que le mode sombre (référence artistique), textes `muted`/`faint`, segments beige et contrastes compris.

## 2. Hiérarchie et contenu

- [ ] Il y a **un seul `h1` sémantique** par page, conforme à l'échelle à deux niveaux : pages principales `text-2xl md:text-3xl tracking-tight`, parcours/éditeurs/pages de travail `text-xl md:text-2xl tracking-tight` ; exceptions justifiées conservées.
- [ ] Aucun sous-titre explicatif générique ; les informations nécessaires à la compréhension d'une action restent visibles au bon endroit ; une précision d'appoint va dans un `Tooltip` (`Info` en `h-3.5 w-3.5`).
- [ ] L'information d'**état** (statut, chiffre clé, dernière visite) est visible avant la configuration.
- [ ] La configuration est repliée (`<details>`, `Modifier`, `DropdownMenu`) quand elle n'est pas l'action du moment.
- [ ] Chaque chiffre a un périmètre compréhensible (libellé précis ou infobulle), aucun KPI décoratif.
- [ ] Aucun texte en capitales, aucun `tracking-wide/wider/widest`, aucun texte < 12 px (`text-xs` minimum) — sauf exception ESLint datée que je ne dois pas étendre.
- [ ] La page reste sobre : pas de bannière marketing, pas de photo générique, pas de texte de vente.

## 3. Parcours et actions

- [ ] **Une action dominante par tâche** ; les actions secondaires sont `outline`, `ghost` ou dans un menu. Plusieurs actions importantes peuvent coexister lorsqu'elles appartiennent à des tâches réellement indépendantes.
- [ ] Une même tâche n'est pas proposée deux fois (pas de double CTA/menu redondant) ; les doubles actions sont prévenues (bouton désactivé pendant l'action, idempotence).
- [ ] Chaque action a un libellé qui annonce sa conséquence réelle (`Voir les destinataires`, `Enregistrer la date et continuer`, `Programmer la campagne`, `Publier les modifications`, `Ajouter une réservation`, `Consulter les disponibilités`), pas « Valider » ou « Suivant ».
- [ ] Une action dont la condition n'est pas remplie est **désactivée avec sa raison visible**, ou redirige vers ce qu'il faut corriger.
- [ ] Toute suppression, déconnexion, action irréversible ou coûteuse passe par `ConfirmDialog` (case d'acquittement si nécessaire).
- [ ] Après une action, l'utilisateur sait où il en est : toast `sonner`, état mis à jour, brouillon identifié, retour possible.
- [ ] Le contexte est conservé après modification (filtres, date, onglet, sélection).
- [ ] Aucun envoi/paiement/publication n'est simulé comme réussi : l'état réel est dit (« brouillon », « envois désactivés », « phase pilote »).

## 4. Composants et cohérence

- [ ] `Button`, `Input`, `Select`, `Dialog`, `Tabs`, `Table`, `Card` viennent de `components/ui/*`. Pour les nouvelles surfaces, `Card` est privilégié ; aucune migration automatique des `.suppernote-card` existantes ; rayons de 16 et 12 px conservés.
- [ ] Tout statut utilise `StatusBadge` avec un niveau choisi par sens (`action`, `progress`, `done`, `neutral`, `error`). Pour une action requise, privilégier un contour discret ; les surfaces d'alerte renforcées sont réservées aux situations nécessitant réellement une attention particulière. `Badge` est réservé aux libellés (`Pro`, compteur).
- [ ] Une erreur de chargement utilise `DataFetchError` ; une fonctionnalité non configurée ou indisponible utilise `FeatureLockCard` ; une erreur d'action utilise un toast.
- [ ] La navigation locale compte **deux niveaux maximum** : `SectionTabs` / `navSections` pour la section, `ui/tabs` pour les onglets de page. Aucun onglet créé par fonctionnalité.
- [ ] Les filtres de données, périodes et catégories sont des contrôles locaux (segmented, select), pas de la navigation.
- [ ] Les classes sont composées avec `cn()` ; pas de style inline sauf dimension dynamique nécessaire.
- [ ] Les montants, pourcentages, durées, dates relatives passent par `lib/format.ts`.

## 5. États à vérifier (quand ils existent)

| État                               | À vérifier                                                                             | Preuve attendue |
| ---------------------------------- | -------------------------------------------------------------------------------------- | --------------- |
| Chargement                         | `Skeleton` à la bonne hauteur (pas de saut), pas de spinner plein écran sans texte     | capture ou test |
| Première utilisation (compte neuf) | message utile, pas de surcharge, prochaine étape évidente                              | capture         |
| Absence normale de données         | message d'**une ligne**, factuel ; CTA seulement s'il guide vraiment                   | capture         |
| Aucun résultat après filtrage      | message spécifique + action pour lever/réinitialiser le filtre                         | capture         |
| Fonctionnalité non configurée      | orienter vers la configuration (pas un vide générique)                                 | capture         |
| Fonctionnalité indisponible        | `FeatureLockCard` / explication + chemin utile                                         | capture         |
| Données réelles                    | libellés, unités, tri, valeurs nulles, décimales FR                                    | capture         |
| Volume important                   | scroll/pagination, largeur des colonnes, pas de débordement                            | capture ou test |
| Textes longs / noms longs          | pas de débordement, troncature propre ou retour à la ligne, hiérarchie conservée       | capture         |
| Montants importants                | unités, séparateurs, largeur de colonne, pas de chevauchement                          | capture         |
| Double action                      | pas de double envoi possible (bouton désactivé pendant l'action, idempotence)          | test/capture    |
| Erreur de chargement               | `DataFetchError` + `Réessayer`, ne pas afficher « vide »                               | test/capture    |
| Erreur d'action                    | toast ou message inline, action conservée                                              | test            |
| Succès                             | feedback visible et non ambigu                                                         | test/capture    |
| Modification                       | état modifié reflété sans rechargement, focus conservé                                 | test manuel     |
| Désactivation                      | raison visible ou tooltip, `disabled` accessible                                       | capture         |
| Permissions insuffisantes          | route/action masquée côté UI **et** refus côté API ; écran de verrou adapté            | test de rôle    |
| Mode sombre                        | rendu par défaut conforme aux tokens                                                   | capture         |
| Mode clair                         | même niveau de finition que le sombre : lisibilité des textes secondaires et accents   | capture         |
| Ordinateur (1440)                  | mise en page de référence                                                              | capture         |
| Tablette (820)                     | pas de débordement, cibles confortables                                                | capture         |
| Mobile (390)                       | navigation adaptée, tableaux remplacés par cartes ou scroll maîtrisé                   | capture         |
| Navigation clavier                 | focus visible, ordre logique, Échap ferme les dialogues, `aria-current`/`aria-pressed` | test manuel     |

## 6. Accessibilité et responsive

- [ ] Chaque bouton icône a un `aria-label` ; chaque champ a un `Label` associé ou un `aria-label`.
- [ ] Les changements d'état clefs utilisent `aria-current`, `aria-pressed`, `aria-expanded`, `role="status"`, `role="alert"` là où c'est pertinent.
- [ ] Focus visible (`focus-visible:ring-2`), jamais supprimé sans remplacement.
- [ ] Cibles tactiles ≥ 44 px pour les actions principales sur mobile ; la barre mobile ne masque pas la dernière ligne (`padding-bottom` réservé).
- [ ] Contrastes : texte principal ≥ 7:1, secondaire ≥ 4,5:1 ; **le mode clair doit atteindre le même niveau que le sombre** — corriger `faint-foreground` (actuellement ~2:1) et les accents champagne.
- [ ] `prefers-reduced-motion` respecté (pas d'animation indispensable à la compréhension).
- [ ] Responsive testé aux largeurs de la stack : mobile 390, iPad 820, desktop 1440 (voir `apps/dashboard/e2e` projets `iphone-13`, `ipad-mini`, `desktop-1440`).
- [ ] Les tableaux ne débordent pas ; `overflow-x` géré ; libellés lisibles.
- [ ] Les dialogues sont utilisables au clavier, ont un titre, un `DialogDescription`, et se ferment par Échap.

## 7. Copy et formats

- [ ] `vous` partout, jamais `tu` ; « on » → « nous ».
- [ ] Vocabulaire de salle ; supprimer termes internes, références techniques, noms de fonctionnalités expérimentales, jargon incompréhensible et anglicismes inutiles.
- [ ] Orthographe et accords vérifiés (ex. « WhatsApp bientôt disponible » au singulier).
- [ ] Aucun nom de marque hérité (`Sokar`) visible côté utilisateur ; les identifiants techniques nécessaires au fonctionnement (ex. préfixe `SKR-`) sont préservés, leur présentation évolue s'ils exposent l'héritage.
- [ ] Devise `€`, espace insécable avant `€`/`%` fournie par `formatEUR`/`formatPercent` ; dates `fr-FR`.
- [ ] Erreurs : ce qui s'est passé + quoi faire, sans blâme.

## 8. Vérifications techniques (à exécuter avant de dire « terminé »)

Commandes de référence (adapter au périmètre) :

```zsh
# Types
pnpm --filter @suppernote/dashboard typecheck

# Lint JS/TS (inclut le garde-fou style : capitales, tracking, text-[10/11px])
pnpm --filter @suppernote/dashboard exec eslint src/<chemin>

# CSS guardrails (sélecteurs structurels, hex, !important, z-index arbitraire, unités)
pnpm lint:css

# Tests ciblés (Vitest) du/des fichiers touchés
pnpm --filter @suppernote/dashboard exec vitest run <chemin.test.tsx>

# Test de ton de l'API (vous / pas « tu »)
pnpm --filter @suppernote/api exec vitest run src/modules/restaurants/__tests__/onboarding-tone.test.ts

# Mise en page large / mobile (si l'écran est couvert)
pnpm --filter @suppernote/dashboard test:e2e
pnpm test:visual

# Avant PR
pnpm test
pnpm build
```

- [ ] `typecheck` passe.
- [ ] `eslint` passe sur les fichiers touchés (aucune nouvelle exception).
- [ ] `lint:css` passe.
- [ ] Les tests pertinents passent (composant, page, tonalité).
- [ ] Le serveur local démarre et la page s'affiche réellement (capture ou vérification manuelle).
- [ ] Aucun secret, aucune donnée personnelle dans le code, les commentaires, les tests, les captures ou le Kanban.
- [ ] Aucune dépendance ajoutée sans validation.
- [ ] Aucun changement non lié au périmètre (pas de refactor opportuniste).

## 9. Preuves à joindre à la carte Kanban

- [ ] Route(s) touchée(s) et capture(s) avant/après dans des conditions équivalentes (mêmes données/viewports ; desktop 1440, tablette 820, mobile 390 si concerné).
- [ ] Liste des composants réutilisés ou ajoutés (avec chemins).
- [ ] Commandes exécutées et résultat réel (copier-coller court).
- [ ] Aucune régression sur les composants partagés et les écrans voisins (vérifié).
- [ ] Décision artistique éventuelle signalée (si un arbitrage est nécessaire, ne pas trancher seul).
- [ ] État des points non vérifiés (dire honnêtement ce qui n'a pas été testé) ; n'affirmer jamais avoir vérifié un état non testé.

## 10. Définition de « terminé »

Une interface est terminée quand : elle respecte l'identité et les tokens, elle a une action dominante claire par tâche (sans double action), tous ses états existants (chargement, vide typé, erreur, succès, désactivé, permission) sont traités, elle est lisible sur desktop/tablette/mobile aux largeurs de référence et en mode sombre comme en mode clair, la copy est conforme, et les vérifications techniques passent avec des preuves jointes.
