# 04 — Patterns de pages

> Familles et structures déduites de l'existant (dashboard `apps/dashboard/src/app/dashboard` + pages publiques `apps/connect` et `apps/dashboard` marketing).
> Les classes A–E renvoient à l'audit (`05-UI-AUDIT.md`). **[existant]** / **[recommandation]**.
> **Références internes officielles (prompt maître)** : Nouvelle campagne (parcours guidés, étapes, choix visuels, aperçus, actions de progression), Pilotage (visualisation des données, hiérarchie des indicateurs, densité, graphiques), Expériences (interactions métier, planification, manipulation directe, simulation du résultat), Widget (configuration progressive, aperçu client), Connect (édition de contenu et personnalisation en temps réel, **sous réserve de vérification fonctionnelle**), Salle (interactions opérationnelles et tactiles, **sous réserve de validation pendant un service représentatif**). S'inspirer de leurs qualités précises sans reproduire leurs défauts : une page de gestion de clients n'a pas à ressembler à un éditeur de campagne.

## 1. Les trois univers, et la frontière public / privé

| Univers                                            | Ce que vit l'utilisateur                        | Ce qui doit rester commun                              | Ce qui peut différer                                                                                                                |
| -------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Copilot**                                        | Pilotage, gestion, analyse, campagnes, réglages | palette minérale, typographie, tokens, composants, ton | densité plus élevée, tableaux, graphiques, KPI                                                                                      |
| **Salle**                                          | Service en direct, plan, édition du plan        | mêmes tokens, mêmes polices, chrome identique          | plein écran, canvas, états de table colorés, barre d'outils dense, pas d'onglets de section                                         |
| **Companion**                                      | Questions sur les chiffres, brouillons          | chrome et cartes                                       | panneau superposé (dialog), fond flouté, conversation, suggestions                                                                  |
| **Pages publiques Suppernote**                     | Accueil, tarifs, démo                           | promesse de marque, qualité éditoriale                 | autre palette (bleu nuit / `day-home`), polices Outfit + Fraunces + Plus Jakarta, narration                                         |
| **Site public d'un restaurant (Connect) + widget** | Page du restaurant, réservation                 | fiabilité, accessibilité, parcours de réservation      | **identité propre de l'établissement** : couleurs, polices, photo, mise en page. Le dashboard n'impose rien d'autre que la qualité. |

Règle : **reconnaître Suppernote dans l'outil de travail ; laisser le restaurant être lui-même sur son site public.** Ne pas mélanger les langages (pas de bleu nuit marketing dans le dashboard, pas de chrome dashboard sur le site du restaurant).

## 2. Les six familles de pages

### A. Pilotage et analyse

**Objectif** : comprendre une situation en quelques secondes et décider.
**Pages existantes** : Pilotage (`/dashboard`), Briefing (`/dashboard/briefing`), Performances du site (`Connect > Performances`), Qualité des recommandations (`/dashboard/copilot/quality`), Widget (stats en tête de `/dashboard/widget`), Réputation (bloc score).

**Référence officielle — Pilotage** [existant, classe B ; visualisation des données, hiérarchie des indicateurs, densité, graphiques] :

1. En-tête : titre + badge contexte (`Démo`) + 2 actions de raccourci.
2. **Carte du service du jour** : date, lien vers le détail, chiffre héros, répartition midi/soir.
3. Carte d'arrivées (histogramme par créneau, bascule midi/soir).
4. Bloc **Activité** : segmented de période + bande de 4 KPI séparés par des filets, chacun avec une infobulle de définition.
5. Deux graphiques : tendance (ligne/aires) + répartition par canal (barre empilée + tableau).
6. Aucune action secondaire encombrante ; les raccourcis utiles sont dans l'en-tête.

**Principes** :

- Un seul chiffre héros par carte ; les chiffres sont `tabular-nums`, les unités en texte secondaire (`couverts`, `/ résa`).
- Chaque KPI a un périmètre explicite (infobulle) — jamais de KPI orphelin.
- Un graphique = une question ; légende lisible, annotation utile (« Pic sam. 19 · 57 couverts »).
- Filtre de période proche du bloc qu'il affecte, pas dans un en-tête global.
- **[recommandation]** standardiser une bande KPI unique pour tous les écrans analytiques (voir doublons dans `02-COMPONENT-LIBRARY.md`).

