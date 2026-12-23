# 07 — Règles design permanentes pour les agents

> Instructions **obligatoires** pour toute intervention UI/UX sur Suppernote (dashboard `apps/dashboard`, Connect `apps/connect`, widget, pages publiques).
> Ce fichier est la porte d'entrée opérationnelle. Les documents `01` à `06` détaillent le constat et les patterns ; les directives permanentes de conception rassemblées ici priment sur toute recommandation antérieure.
> Elles complètent `AGENTS.md`, `docs/architecture/dashboard.md` et `docs/architecture/marketing-site.md`. Les contraintes techniques, de sécurité et les conventions existantes du projet restent intégralement applicables.

## 0. Sources de vérité et lecture obligatoire

Avant chaque intervention UI/UX, consulter :

- `AGENTS.md`
- `docs/architecture/dashboard.md` (et `docs/architecture/marketing-site.md` pour une page publique)
- `docs/design/01-VISUAL-IDENTITY.md`
- `docs/design/02-COMPONENT-LIBRARY.md`
- `docs/design/03-UX-PRINCIPLES.md`
- `docs/design/04-PAGE-PATTERNS.md`
- `docs/design/05-UI-AUDIT.md`
- `docs/design/06-QUALITY-CHECKLIST.md`
- `docs/design/07-AGENT-DESIGN-RULES.md` (ce fichier)

Lire les règles opérationnelles et les sections pertinentes des autres documents. Consulter les captures de `docs/design/captures/` **comme références historiques** : le code et les interfaces actuelles permettent de vérifier les évolutions intervenues depuis leur création. Respecter les instructions du projet et les décisions produit explicitement validées par le fondateur.

## 1. Méthode obligatoire avant toute modification

1. **Observer la page actuelle dans le navigateur** avec des données représentatives (pas seulement le code).
2. **Identifier sa famille** : Pilotage et analyse · Gestion · Création · Personnalisation · Opérationnel · Paramétrage.
3. **Répondre aux 10 questions** :
   1. Pourquoi le restaurateur ouvre-t-il cette page ?
   2. Que doit-il comprendre immédiatement ?
   3. Quelle décision doit-il prendre ?
   4. Quelle est son action principale ?
   5. Quelles manipulations sont inutiles ?
   6. Que peut-on préremplir ou automatiser de manière fiable ?
   7. Quelles erreurs doit-on prévenir ?
   8. Comment cette page se comporte-t-elle pendant un service ?
   9. Que voit un nouvel établissement ?
   10. Comment l'interface évolue-t-elle avec beaucoup de données ?
4. **Analyser en quatre catégories** : **CONSERVER** (ce qui réussit), **AMÉLIORER** (ergonomie/finition), **SUPPRIMER** (redondant/inutile sans retirer de fonctionnalité nécessaire), **AJOUTER** (valeur concrète, dans le périmètre).
5. **Choisir le niveau d'intervention minimal** et le justifier par des observations concrètes :

| Niveau | Nom          | Périmètre                                                                                                                                         |
| ------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0      | Conservation | L'interface répond correctement au besoin ; aucune modification visuelle nécessaire                                                               |
| 1      | Polissage    | Alignements, espacements, hiérarchie, libellés, contrastes, états, micro-interactions — structure préservée                                       |
| 2      | Optimisation | Simplification des parcours, regroupement, réduction des manipulations, amélioration des actions — fondations visuelles/fonctionnelles préservées |
| 3      | Réinvention  | Réponse à un problème structurel réel ou un nouveau besoin métier — Design System et conventions Suppernote préservés                             |

Une demande d'amélioration n'est jamais une demande de refonte complète. En cas de doute, conserver.

## 2. Mode de collaboration

- **Analyse / brainstorming** : observer l'existant, présenter le diagnostic, dire ce qui fonctionne déjà, identifier les vrais problèmes, proposer une structure UX concrète (hiérarchie de l'information, interactions), préciser le niveau d'intervention recommandé. **Ne pas modifier le code.**
- **Implémentation d'une proposition validée** : respecter les décisions validées, implémenter le périmètre demandé, réutiliser les composants existants, vérifier le résultat dans le navigateur, corriger les défauts constatés, fournir les preuves. Ne pas redemander une validation déjà obtenue.

