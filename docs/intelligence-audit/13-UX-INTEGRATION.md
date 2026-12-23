# 13 — Intégration UX sans complexification

> Cadre : `docs/design/03-UX-PRINCIPLES.md`, `docs/design/07-AGENT-DESIGN-RULES.md`, `docs/architecture/dashboard.md`, `_layout-client.tsx`, `features/navigation/sections.ts`. Principes retenus : une fonctionnalité vit dans son espace de travail, panneaux contextuels, divulgation progressive, pas de nouvelle page par outil, pas de bouton « IA » décoratif, pas d'obligation de passer par Companion, pas d'automatisation visible sans valeur immédiate.

## 1. Les six intégrations minimales

### A. Centre de décisions

| Question                         | Proposition                                                                                                                                                                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Écran le plus pertinent          | **Pilotage** (`/dashboard`), au-dessus de la carte Service du jour, sous forme de **panneau compact « À traiter »** ; dans le panneau **Companion**, un onglet/état vide enrichi par les mêmes lignes. Pas de nouvelle entrée de navigation. |
| Moment où l'information apparaît | À l'ouverture de Pilotage ; rechargée au focus et après action ; en Salle, seules les décisions de service restent dans le widget Copilot (pas de doublon).                                                                                  |
| Niveau de visibilité             | Par défaut : 3 lignes max, triées (service en cours > avis faible > campagne urgente > messages). Le reste derrière « Voir tout (N) » dévoilé. Badge discret dans l'en-tête seulement si ≥1 décision de priorité haute.                      |
| Action principale                | Une action par ligne, libellée par la conséquence (`Traiter le message`, `Confirmer`, `Déplacer`, `Valider la campagne`, `Ouvrir la réservation`). Action secondaire `Ignorer` dans un menu `…`.                                             |
| Absence de données               | Une ligne neutre : « Rien à traiter pour l'instant. » Pas de carte vide permanente, pas d'illustration.                                                                                                                                      |
| Ordinateur                       | Panneau dans la colonne principale de Pilotage, largeur confortable ; lignes denses sur une seule ligne (type + titre + échéance + action).                                                                                                  |
| Tablette                         | Même panneau, actions en boutons icône+libellé courts ; lignes sur deux niveaux si besoin.                                                                                                                                                   |
| Téléphone                        | Cartes empilées au-dessus du service du jour, une action dominante par carte, `Voir tout` ouvre une liste plein écran (pas un nouveau menu).                                                                                                 |

Permission : direction (`OWNER/MANAGER`) et rôles autorisés ; les décisions de salle (retards, attentes) restent accessibles via Salle/Copilot pour STAFF.

### B. Simulateur