### B. Gestion (trouver, consulter, agir vite)

**Objectif** : retrouver, comprendre l'état et agir sans perdre le contexte.
**Pages existantes** : Réservations, Appels, Clients (+ CRM), Cartes cadeaux, Expériences, Événements, Campagnes (liste), Segments, Relances VIP, Fidélité, Distribution, Agents IA, Caisse, Réputation.

**Structure de référence — Clients** [existant, classe B] :

1. En-tête : titre + action(s) (ici `Doublons`) ; onglets de section (`Clients · Fidélité · Réactivation`).
2. Colonne gauche : **segments** avec compteurs (filtre principal).
3. Zone principale : titre de liste + total (`67 clients`), recherche, `Filtres`, tableau (Client, Visites 365 j, Statut, Dernière visite, VIP, chevron).
4. Sur mobile : `MobileDataCard` (titre, méta, action primaire visible, actions au balayage), pas un tableau compressé.

**Structure de référence — Appels / Réputation** : carte d'attention en tête (`Messages à traiter 0` ; `Note moyenne 3,7/5` + histogramme), puis liste paginée, puis filtres simples.
**Règles** :

- La recherche est toujours visible sur une liste volumineuse ; les filtres sont des contrôles simples (segments, statut, date).
- L'information de contexte est dans la ligne (nom + téléphone, date, statut), pas cachée dans un détail.
- Les lignes mènent à une fiche ou déplient un détail ; les actions sont contextuelles (`Prendre en charge`, `Utiliser cette carte`, `Modifier`).
- Les compteurs doivent être expliqués quand plusieurs catégories se recouvrent (`VIP` et `Habitués` peuvent se cumuler — l'UI doit le dire ou l'éviter).
- Pagination ou compteur `1–8 sur 40` visible ([existant] Réputation). **[recommandation]** ajouter filtres + pagination à Appels (constat d'audit : 942 appels, aucun filtre visible).

### C. Création et configuration guidée

**Objectif** : accompagner jusqu'à un résultat complet sans erreur.
**Pages existantes** : Création de campagne (`/marketing/campaigns/new`), Créer une expérience (panneau dans `/experiences`), Créer un événement (`/events`), Segments, Onboarding.

**Référence officielle — Nouvelle campagne** [existant, classe A ; parcours guidés, étapes, choix visuels, aperçus, actions de progression] :

1. En-tête simple : retour (cercle `outline`, `aria-label`), titre `Nouvelle campagne`.
2. **Stepper 4 étapes** cliquables, pleine largeur, étape active = pastille pleine + bordure base 2 px, `aria-current="step"`.
3. Colonne gauche (≈ 1,4 fr) : question en titre, contenu de l'étape, bouton retour (`ghost`) + CTA suivant (`lg rounded-full`, libellé explicite : « Voir les destinataires », « Rédiger le message », « Vérifier la campagne »).
4. Colonne droite (≈ 1 fr) : `Aperçu` vivant + mention « Aperçu indicatif. Aucun message ne sera envoyé. ». Sur mobile, l'aperçu passe dessous avec lien « Voir l’aperçu ».
5. Étape finale : récapitulatif en lignes avec `Modifier`, conditions restantes, action finale (`Enregistrer le brouillon`) + message de conséquence.
6. Le focus est replacé sur le titre à chaque changement d'étape (`top.current?.focus()`).

**Règles** :

- Chaque étape pose **une** question ; le CTA dit ce que l'étape suivante produit (pas « Suivant »).
- **Prévenir** plutôt que corriger : le CTA est désactivé tant que la condition n'est pas remplie (`dateProblem`, `messageError`), avec la raison à côté.
- Le récapitulatif final est modifiable ligne par ligne.
- Les variables et aides sont insérées par puces (`+ Prénom`, `+ Lien de réservation`), pas à taper.
- **Ne pas autoriser** une étape quand l'état rend le résultat impossible (ex. service complet : cf. audit, la campagne reste « Rédiger le message » actif alors que `Ce service est déjà complet.` s'affiche).
- Ne pas inventer un stepper pour un flux de 2 champs : un formulaire simple suffit.

### D. Personnalisation