## 3. Préserver l'identité de Suppernote

Conserver : la palette minérale existante, le noir profond et les surfaces neutres, l'ivoire des actions principales en mode sombre, les accents champagne discrets, les typographies existantes, les bordures fines, les proportions et rayons existants, la navigation latérale, le sélecteur `Copilot / Salle / Companion`, la navigation mobile, les composants et tokens du Design System, les interactions et animations cohérentes avec l'existant.

- **Le mode sombre est la référence artistique. Le mode clair doit bénéficier du même niveau de finition** (contrastes compris).
- Ne jamais transformer une amélioration locale en refonte globale.
- Ne pas modifier les styles globaux, les tokens, la navigation, les polices ou les composants partagés pour satisfaire une seule page sans analyser les conséquences transversales. Une décision transverse validée est requise ; une migration de composants n'est jamais automatique.

## 4. Références internes officielles

Utiliser les meilleures interfaces existantes comme références, pour leurs qualités précises uniquement :

| Référence             | Ce qu'on y prend                                                                                           |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Nouvelle campagne** | Parcours guidés, étapes, choix visuels, aperçus, actions de progression                                    |
| **Pilotage**          | Visualisation des données, hiérarchie des indicateurs, densité, graphiques                                 |
| **Expériences**       | Interactions métier, planification, manipulation directe, simulation du résultat                           |
| **Widget**            | Configuration progressive, aperçu client                                                                   |
| **Connect**           | Édition de contenu et personnalisation en temps réel — **sous réserve de vérification fonctionnelle**      |
| **Salle**             | Interactions opérationnelles et tactiles — **sous réserve de validation pendant un service représentatif** |

Ne pas reproduire automatiquement leurs défauts ou leurs structures. Une page de gestion de clients n'a pas à ressembler à un éditeur de campagne.

## 5. Typographie

- **Deux niveaux de titres principaux sont assumés** :
  - **Pages principales** : `text-2xl md:text-3xl font-semibold tracking-tight` (24 → 30 px).
  - **Parcours de création, éditeurs et pages de travail** : `text-xl md:text-2xl font-semibold tracking-tight` (20 → 24 px).
- **Un seul `h1` sémantique par page.** Conserver les exceptions existantes lorsqu'elles sont justifiées par une contrainte métier ou opérationnelle.
- **Pas de sous-titre explicatif générique.** Les informations nécessaires à la compréhension d'une action restent visibles au bon endroit ; une précision d'appoint va en infobulle (`Tooltip` + `Info` en `h-3.5 w-3.5`).
- **Interdit** : `uppercase`, `tracking-wide`, `tracking-wider`, `tracking-widest`, `text-[10px]`, `text-[11px]`. `text-xs` (12 px) est le minimum. Les exceptions ESLint datées listées dans `ignores` (`apps/dashboard/eslint.config.mjs`) ne doivent pas être étendues et sont retirées à la refonte de chaque écran.
- Chiffres KPI : `tabular-nums`, taille la plus forte du bloc, unité en texte secondaire. Aucun chiffre sans libellé ni définition quand sa portée est ambiguë.
- `font-brand` (Fraunces) réservé à la marque et aux usages éditoriaux ; pas pour les titres de cartes du dashboard.

## 6. Actions