| Question                | Proposition                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Écran le plus pertinent | **Fiche réservation / création de réservation** (panneau latéral ou dialogue existant) pour « et si ? » ; **Salle** pour l'impact d'un retard (déjà présent) ; **fiche groupe** pour les combinaisons (quand elles existeront). |
| Moment                  | Au moment de choisir une heure/table, ou dans la fiche d'une réservation (`Voir les possibilités`), et après saisie d'un retard.                                                                                                |
| Visibilité              | Bouton discret `Voir les possibilités` (texte, pas d'icône étincelle). Les résultats s'affichent dans le même panneau (divulgation progressive), pas dans une modale empilée.                                                   |
| Action principale       | `Créer la réservation` préremplie depuis le scénario retenu ; `Fermer` sinon.                                                                                                                                                   |
| Absence de données      | Message factuel : « Aucune table ne peut accueillir ce groupe à cette heure. Prochain créneau : … » ; si capacité/section absentes, l'expliquer en une phrase (« Plan de salle non configuré pour ce service »).                |
| Ordinateur              | Liste de 2–3 scénarios côte à côte ou empilés avec la raison et la table ; le scénario recommandé en premier.                                                                                                                   |
| Tablette                | Empilé, chaque scénario sur une carte, action `Créer la réservation` pleine largeur.                                                                                                                                            |
| Téléphone               | Un scénario par carte, texte court, action en bas ; pas de tableau.                                                                                                                                                             |

### C. Autopilot

| Question                | Proposition                                                                                                                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Écran le plus pertinent | **Un bloc « Automatisations » dans les écrans où elles vivent** : Marketing (automatisations, remplissage), Réputation (demandes d'avis), Paramètres/Notifications (rappels, récupération d'appel), Salle (aucune automatisation, seulement Copilot). **Pas d'écran « Autopilot » séparé** en V1. |
| Moment                  | Quand une automatisation existe pour ce domaine, avec son état réel (active, en pause, désactivée, dernière exécution).                                                                                                                                                                           |
| Visibilité              | Ligne résumée : nom, état, dernière action, prochaine échéance ; réglages repliés (`Modifier`, `Mettre en pause`). Ne pas afficher les automatisations non activées sans valeur (« bientôt disponible » interdit).                                                                                |
| Action principale       | `Mettre en pause` / `Réactiver` (si disponible), sinon `Configurer`.                                                                                                                                                                                                                              |
| Absence de données      | « Envois désactivés : aucun message ne part pour l'instant. » (déjà utilisé dans les écrans marketing) — une ligne, sans jargon.                                                                                                                                                                  |
| Ordinateur              | Bloc dans la page existante, 2–3 lignes max, détails via chevron.                                                                                                                                                                                                                                 |
| Tablette                | Idem, boutons tactiles ≥44 px.                                                                                                                                                                                                                                                                    |
| Téléphone               | Section repliée par défaut dans la page ; pause accessible en un geste.                                                                                                                                                                                                                           |

### D. Historique des actions de l'équipe numérique

| Question                | Proposition                                                                                                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Écran le plus pertinent | **Pilotage** : section `Activité récente` (remplace/enrichit `GET /dashboard/recent-activity` qui ne renvoie aujourd'hui que réservations/appels récents) ; dans **Companion**, réponse à « qu'est-ce qui s'est passé aujourd'hui ? ». |
| Moment                  | À la fin du service ou le matin (bilan de la veille) ; consultation à la demande.                                                                                                                                                      |
| Visibilité              | 5 dernières actions (réservation créée/modifiée/annulée, message traité, campagne envoyée, plan de retard appliqué, avis reçu), avec auteur quand connu ; le reste dans « Voir plus ».                                                 |
| Action principale       | Lien vers l'objet concerné (réservation, campagne, appel).                                                                                                                                                                             |
| Absence de données      | « Aucune action enregistrée aujourd'hui. »                                                                                                                                                                                             |
| Ordinateur              | Liste chronologique compacte, une ligne par action (heure, objet, action, auteur).                                                                                                                                                     |
| Tablette                | Même liste, deux lignes par entrée si nécessaire.                                                                                                                                                                                      |
| Téléphone               | Liste verticale groupée par heure.                                                                                                                                                                                                     |

### E. Personnalisation de l'accueil

| Question                | Proposition                                                                                                                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Écran le plus pertinent | **Pilotage** (déjà : `ServiceToday`, `ServiceCopilotWidget`, `EmptySlotsWidget`, `NoShowWidget`, `Companion`).                                                                                              |
| Moment                  | Premier écran du matin / avant le service ; pas de nouvelle page d'accueil.                                                                                                                                 |
| Visibilité              | Une ligne de contexte dans l'en-tête de Pilotage : date, service en cours, nombre de couverts, 1 priorité. Les cartes existantes restent la référence ; ne pas ajouter un carrousel ni une grande bannière. |
| Action principale       | `Ouvrir le service du soir` / `Voir les réservations` / `Traiter (N)`.                                                                                                                                      |
| Absence de données      | « Aucune réservation ce service » avec lien vers la journée.                                                                                                                                                |
| Ordinateur              | En-tête de page sur une ligne.                                                                                                                                                                              |
| Tablette                | Idem ; le texte secondaire se replie.                                                                                                                                                                       |
| Téléphone               | Une ligne sous le titre, sans encombrer la barre tactile.                                                                                                                                                   |

### F. Intelligence contextuelle Companion

| Question                | Proposition                                                                                                                                                                                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Écran le plus pertinent | Le **panneau Companion existant** (superposé, bouton d'en-tête), toujours disponible pour la direction.                                                                                                                                                                                                            |
| Moment                  | À l'ouverture du panneau : afficher un **contexte discret** (« Page : Réservations · client : … · date : … ») issu de l'écran courant, avec un bouton `×` pour l'ignorer ; les suggestions vides deviennent contextuelles (`Ce service`, `Cette réservation`, `Cette semaine`) au lieu de trois suggestions fixes. |
| Visibilité              | Pas de bulle ni de bouton dans chaque écran ; uniquement le bouton d'en-tête existant. Le contexte n'est envoyé qu'à l'ouverture du panneau.                                                                                                                                                                       |
| Action principale       | Question libre ; pour une action : une carte `Proposer` → récapitulatif → `Confirmer` (dialogue de confirmation standard) → résultat + `Voir`.                                                                                                                                                                     |
| Absence de données      | « Je ne connais pas cette réservation » ou « Disponible dans le tableau de bord », jamais une invention.                                                                                                                                                                                                           |
| Ordinateur              | Panneau latéral 380–420 px, conversation + contexte en haut.                                                                                                                                                                                                                                                       |
| Tablette                | Panneau superposé 70 % de largeur.                                                                                                                                                                                                                                                                                 |
| Téléphone               | Plein écran, bouton `Fermer` ; une action par message ; pas de tableau.                                                                                                                                                                                                                                            |

## 2. Règles de langage et de ton (à conserver)

- `vous`, français ; pas de termes techniques (`decision`, `autopilot`, `simulateur`, `IA`) dans l'interface : dire « À traiter », « Voir les possibilités », « Automatisations », « Demander ».
- Toujours distinguer : estimé vs confirmé, brouillon vs envoyé, simulation vs action, suggéré vs confirmé.
- Toute action irréversible : `ConfirmDialog` avec conséquence explicite (déjà la règle).
- Aucune automatisation « décorative » : ne montrer que celles qui produisent un effet dans le domaine affiché.
- Les états vide/erreur/chargement sont définis (skeleton aligné, `DataFetchError` avec `Réessayer`).

## 3. Anti-patterns à éviter

- Nouvelle page `/dashboard/decisions` ou `/dashboard/autopilot` avec entrée de navigation.
- Onglet supplémentaire dans une barre déjà à deux niveaux.
- Bouton « Demander à l'IA » sur chaque ligne.
- Bannière permanente « Nouveau : Companion peut… ».
- Mélanger décisions de service (STAFF, Salle) et décisions de direction (Pilotage) dans le même écran sans filtre de rôle.
- Afficher des scores ou probabilités non expliqués (no-show, conversions attendues) sans source ni action.

## 4. Accessibilité et formats

- Cibles tactiles ≥44 px en Salle/tablette ; contraste des badges `Priority` à vérifier ; libellés explicites plutôt que couleur seule.
- Montants/dates via `lib/format.ts` ; fuseau du restaurant affiché si hors Europe/Paris.
- Pas de modification visuelle dans cet audit ; les composants existants (`Card`, `Sheet`, `Dialog`, `Tabs`, `StatusBadge`, `DataFetchError`) suffisent.