**Objectif** : permettre au restaurateur de maîtriser son image et ses contenus, avec un rendu fidèle.
**Pages existantes** : Widget (`/dashboard/widget`), Connect (`/dashboard/connect` : Mon site, Personnaliser, Diffuser, Performances), éditeur de site.

**Référence officielle — Widget** (`/dashboard/widget`) [existant, classe A ; configuration progressive, aperçu client] :

1. En-tête : titre, sélecteur de période (`7 jours`), actions (`Voir la page`, `QR codes`, `Copier le lien`).
2. Bande de KPI (Visites, Conversion, Réservations, CA confirmé) avec sous-libellés.
3. Deux colonnes : à gauche **assistant en 4 étapes** (`Format → Couleurs → Installation → Vérification`) avec statut (`Non détecté`), champs, cartes de mode d'affichage (miniature + titre + description), pied `Étape 1 sur 4` + CTA ; à droite **Aperçu client** (`Agrandir`) rendu comme le widget réel.
4. Mention « Explorez les créneaux sans créer de réservation. »

**Référence officielle — Connect / Mon site** [existant, classe B ; édition de contenu et personnalisation en temps réel, **sous réserve de vérification fonctionnelle**] :

1. En-tête : titre + statut (`En ligne`) + URL + actions (`Copier le lien`, `Tester une réservation`, `Modifier mon site`).
2. Onglets de page : `Mon site · Personnaliser · Diffuser · Performances`.
3. Colonne gauche : **checklist de complétude** — jauge (`50 %`), `6 sur 11 éléments renseignés`, bascule `À compléter / Renseignés`, items avec icône, description, points (`+15 pts`), chevron.
4. Colonne droite : **aperçu client** (bascule Mobile/Ordinateur, actualiser, `Voir la page`), iframe mis à l'échelle.
5. L'éditeur de site (`site-editor.tsx`) ajoute : barre `À jour` / bascule Ordinateur-Mobile / `Versions` / `Publier`, panneau latéral des sections (19–21 rem), aperçu cliquable, dialogue d'historique, annulation (`useUndoHistory`).

**Règles** :

- **Aperçu réel** à côté de l'édition, mis à jour en direct (iframe pour Connect, composant pour le widget). Prévoir un état de chargement et un état d'échec explicites.
- Distinguer **brouillon** et **publié** (`Publier` explicite, `À jour`, `Versions`).
- La checklist de complétude est un bon moteur d'engagement : elle doit rester facultative et ne jamais bloquer la publication si le restaurateur assume un site incomplet.
- L'aperçu ne doit **jamais** être un faux rendu approximatif : il doit être la page réelle, à l'échelle.
- Le site public d'un restaurant garde son identité propre ; le dashboard ne propose pas de « thèmes Suppernote » pour les restaurants.

### E. Opérationnel (pendant le service)

**Objectif** : rapidité, lisibilité à distance, fiabilité.
**Pages existantes** : Salle live (`/dashboard/floor-plan?view=service-live`), édition du plan (`?view=edit-plan`), Briefing (préparation).

**Référence officielle — Salle** live [existant, classe B à confirmer ; interactions opérationnelles et tactiles, **sous réserve de validation pendant un service représentatif**] :

- Chrome : mode `Salle` actif dans le sélecteur, menu de plans (`Salle` + liste des plans), **pas de SectionTabs**.
- Barre d'outils : `Service en direct / Édition du plan`, date `Aujourd'hui` + chevrons `‹ ›`, texte d'état du service, `Simuler`, filtre `Sans résa`, tailles de table (2–6), légende, info.
- Canvas plein cadre : zones, tables (rectangles arrondis / rondes), nom + capacité, couleur d'état (`--floor-status-*`), halo pour les tables assises, parquet léger; zoom / recentrer en bas à gauche.
- Portail d'action pour une table (sheet) au-dessus de la nav tactile sur mobile (`floor-plan-mobile-service-sheet`).
- Undo/historique d'édition (`useUndoHistory`), file d'écriture (`plan-write-queue`).

**Règles** :

- Le canvas occupe l'espace ; le chrome reste minimal.
- Les états ne reposent **pas seulement** sur la couleur : libellé de table, capacité, icône/anneau de statut, halo.
- Cibles tactiles généreuses ; pas d'action destructive sans confirmation ; sur mobile, le panneau d'action reste au-dessus de la barre de navigation.
- Le service ne doit jamais attendre un chargement long sans message ; si une donnée manque, dire `État de la salle indisponible` plutôt que laisser `Chargement…` indéfiniment (défaut observé en local, cf. audit).
- L'édition du plan est un mode à part (`Édition du plan`), pas un mélange avec le live.

### F. Paramétrage

**Objectif** : configurer sans risque et comprendre les conséquences.
**Pages existantes** : Paramètres (`/dashboard/settings`), Mon abonnement (`/dashboard/billing`), Équipe, Sites, Horaires, Agents IA (clés/règles), Cartes cadeaux (réglages), Onboarding.

**Structure de référence — Paramètres** [existant, classe C] :

- En-tête `Paramètres` ; onglets de page (`Restaurant · CRM · Affichage · Abonnement · Annulation · File d'attente · Cartes cadeaux · Assistant`).
- Cartes par thème (`Informations`, `Fiche du restaurant`…), formulaire + `Enregistrer` par carte ; aperçu client quand le réglage a un effet visuel.