- **Une action dominante par tâche.** Les actions secondaires utilisent les variantes existantes `outline`, `ghost` ou un menu contextuel.
- **Plusieurs actions importantes peuvent coexister** lorsqu'elles appartiennent à des tâches réellement indépendantes (ex. Connect : `Tester une réservation` / `Modifier mon site` ; Expériences : `Créer une expérience` / `Ajouter une date`).
- **Un bouton annonce la conséquence réelle de l'action** : `Voir les destinataires`, `Enregistrer la date et continuer`, `Programmer la campagne`, `Publier les modifications`, `Ajouter une réservation`, `Consulter les disponibilités`. Éviter les intitulés ambigus quand le contexte ne suffit pas ; interdits : `Valider`, `Suivant`, `OK` sans contexte.
- **Prévenir les doubles actions** : une même tâche n'est pas proposée deux fois ; une action en cours se désactive ; les opérations sensibles sont idempotentes ou protégées.
- **Désactiver ou expliquer** : si une condition manque (date, destinataire, champ requis), le bouton est désactivé avec la raison visible, ou l'action mène à la correction.
- **Prévenir les erreurs avant validation** : ne pas laisser accessible une action dont la condition de succès n'est pas remplie (ex. campagne sur service complet, événement activable sans date).
- **Confirmer selon la gravité** : toute suppression, déconnexion ou action irréversible/coûteuse passe par `ConfirmDialog` ; case d'acquittement si nécessaire.
- **Conserver le contexte** après une action (filtre, date, onglet, sélection, focus).
- **Distinguer et dire clairement** : chiffre d'affaires confirmé vs estimé · brouillon vs publication · simulation vs action réelle · disponible vs prochainement disponible · configuration terminée vs fonctionnalité réellement active.
- **Aperçu avant validation** quand l'action a un effet visible (message, page, widget, coupon, ticket) : aperçu fidèle, avec mention « indicatif » s'il ne déclenche rien.

## 7. Navigation

- Privilégier **deux niveaux de navigation locale maximum** : navigation de section (`SectionTabs` / `navSections`) puis navigation interne à la page (`ui/tabs` soulignés).
- Les filtres de données, périodes et catégories sont des **contrôles locaux** (segmented, select), jamais de la navigation.
- Ne pas créer un nouvel onglet par fonctionnalité ; ne pas modifier le chrome global pour une page.
- Le sélecteur `Copilot / Salle / Companion` et la barre mobile sont structurels : on ne crée pas de « page Companion » ni de nouvelle entrée de navigation par outil.

## 8. Composants, surfaces et tokens

