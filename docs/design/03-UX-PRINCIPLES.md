# 03 — Principes d'expérience utilisateur

> Ce document formalise la philosophie produit **telle qu'elle s'exprime déjà** dans les écrans et les règles (`docs/architecture/dashboard.md`, `apps/dashboard/src/app/globals.css`, `features/navigation/sections.ts`), et les principes à appliquer par tout agent.
> Mention **[existant]** = observable dans le code ou le rendu ; **[recommandation]** = proposition à valider.
> Mise à jour : intègre les arbitrages des directives permanentes (`07-AGENT-DESIGN-RULES.md`), qui priment sur les recommandations antérieures.

## 1. L'utilisateur et son contexte

Le restaurateur est un professionnel non technique, souvent débout, parfois en plein service, sur desktop au bureau, sur iPad en salle, sur téléphone en mobilité. L'écran doit répondre à une question en quelques secondes et déclencher l'action utile sans détour.

Trois qualités reviennent comme exigence produit : **élégance discrète**, **simplicité apparente**, **intelligence métier**. L'interface ne doit jamais faire étalage de fonctionnalités ni de vocabulaire technique.

## 2. Les questions métier à se poser avant toute interface

À reprendre systématiquement (elles ont déjà des réponses visibles dans le produit) :

| Question du restaurateur                         | Réponse produit existante                                                                                                                                                                    |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pourquoi ouvre-t-il cette page ?                 | Titre + état immédiat : ex. Pilotage ouvre sur « Aujourd'hui · dimanche 20 décembre » et les couverts du soir ; Expériences sur le catalogue et le prochain service                          |
| Que cherche-t-il à comprendre immédiatement ?    | Chiffre héros ou statut en tête (68 couverts, 0 réservation, « Ce service est déjà complet »)                                                                                                |
| Quelle décision doit-il prendre ?                | Levier explicite : Valider/Modifier/Ignorer une relance VIP ; Encaisser une carte ; Ajouter une date à une expérience                                                                        |
| Quelle action souhaite-t-il effectuer ?          | Une action dominante par tâche (`Nouvelle campagne`, `Enregistrer le brouillon`, `Créer l'avantage`) ; plusieurs actions importantes possibles si tâches indépendantes                       |
| Quelles informations sont réellement utiles ?    | Pas de KPI sans usage : les bandes de KPI du Pilotage sont documentées par des infobulles (définition, périmètre, « ce chiffre ne mesure ni les encaissements ni le revenu supplémentaire ») |
| Que peut-on lui éviter de saisir ?               | Modèles de campagne, modèles d'avantage fidélité, dates/horaires préremplis, modes d'affichage du widget pré-sélectionnés                                                                    |
| Quelle tâche répétitive est simplifiée ?         | `Ajouter une date` d'expérience avec créneaux rapides, encaissement de carte par code, `Remplir un service`                                                                                  |
| Que doit-il pouvoir faire en quelques secondes ? | Voir le service du soir, trouver un client (recherche nom/téléphone/e-mail), envoyer une relance validée                                                                                     |
| Que se passe-t-il pendant un service chargé ?    | Vue Salle en plein écran, barre tactile, boutons larges, états de table par couleur + halo, pas de modale superflue                                                                          |
| Comment comprend-il que son action a réussi ?    | Toast `sonner` pour les actions, état « brouillon enregistré » avec lien, badges de statut (`À valider`, `En ligne`, `Brouillon`)                                                            |
| Comment corrige-t-il une erreur ?                | `DataFetchError` avec `Réessayer` pour le chargement ; message inline sous le champ pour la validation ; `ConfirmDialog` avant les actions coûteuses                                         |

## 3. Principes d'interaction

### 3.1 Une action dominante par tâche

- Un écran a un objectif ; une tâche a une action dominante (bouton ivoire plein). Les actions secondaires passent en `outline`, en `ghost` ou dans un `DropdownMenu` (`…`). **[existant, docs/architecture/dashboard.md + décision prompt maître]**
- **Plusieurs actions importantes peuvent coexister** lorsqu'elles appartiennent à des tâches réellement indépendantes : Connect (`Tester une réservation` / `Modifier mon site`), Expériences (`Créer une expérience` / `Ajouter une date`). Ce n'est pas une anomalie de hiérarchie.
- Vrais doublons à traiter : `Encaisser une carte` proposé à la fois dans l'en-tête et dans le bloc dédié (même tâche) ; `Ajouter une date` en double dans Événements.
- Un bouton annonce la conséquence réelle de l'action : `Voir les destinataires`, `Enregistrer la date et continuer`, `Programmer la campagne`, `Publier les modifications`, `Ajouter une réservation`, `Consulter les disponibilités`. Éviter les intitulés ambigus quand le contexte ne suffit pas.