**Règles** :

- Regrouper par **intention** (identité, service, clients, facturation), pas par module technique ; 8 onglets est un signal d'alerte.
- Chaque champ a une conséquence compréhensible ; les valeurs par défaut sont pertinentes (heures, durées, coloris).
- Confirmation adaptée à la gravité : `ConfirmDialog` (destructif), case d'acquittement si l'action est coûteuse, jamais de modale pour un simple enregistrement.
- Afficher les valeurs formatées (téléphone avec espaces, montants) plutôt que les valeurs brutes quand c'est possible.
- Les réglages sans retour visuel immédiat doivent être expliqués (infobulle).

## 3. Blocs transverses (à réutiliser partout)

| Bloc                     | Anatomie                                                                                                                                                                                                                                                                  | Exemple de référence                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **En-tête de page**      | `h1` + badge éventuel + actions à droite ; échelle à deux niveaux (pages principales 24/30 px, pages de travail 20/24 px) ; pas de sous-titre explicatif générique                                                                                                        | Campagnes, Expériences, Connect                                |
| **Onglets de section**   | liens texte `SectionTabs` générés par le layout                                                                                                                                                                                                                           | Réservations/Briefing/Appels                                   |
| **Bande KPI**            | 3–4 cellules, séparateurs verticaux, chiffre `tabular-nums`, libellé + sous-libellé + infobulle                                                                                                                                                                           | Pilotage (Activité), Widget, Événements                        |
| **Carte de contenu**     | `Card` (privilégié pour les nouvelles surfaces ; pas de migration automatique) : `rounded-2xl border-border bg-card p-4/6`, titre court, contenu                                                                                                                          | partout                                                        |
| **Liste / tableau**      | en-têtes discrets, lignes `border-b`, hover `bg-muted/50`, action en fin de ligne ou chevron                                                                                                                                                                              | Clients, Appels, Réputation                                    |
| **Carte mobile**         | `MobileDataCard` : titre + méta + action primaire visible, actions par balayage                                                                                                                                                                                           | listes mobiles                                                 |
| **État vide**            | message et action adaptés : première utilisation, absence normale (une ligne), aucun résultat après filtrage (lever le filtre), fonctionnalité non configurée (orienter vers la configuration), indisponible (`FeatureLockCard`), erreur de chargement (`DataFetchError`) | « Aucune campagne préparée »                                   |
| **État verrouillé**      | `FeatureLockCard` calme, sans rouge                                                                                                                                                                                                                                       | Distribution, Caisse                                           |
| **Erreur de chargement** | `DataFetchError` (bordure destructif douce + `Réessayer`)                                                                                                                                                                                                                 | toutes listes                                                  |
| **Aperçu**               | carte claire inversée, badge `Aperçu`/`Exemple`, mention « indicatif »                                                                                                                                                                                                    | Campagne, Expériences, Fidélité, Relances VIP, Widget, Connect |
| **Wizard**               | stepper numéroté, étape active marquée, CTA libellé par la suite, retour discret                                                                                                                                                                                          | Campagne, Widget, Onboarding                                   |
| **Sélecteur de période** | segmented local (`Aujourd'hui / 7 jours / 30 jours`)                                                                                                                                                                                                                      | Pilotage, Widget                                               |