- **Tokens uniquement** : `bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `border-border`, etc. Jamais de hex, de `rgb()/hsl()` en dur, de classe arbitraire ni de couleur Tailwind par défaut (`bg-red-500`) dans le dashboard.
- Le **champagne** (`--brand`/`--metal`) reste un accent fonctionnel (focus, nav active, métadonnée) ; jamais une grande surface.
- `--warning` / `--success` ne sont pas des couleurs vives ; ne pas les remplacer par du vert/rouge saturé. Texte d'erreur = `destructive-text`, surfaces destructives = `destructive`.
- **Aucun dégradé, glow ou ombre colorée décorative** dans le dashboard. Exceptions existantes uniquement : verre de la barre mobile, tokens `floor-table-glow` / `floor-plan-parquet`.
- Les **aperçus clients** (e-mail, ticket, coupon) restent clairs sur fond sombre ; ne pas les unifier.
- **Séparation des univers** : jamais la palette bleu nuit marketing dans le dashboard, jamais la palette minérale dans `connect` ; les couleurs d'un restaurant viennent de ses réglages.
- **Réutiliser avant de créer** : vérifier `02-COMPONENT-LIBRARY.md`. Pas de doublon de composant, de badge de statut ou de carte KPI si l'équivalent existe.
- **Surfaces** : `Card` est privilégié pour les nouvelles surfaces ; ne pas migrer automatiquement `.suppernote-card`. Conserver les rayons de **16 px et 12 px** selon les composants existants.
- **Statuts** : toujours `StatusBadge`, niveau choisi par sens (`action`, `progress`, `done`, `neutral`, `error`). Pour une action requise, privilégier un **contour discret** ; réserver les surfaces d'alerte renforcées aux situations qui nécessitent réellement une attention particulière. `Badge` = libellé non statutaire (`Pro`, compteur).
- **Erreurs et verrous** : erreur de chargement → `DataFetchError` + `Réessayer` ; erreur d'action → toast (`sonner`) ou message inline ; fonctionnalité non configurée ou indisponible → `FeatureLockCard` (ton calme, pas de rouge, chemin utile). Un verrou n'est pas une erreur.
- **Ne pas modifier un composant partagé** (`StatusBadge`, `Button`, `Dialog`, `Tabs`…) pour un seul écran sans décision transverse ; ne pas toucher `globals.css`, `tailwind.config.js`, les polices ou les tokens sans décision explicite.

## 9. États — obligation de les traiter

Pour chaque écran, traiter explicitement même par un choix assumé : **chargement, vide, erreur, données, succès, modification, désactivé, permission, mode sombre, mode clair, desktop, tablette, mobile, clavier**.

- **États vides : distinguer et adapter message + action**
  1. **Première utilisation** : guider, pas de surcharge, prochaine étape évidente.
  2. **Absence normale de données** : une ligne factuelle ; CTA seulement s'il guide vraiment.
  3. **Aucun résultat après filtrage** : dire que le filtre est en cause + permettre de le lever/réinitialiser.
  4. **Fonctionnalité non configurée** : orienter vers la configuration, pas un vide générique.
  5. **Fonctionnalité indisponible** : `FeatureLockCard` ou explication + chemin utile.
  6. **Erreur de chargement** : `DataFetchError` + `Réessayer`, ne jamais afficher « vide ».
- **Un chargement ne tourne jamais indéfiniment** : timeout → état d'erreur/indisponible récupérable.
- **Aucune information critique ne repose sur la couleur seule** (libellé, icône, forme).
- **Permissions** : l'UI n'affiche pas ce que le rôle ne peut pas faire (`canOpenDashboardPath`, `useCapabilities`) et l'API refuse aussi ; l'écran de verrou est adapté.
- **Cible tactile** ≥ 44 px pour les actions clés sur mobile ; la barre mobile réserve la hauteur du contenu (`padding-bottom`).

## 10. Intelligence produit et vérité des données

- Privilégier quand c'est pertinent : valeurs par défaut intelligentes, informations contextualisées, actions directement accessibles, aperçus fidèles, modification sans perte de contexte, raccourcis utiles, révélation progressive des réglages avancés, calculs automatiques fiables, prévention des erreurs, recommandations fondées sur des données réelles.
- Chaque indicateur répond à une question concrète ; chaque graphique aide à comprendre une situation ; chaque action a une conséquence compréhensible.
- Chaque automatisation conserve le niveau de contrôle humain adapté à ses conséquences.
- **Ne jamais fabriquer** de données, de chiffres, de résultats, de recommandations ou de capacités inexistantes. Ne pas ajouter un KPI sans définition de périmètre.
- **Distinguer** : CA confirmé vs estimé · brouillon vs publié · simulation vs action réelle · disponible vs prochainement disponible · configuration terminée vs fonctionnalité active.

## 11. Créativité métier

Une interface peut avoir une personnalité spécifique lorsqu'elle améliore la compréhension : aperçu d'un message client, ticket d'expérience, carte cadeau interactive, chronologie d'un service, historique de la relation client, aperçu d'un support de réservation. **Ne jamais créer une illustration ou une interaction distinctive uniquement pour décorer.** Une interface simple et parfaitement exécutée est une excellente réponse quand le besoin est simple.

## 12. Vocabulaire et copy

- **`vous` partout**, jamais `tu` ; « on » → « nous » (test `onboarding-tone.test.ts`).
- Français professionnel, vocabulaire de salle (couverts, service, midi/soir, en salle, comptoir, fiche, planning, carte), phrases courtes, sans superlatif ni urgence artificielle.
- **Supprimer** : termes internes, références techniques, noms de fonctionnalités expérimentales, jargon incompréhensible pour un restaurateur, texte marketing dans les outils de gestion, libellés opérateur (`KPIs pilote P1`).
- **Préserver les identifiants techniques nécessaires au fonctionnement**, même lorsque leur présentation doit évoluer (ex. préfixe `SKR-` : ne pas casser le format sans migration ; présenter sans exposer l'ancienne marque).
- Montants, pourcentages, durées, dates relatives : `lib/format.ts`.
- Erreurs : ce qui s'est passé + quoi faire, sans blâme. Accords et singulier/pluriel vérifiés.
- Aucun nom de marque hérité (`Sokar`) visible côté utilisateur.

## 13. Iconographie, mouvement, accessibilité

- Icônes `lucide-react`, fonctionnelles uniquement. Une icône seule ⇒ `aria-label` + `Tooltip`. Pas d'icône décorative.
- Interactifs : `transition-all duration-200`, focus visible (`focus-visible:ring-2 focus-visible:ring-ring`), pas d'animation qui ralentit l'action ni de mouvement gratuit. `prefers-reduced-motion` respecté.
- `aria-current`, `aria-pressed`, `aria-expanded`, `role="status"` / `"alert"`, `Label` associé ou `aria-label` sur les champs.
- Clavier : ordre logique, focus replacé après une étape, Échap ferme les dialogues.
- Contrastes : texte principal ≥ 7:1, secondaire ≥ 4,5:1 ; vérifier le mode clair (`faint-foreground` ~2:1 et accents champagne à corriger).

## 14. Pratiques à éviter

- Refonte spontanée d'une page réussie ; modification arbitraire de l'identité ou hors périmètre.
- Photographies décoratives dans le dashboard ; dégradés, effets lumineux gratuits ; cartes dans des cartes ; icônes décoratives et badges en excès.
- Couleurs arbitraires hors Design System ; informations répétées ; titres disproportionnés ; espaces vides injustifiés.
- Graphiques décoratifs ou sans décision ; faux indicateurs ; fausses recommandations ; fonctionnalités factices.
- Textes marketing dans les outils de gestion ; paroles ou promesses non tenues par le code.
- Multiplications d'actions concurrentes pour la même tâche ; parcours à trop de clics ; formulaires inutilement longs ; modales pour tout.
- Animations qui ralentissent l'usage ; chargements sans issue ; composants dupliqués.
- Toute nouvelle structure sans nécessité démontrée.

## 15. Exigence de finition et vérifications

Une interface n'est pas terminée parce que le code compile. Vérifier les éléments pertinents :

- Rendu **desktop ~1440 px**, **tablette ~820 px**, **mobile ~390 px**.
- **Mode sombre** et **mode clair** (même niveau de finition).
- Navigation clavier, focus, contrastes, zones tactiles.
- Textes longs, noms d'établissements longs, montants importants, données nombreuses.
- Chargement, erreur + nouvelle tentative, absence de données, première utilisation, succès, permissions, conservation du contexte, prévention des doubles actions.

Tester le véritable parcours utilisateur. Comparer des captures **avant / après** dans des conditions équivalentes. Vérifier que les améliorations n'ont pas dégradé les autres fonctionnalités, les composants partagés ou les écrans existants. N'affirmer jamais avoir vérifié un état non testé.

Vérifications techniques adaptées au périmètre (détail : `06-QUALITY-CHECKLIST.md`) :

```zsh
pnpm --filter @suppernote/dashboard typecheck
pnpm --filter @suppernote/dashboard exec eslint src/<chemin>
pnpm lint:css
pnpm --filter @suppernote/dashboard exec vitest run <chemin.test.tsx>
pnpm --filter @suppernote/api exec vitest run src/modules/restaurants/__tests__/onboarding-tone.test.ts
pnpm --filter @suppernote/dashboard test:e2e   # si l'écran est couvert
pnpm test:visual                               # si pertinent
```

## 16. Rapport final

Présenter de manière concise :

1. Le problème utilisateur traité.
2. Les éléments préservés.
3. Les améliorations réalisées.
4. Les interactions métier apportées.
5. Les captures avant et après.
6. Les vérifications effectuées.
7. Les limites et éléments restant à vérifier.

## Principe directeur

Suppernote doit paraître conçu par une seule équipe produit, avec une vision cohérente, une maîtrise des détails et une connaissance approfondie des besoins des restaurateurs.

**Préserver ce qui fonctionne. Améliorer ce qui crée de la friction. Réinventer uniquement ce qui le mérite.**