### 3.2 L'état et l'action utile d'abord, le réglage ensuite

- Les informations d'état (badge, chiffre, dernière visite) et l'action suivante sont visibles ; la configuration se replie (`<details>` avec chevron, bouton `Modifier`, menu `…`). **[existant]**
- Exemples : Campagne étape 4 récapitule et renvoie `Modifier` sur chaque ligne ; Agents IA replie `Créer une clé` et `Modifier les limites et règles` dans des `<details>` ; Cartes cadeaux replie `Bilan des paiements et export`.

### 3.3 Montrer avant de valider

- **Aperçu vivant** : avant toute action engageante, l'utilisateur voit le résultat tel que le client le verra.
  - Campagne : aperçu e-mail/SMS fidèle (expéditeur, destinataire, objet, corps, CTA, désinscription) mis à jour au fil de la frappe (`MessagePreview`).
  - Expérience : carte ticket claire (date, horaire, `10 places × 55,00 €`, `Recette si complet 550,00 €`).
  - Fidélité : coupon avec encoches et valeurs dynamiques (`Aperçu de l'avantage`).
  - Widget : aperçu client mobile à côté de l'assistant (`WidgetPreview`).
  - Connect : aperçu iframe de la page publique dans l'éditeur, bascule Mobile/Ordinateur.
  - Relances VIP / Événements : carte message / récapitulatif avant envoi.
- L'aperçu est **explicitement indicatif** quand il ne s'agit pas d'un envoi réel : « Aperçu indicatif. Aucun message ne sera envoyé. », « Explorez les créneaux sans créer de réservation. », « Le prénom et les liens sont personnalisés à l'envoi. » **[existant]**

### 3.4 Transparence sur ce que le système va faire

Tout état bloquant ou différé est dit sans ambiguïté, **sur l'écran** :

- « Envois désactivés : aucun message ne part pour l'instant. »
- « Vous enregistrez un brouillon. Aucun envoi ne sera programmé. »
- « Réservations en ligne désactivées pendant le pilote. »
- « Phase pilote — Le paiement et la vente en ligne seront disponibles prochainement. »
- « Les lieux restent à vérifier. » (widget)
- « Une seule ligne par page du dashboard » (Companion, sources dédupliquées).
- Principe : ne jamais laisser croire qu'une action a été envoyée, payée ou publiée si ce n'est pas le cas.
- **Distinguer clairement** : chiffre d'affaires confirmé vs estimé ; brouillon vs publication ; simulation vs action réelle ; disponible vs prochainement disponible ; configuration terminée vs fonctionnalité réellement active.

### 3.5 L'humain valide ce que le Copilot propose

- Le Copilot suggère, l'équipe décide (formulation du pricing, comportement des Relances VIP : `1 client VIP à vérifier → À valider → Envoyer la campagne`, Companion qui prépare un brouillon de campagne sans l'envoyer).
- Aucune action irréversible sans confirmation explicite : `ConfirmDialog` est obligatoire pour suppression/déconnexion (`docs/architecture/dashboard.md`) ; certaines actions demandent une case d'acquittement (`acknowledgementLabel` dans `ConfirmDialog`).
- **Règle** : vérifier systématiquement qu'une action « Envoyer / Publier / Activer » n'est pas accessible dans un état où sa condition de succès n'est pas remplie (ex. événement sans date, campagne sur service complet).

### 3.6 Un verrou n'est pas une erreur

- Une fonction hors formule ou non ouverte = `FeatureLockCard` : ton calme, pas de rouge, pas de `Réessayer`, un chemin utile (`Voir les formules` ou un contact). **[existant]**
- Une erreur de chargement = `DataFetchError` avec `Réessayer`. Une erreur d'action = toast. Ne pas confondre les trois.

### 3.7 Les états font partie du composant

Tout nouvel écran doit définir, avant d'être « fini » : **chargement** (skeleton aligné sur la hauteur finale), **vide** (cas typé : première utilisation, absence normale de données, aucun résultat après filtrage, fonctionnalité non configurée, fonctionnalité indisponible, erreur de chargement), **erreur** (message + action), **données** (état normal), **volume** (liste longue, pagination ou scroll maîtrisé), **succès** (feedback), **désactivé** (bouton grisé avec raison visible ou tooltip), **permission** (routes masquées via `canOpenDashboardPath`), **mode clair** et **dark**. Un chargement ne doit jamais tourner indéfiniment sans issue récupérable.

- Les routes masquées ne sont pas seulement cachées : le layout redirige l'équipe de service vers ses pages autorisées (`features/team/roles.ts`, `_layout-client.tsx`).
- Le Companion est masqué aux rôles `STAFF` et `READ_ONLY` (il lit les chiffres du restaurant) — `_layout-client.tsx`.

### 3.8 Fluidité et silence