**Actions (transverse)** : une action dominante par tâche ; plusieurs actions importantes peuvent coexister si elles appartiennent à des tâches réellement indépendantes ; les actions secondaires sont `outline`, `ghost` ou dans un menu ; le libellé annonce la conséquence réelle.

## 4. Carte des pages → famille → classe d'audit

| Route                                         | Page                           | Famille    | Classe                |
| --------------------------------------------- | ------------------------------ | ---------- | --------------------- |
| `/dashboard`                                  | Pilotage                       | A          | B                     |
| `/dashboard/briefing`                         | Briefing du service            | A / E      | B                     |
| `/dashboard/marketing`                        | Campagnes (Marketing)          | B          | B                     |
| `/dashboard/marketing/campaigns/new`          | Nouvelle campagne              | C          | **A**                 |
| `/dashboard/marketing/segments`               | Segments                       | C          | C                     |
| `/dashboard/experiences`                      | Expériences                    | C / B      | **A**                 |
| `/dashboard/events`                           | Événements                     | C / B      | B                     |
| `/dashboard/gift-cards`                       | Cartes cadeaux                 | B          | B                     |
| `/dashboard/gift-card-packs`                  | Packs cadeaux                  | B          | C                     |
| `/dashboard/widget`                           | Réservations en ligne (Widget) | D          | **A**                 |
| `/dashboard/connect`                          | Connect — Page publique        | D          | B                     |
| `/dashboard/connect` (éditeur)                | Éditeur de site                | D          | E (non évalué)        |
| `/dashboard/connect/pilot`                    | Pilote Connect                 | A          | E (partiel)           |
| `/dashboard/reservations`                     | Réservations                   | B / E      | B                     |
| `/dashboard/calls`                            | Appels                         | B          | C                     |
| `/dashboard/customers`                        | Clients                        | B          | B                     |
| `/dashboard/loyalty`                          | Fidélité                       | C / D      | **A**                 |
| `/dashboard/reactivation`                     | Relances VIP                   | B / C      | B                     |
| `/dashboard/reputation`                       | Avis clients                   | A / B      | B                     |
| `/dashboard/floor-plan`                       | Salle (live + édition)         | E          | B                     |
| `/dashboard/settings`                         | Paramètres                     | F          | C                     |
| `/dashboard/billing`                          | Mon abonnement                 | F          | B                     |
| `/dashboard/distribution`                     | Distribution                   | B          | E (verrouillé)        |
| `/dashboard/agentic`                          | Agents IA                      | F          | B                     |
| `/dashboard/caisse`                           | Caisse                         | E          | E (verrouillé)        |
| `/dashboard/copilot/quality`                  | Qualité des recommandations    | A          | C (évaluation légère) |
| `/dashboard/offers`                           | alias Expériences              | —          | —                     |
| `/r/<slug>` ou `/restaurant/<slug>` (Connect) | Page publique restaurant       | — (public) | **A**                 |
| `/widget/<slug>`                              | Widget public de réservation   | — (public) | **A**                 |

## 5. Ce qu'il ne faut PAS généraliser

- **Ne pas recopier les défauts d'une référence** : ne réutiliser que ses qualités précises, sur la tâche concernée. Une page de gestion de clients n'a pas à ressembler à un éditeur de campagne.
- Le **canvas plein écran** de la Salle : réservé au plan de salle.
- Le **verre liquide** de la barre mobile : ne pas étendre aux cartes ni aux boutons.
- Le **ticket clair** : réservé aux aperçus (expérience, fidélité, e-mail) ; une page de gestion ne passe pas en clair.
- Les **points de complétude** (`+15 pts`) : utiles sur Connect pour engager la complétion ; ne pas gamifier les autres écrans.
- Les **alertes de pilote** : spécifiques aux fonctionnalités sous flag ; pas un décor permanent.
- La **palette bleu nuit** du marketing et les **couleurs du restaurant** : jamais dans le dashboard.
- Les **steppers** : uniquement pour un parcours multi-étapes à validation ; pas pour un formulaire de 3 champs.
- La **navigation locale en trois couches** : la règle est deux niveaux maximum (1 `SectionTabs` + 1 onglet de page `ui/tabs`) ; filtres, périodes et catégories sont des contrôles locaux.