- `transition-all duration-200` sur les interactifs ; pas d'animation décorative ; `prefers-reduced-motion` respecté (CSS global).
- La barre tactile mobile glisse au doigt avec retour haptique (`triggerHaptic`) et persiste à travers les pages ; c'est le seul geste « signature » à ne pas banaliser ailleurs.
- Les dialogues s'ouvrent avec `tailwindcss-animate` ; pas de bibliothèque d'animation lourde sur les écrans de gestion.

### 3.9 Langage et ton

- **`vous` partout**, jamais `tu`. « on » → « nous » dans le texte utilisateur (test `onboarding-tone.test.ts`).
- Phrases courtes, vocabulaire de salle (couverts, service, midi/soir, en salle, comptoir), pas de jargon (pas « lead », « pipeline », « KPI » à l'écran : on dit « Réservations », « Couverts », « CA estimé »).
- **Termes internes, références techniques, noms de fonctionnalités expérimentales et jargon incompréhensible supprimés** de l'interface. Les identifiants techniques nécessaires au fonctionnement sont préservés, même lorsque leur présentation doit évoluer.
- **Pas de sous-titre explicatif générique** : les informations nécessaires à la compréhension d'une action restent visibles au bon endroit ; une précision d'appoint passe en infobulle `Info` (`docs/architecture/dashboard.md`).
- **Pas de majuscules décoratives, pas de micro-titres, pas de tracking large** ; `text-xs` minimum.
- Les montants et dates suivent `lib/format.ts` : `10 105 €`, `55,00 €`, `61 %`, `1 min 16 s`, `lun. 14`, `20 déc. 2026`, `Aujourd’hui, 09:05`.
- Les messages d'état vide sont **factuels, courts et adaptés au cas** (voir §3.7) : pour l'absence normale, une ligne (« Aucune campagne préparée ») ; un CTA ou une phrase d'aide seulement s'il guide réellement (ex. compte neuf).
- Les erreurs disent ce qui s'est passé et quoi faire, sans accuser : « Impossible de joindre le serveur API. Veuillez réessayer dans quelques instants. », « Choisissez une date à partir d'aujourd'hui. ».

## 4. Le modèle de navigation (à respecter)

### 4.1 Trois espaces dans un même chrome

- **Copilot** : pilotage, analyse, gestion, anticipation. C'est l'espace par défaut (`/dashboard`).
- **Salle** : exécution du service, plein écran, sans onglets de section (`/dashboard/floor-plan?view=service-live`). Le sélecteur `Salle` devient un menu de plans de salle.
- **Companion** : assistant conversationnel, **panneau superposé** (pas une page) ouvert depuis le sélecteur central ; il ne remplace pas la page et se referme à la navigation (`_layout-client.tsx`).
- Règle : on ne crée pas une nouvelle « page Companion » ni une nouvelle entrée de navigation pour chaque outil. Les outils vivent dans les sections (`navSections` dans `features/navigation/sections.ts` : Pilotage, Service, Caisse, Clients, Marketing, Offres, Canaux).

### 4.2 Deux niveaux de navigation locale maximum

- **Onglets de section** (liens texte `SectionTabs`, générés par le layout) : ex. `Réservations · Briefing · Appels`, `Widget · Connect · Distribution · Agents IA`, `Cartes cadeaux · Packs cadeaux` (via regroupement `giftCards`).
- **Onglets de page** (`ui/tabs` soulignés) : ex. `Mon site · Personnaliser · Diffuser · Performances` dans Connect, `Réservations · File d'attente` dans Réservations.
- Les segmenteds locaux (`Midi/Soir`, `7 jours/30 jours`, `E-mail/SMS/WhatsApp`) sont des **filtres ou des choix de valeur** (filtres de données, périodes, catégories), jamais de la navigation. Ne pas empiler un troisième niveau d'onglets de navigation ; ne pas créer un onglet par fonctionnalité.

### 4.3 Rail desktop, pilule tablette, barre mobile

- ≥ 1024 px paysage : rail d'icônes 64 px (extensible 16 rem), sélecteur d'espace centré, contenu avec marge gauche 6 rem.
- < 1024 px : header de flux + barre tactile en bas (4 onglets + `Plus`). En Salle, les items de la barre deviennent `Service en direct / Édition du plan`. L'équipe de service a sa propre barre (Briefing, Réservations, Salle).
- La barre mobile occupe une hauteur réservée (`padding-bottom` 5,75–7,5 rem sur le contenu) pour que la dernière ligne ne soit jamais masquée. À maintenir dans tout nouveau layout.

## 5. Ce qui relève de l'intelligence métier (et doit rester)

- **Lire la salle, pas des bases de données** : le plan de salle utilise des tokens dédiés et des états visuels (libre / réservée / attendue / en retard / occupée) + halo de table assise en sombre ; les filtres `Sans résa` et tailles de table sont pensés pour le service.
- **Proposer le prochain pas utile** : Événements affiche une carte `Prochaine étape` (« Ajoutez une première date avant de définir les tarifs ») ; Réservations renvoie vers le widget ; Connect transforme les champs manquants en checklist avec points (`+15 pts`) et jauge.
- **Expliquer le calcul** : les infobulles KPI du Pilotage précisent le périmètre (réservations prises sur la période vs couverts du service du jour ; « ce chiffre ne mesure ni les encaissements ni le revenu supplémentaire »). Un chiffre sans définition ne doit pas être ajouté.
- **Rendre la donnée actionnable** : Réputation passe des notes faibles à `Prendre en charge` ; Relances VIP transforme un segment en campagne prévisualisée à valider ; Campagne transforme un service à remplir en message prêt à relire.
- **Ne pas inventer** : aucun faux indicateur, aucune fausse recommandation « IA » sans source ; le Companion cite ses sources (`sources` dédupliquées) et le vide est assumé (« Pas encore de signal à analyser »).

## 6. Anti-patterns proscrits dans Suppernote

Traduction opérationnelle de la liste mission (§9) :

- Pas de **dégradé décoratif** ni de glow sur les cartes du dashboard ; seuls les verres de la nav mobile et les tokens du plan de salle sont admis.
- Pas de **cartes imbriquées** carte → carte → carte : un seul niveau de surface, les sous-blocs se séparent par `divide-y` ou un filet.
- Pas d'**icône dans un carré coloré** en décoration ; une icône fonctionnelle, ou un pictogramme dans `FeatureLockCard` / étapes d'onboarding seulement si elle porte du sens.
- Pas de **badge pour tout** : un badge = un statut (`StatusBadge`) ou un attribut rare (`Pro`, `Démo`).
- Pas de **bannière marketing** dans le dashboard ni de texte de vente dans les écrans opérationnels.
- Pas de **photo générique** dans les outils de gestion ; les seules images sont les contenus du restaurant (page publique, couverture).
- Pas de **titre disproportionné** ni d'**espace vide injustifié** : un écran sans contenu reste compact ou guide vers l'action suivante.
- Pas de **répétition** de la même information (attention aux doubles CTA et aux doubles onglets, cf. audit).
- Pas de **graphique sans décision** : chaque graphique a un titre, une unité, un périmètre et idéalement une annotation lisible.
- Pas de **modale pour tout** : préférer page, panneau ou `<details>`.
- Pas de **formulaire inutilement long** : valeurs par défaut, regroupement, divulgation progressive.
- Aucune **fonctionnalité factice** ni faux compteur pour remplir une page.
- Pas d'**animation gratuite** ni de transition qui retarde l'action.
- Pas de **refonte spontanée** d'une page réussie, pas de modification arbitraire de l'identité ou hors périmètre.
- Pas de **chargement sans issue**, pas de **composants dupliqués**.

## 7. Méthode obligatoire avant de coder un écran

1. **Observer** la page actuelle dans le navigateur avec des données représentatives (pas seulement le code).
2. **Identifier la famille** : Pilotage/analyse, Gestion, Création, Personnalisation, Opérationnel, Paramétrage.
3. **Répondre aux 10 questions** : pourquoi ouvre-t-il la page ? que doit-il comprendre immédiatement ? quelle décision ? quelle action principale ? quelles manipulations inutiles ? que peut-on préremplir ou automatiser de manière fiable ? quelles erreurs prévenir ? comment se comporte-t-elle pendant un service ? que voit un nouvel établissement ? comment évolue-t-elle avec beaucoup de données ?
4. **Classer** les constats en **CONSERVER / AMÉLIORER / SUPPRIMER / AJOUTER**.
5. **Choisir le niveau d'intervention minimal** (0 conservation, 1 polissage, 2 optimisation, 3 réinvention) et le justifier par des observations concrètes. Une demande d'amélioration n'est pas une demande de refonte.

Détail des niveaux, des questions et du mode de collaboration : `07-AGENT-DESIGN-RULES.md`.

## 8. Points restant ouverts (hors arbitrages)

- **Autonomie du Copilot par action** : la doctrine visible est « propose, l'humain valide » ; le niveau d'autonomie par type d'action (réponse envoyée, table attribuée) reste une question produit non tranchée.
- **Pages verrouillées** (Distribution, Caisse) : choisir entre enrichir l'état (aperçu vitrine de la fonctionnalité) ou conserver l'état direct actuel.
- Les arbitrages d'identité (deux niveaux de titres, mode clair à parité de finition, `StatusBadge action` en contour discret, surfaces et rayons conservés, états vides typés, retrait du jargon interne) sont tranchés : voir `01` §8 et `07-AGENT-DESIGN-RULES.md`.
