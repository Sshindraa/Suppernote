# 05 — Audit UI des pages Suppernote

> Audit réalisé le **dimanche 20 décembre 2026** sur l'application locale (`apps/dashboard` sur `localhost:3000`, API locale sur `localhost:4000`, Connect sur `localhost:4002`), compte démo « Carmelo », **sans aucune action externe**.
> Les captures citées sont dans `docs/design/captures/`. Les observations sont datées : elles décrivent l'état du code et des données de démonstration à cette date.
> **Mise à jour (directives permanentes)** : les arbitrages du prompt maître priment sur les recommandations initiales de cet audit (échelle de titres à deux niveaux assumés, actions importantes indépendantes autorisées, `StatusBadge` action en contour discret, mode clair à parité de finition, états vides typés, retrait du jargon interne). Les constats factuels sont conservés ; les jugements concernés sont ajustés ci-dessous.

## 1. Méthode et limites

- **Navigateur** : Chromium local, viewport **1440 × 900** par défaut ; mobile **390 × 844** et iPad **820 × 1180** sur les pages indiquées ; mode sombre par défaut, mode clair vérifié sur Pilotage uniquement.
- **Données** : jeu de démonstration local. Plusieurs écrans n'ont pas de données sur la date courante (0 réservation, 0 campagne, 0 carte cadeau) ; d'autres en ont (67 clients, 942 appels, 100 avis, 1 événement brouillon, 1 expérience active).
- **Limites explicites** :
  - Les parcours d'écriture (enregistrer un brouillon, publier, envoyer, encaisser, sauvegarder des paramètres) n'ont **pas** été exécutés : aucun état « succès » n'a été vérifié en direct ; seuls les états d'attente/désactivation et le code fournissent l'information.
  - Pas de test systématique au clavier ni au lecteur d'écran ; l'analyse d'accessibilité s'appuie sur les attributs observés dans le DOM et le code (`aria-current`, `aria-pressed`, `role=status/alert/dialog`, focus-visible).
  - Pas de test de volume réel (la plus grande liste affichée est celle des 100 avis et 942 appels, non paginée dans la capture).
  - Pas de bascule de rôles (Owner/Manager/Staff/Read-only) ni de formules ; les états de permission n'ont pas été vérifiés en exécution.
  - En local, l'**aperçu iframe de Connect** et l'**éditeur de site** sont restés indisponibles (`Chargement de l'aperçu…`, puis `Aperçu indisponible`), et la **Salle** est restée sur `Chargement de la salle…`. Ces points sont signalés comme **constatés localement, à re-vérifier sur staging**, pas comme certitude produit.
  - Le rendu des pages publiques se limite à l'accueil Suppernote (capture) et à la page publique + widget du restaurant Carmelo.

## 2. Grille d'évaluation

Barème commun sur 100 : Cohérence Suppernote /20 · Pertinence métier /20 · Hiérarchie visuelle /15 · Simplicité et efficacité du parcours /15 · Qualité des interactions /10 · Qualité des finitions /10 · Responsive et accessibilité /10.

**Convention** : quand une dimension n'a pas pu être observée (ex. responsive non testé sur un écran), elle est notée **« — »** et retirée du total ; le score est alors donné sur le total observé (souvent **/90**). Aucune note n'est « extrapolée ». Les scores servent à prioriser, pas à juger.

## 3. Synthèse

| Page                               | Classe | Score observé | Points forts principaux                        | Point faible principal                                            |
| ---------------------------------- | ------ | ------------- | ---------------------------------------------- | ----------------------------------------------------------------- |
| Nouvelle campagne                  | **A**  | 86/100        | guidage 4 étapes + aperçu live + transparence  | `Ce service est déjà complet` non bloquant                        |
| Page publique restaurant (Connect) | **A**  | 84/100        | identité forte, réservation immédiate, mobile  | contrastes sur photo, 3 familles typographiques                   |
| Pilotage                           | **B**  | 82/100        | chiffre héros, KPI définis par infobulle       | données démo incohérentes avec Briefing/Réservations              |
| Expériences                        | **A**  | 74/90         | planification + ticket clair                   | badge `Pro` sans explication ; calendrier actif pendant le pilote |
| Widget (Réservations en ligne)     | **A**  | 77/90         | assistant 4 étapes + aperçu réel               | paradoxe « Non détecté » / 8 visites ; étape 1 dense              |
| Widget public de réservation       | **A**  | 75/90         | parcours clair, repli « prochain jour ouvert » | redondances d'état « complet »                                    |
| Fidélité                           | **A**  | 72/90         | modèles + formulaire + coupon live             | modèle « anniversaire » non adapté au champ « visites »           |
| Réputation / Avis                  | **B**  | 68/90         | note, histogramme, prise en charge             | pas de recherche, libellé « Avis » vs « Avis clients »            |
| Salle (live)                       | **B**  | 77/100        | écran opérationnel dédié, tokens, mobile       | état « Chargement de la salle… » non résolu en local              |
| Companion                          | **B**  | 69/90         | contexte sans quitter la page, sources         | non testé en interrogation ; chevauche le contenu                 |
| Connect — Page publique            | **B**  | 67/90         | checklist de complétude + jauge                | aperçu indisponible en local ; 50 % vs 6/11 non expliqué          |
| Clients                            | **B**  | 71/90         | segments + fichier lisible                     | somme des segments (70) ≠ total (67) non expliquée                |
| Événements                         | **B**  | 66/90         | carte « Prochaine étape »                      | `Ajouter une date` en double ; activation possible à 0 date       |
| Campagnes (Marketing)              | **B**  | 64/90         | cadre clair, action dominante claire           | état vide sans action, nommage Marketing/Campagnes                |
| Cartes cadeaux                     | **B**  | 64/90         | encaissement intégré, KPI                      | doubles onglets, double CTA, préfixe `SKR-` hérité                |
| Relances VIP                       | **B**  | 63/90         | aperçu e-mail + validation humaine             | aucun KPI, liste des clients repliée                              |
| Réservations                       | **B**  | 62/90         | navigation par date, onglets avec compteurs    | écran vide pauvre, données 0 vs Pilotage 24                       |
| Agents IA                          | **B**  | 61/90         | moindre privilège (scopes, allowlist)          | libellés « Activé »/sans date, densité réglages                   |
| Briefing                           | **B**  | 60/90         | statistiques de salle utiles                   | page entièrement vide sans action                                 |
| Appels                             | **C**  | 59/90         | lecture rapide des statuts                     | aucun filtre/recherche pour 942 appels                            |
| Paramètres                         | **C**  | 58/90         | cartes claires, aperçu                         | 8 onglets, formulaires étroits, pas d'état « modifié »            |
| Packs cadeaux                      | **C**  | 48/90         | état vide correct                              | page sans structure ni explication du produit                     |
| Qualité des recommandations        | **C**  | non noté      | analyse honnête (« pas encore de signal »)     | exception de style (micro-titre `COPILOT`), hors priorité         |
| Segments                           | **C**  | non noté      | constructeur complet                           | complexité du constructeur non testée                             |
| Mon abonnement                     | **B**  | non noté      | comparaison de formules lisible, TVA/prorata   | aucune interaction testée                                         |
| Distribution                       | **E**  | —             | `FeatureLockCard` calme                        | fonctionnalité verrouillée, rien à évaluer                        |
| Caisse                             | **E**  | —             | état verrouillé propre                         | idem                                                              |
| Éditeur de site Connect            | **E**  | —             | chrome (À jour / Versions / Publier)           | aperçu et éditeur indisponibles en local                          |
| Pilote Connect                     | **E**  | —             | écran opérateur séparé                         | hors périmètre restaurant                                         |

Aucune page observée dans ce périmètre ne justifie une classe **D** (réflexion structurelle profonde) : les faiblesses relevées sont des optimisations ou des finitions, pas des impasses de conception. Les classes **E** correspondent à des fonctionnalités verrouillées ou à des écrans dont l'aperçu n'a pas pu être vérifié en local.

## 4. Audit détaillé

### 4.1 Pilotage — `/dashboard`

Fichier : `apps/dashboard/src/app/dashboard/page.tsx` (+ `ServiceToday.tsx`, `DashboardCharts.tsx`, `ReservationChannels.tsx`, `KpiCard` interne).

1. **Objectif métier** : savoir en un regard ce que le service du jour représente et comment l'activité évolue sur une période.
2. **Utilisateurs** : Owner/Manager (gérant, responsable de salle).
3. **Informations prioritaires** : couverts du jour (68), réservations du jour (24), répartition midi/soir (38 % / 62 %), activité sur 7 jours (89 résas, 235 couverts, 10 105 € de CA estimé, 50 réservations téléphone sur 140 appels), répartition par canal.
4. **Action principale** : `Réservations` (accès au planning) ; secondaire intégré : `Voir le briefing`.
5. **Actions secondaires** : `Appels`, filtres de période (Aujourd'hui / 7 jours / 30 jours), bascule Midi/Soir de la carte d'arrivées.
6. **Structure** : en-tête (titre + badge Démo + 2 actions) → deux cartes de service (jour, arrivées) → bloc Activité (période + 4 KPI) → deux cartes d'analyse (tendance ; canaux).
7. **Composants** : `Button`, `StatusBadge`, cartes, segmented local, `recharts` (chargé en `dynamic`), table de canaux, `Tooltip`/`Info`, `Skeleton`.
8. **Interactions remarquables** : infobulles qui définissent chaque KPI et son périmètre ; graphique charges `dynamic` pour préserver le premier rendu ; sélecteur de période avec `aria-pressed`.
9. **Qualités à préserver** : hiérarchie chiffre héros → composantes → tendance ; `tabular-nums` ; sobriété ; définition des chiffres ; bascule mobile → barre tactile.
10. **Incohérences** : deux systèmes de période coexistent (période globale du bloc Activité, période locale des arrivées) sans libellé de clarification ; en démo, les 68 couverts / 24 réservations du jour ne correspondent pas aux 0 réservation de Briefing/Réservations (jeu intégré à `dashboard/page.tsx`, distinct du seed) ; barre midi/soir peu contrastée en mode clair ; badge `Démo` collé au titre.
11. **Difficultés ergonomiques** : comprendre que « Réservations » du KPI = réservations **prises** sur la période, alors que la carte du jour parle du service ; l'écart de données démo brouille la lecture ; l'écran n'offre pas d'action de remplissage depuis les creux identifiés.
12. **Références communes** : bande KPI + infobulle de définition ; carte héros « couverts » ; bloc Activité période + KPI ; tableau de canaux.

**Classement : B** — socle très réussi, **référence officielle pour la visualisation des données, la hiérarchie des indicateurs, la densité et les graphiques** ; à polir sur l'unicité des périodes et la cohérence des données de démo.
**Score observé : 82/100** (observé : desktop sombre + clair, mobile 390, iPad 820). Cohérence 18 · Pertinence 17 · Hiérarchie 13 · Parcours 12 · Interactions 7 · Finitions 8 · Responsive/a11y 7.

---

### 4.2 Campagnes (Marketing) — `/dashboard/marketing`

Fichier : `marketing/page.tsx`.

1. **Objectif** : piloter les campagnes et les automations marketing du restaurant.
2. **Utilisateurs** : Owner/Manager.
3. **Infos prioritaires** : disponibilité des canaux, état des envois, campagnes préparées, automations.
4. **Action principale** : `Nouvelle campagne`.
5. **Actions secondaires** : `Remplir un service`, `Segments`, `Actualiser`, `Modifier` sur chaque automation, toggles.
6. **Structure** : onglets de section `Campagnes / Avis` → en-tête → bandeau d'état des envois → section Campagnes (état vide) → section Automations (3 cartes).
7. **Composants** : `SectionTabs`, `Button`, `Card`, `Switch`, `Skeleton`, `FeatureLockCard`, `DataFetchError`.
8. **Interactions** : la bascule de période/actualisation est présente ; cartes d'automation modifiables ; toggles.
9. **Qualités** : action dominante claire, hiérarchie lisible, description courte de chaque automation, ton posé.
10. **Incohérences** : le titre est `Marketing`, la nav et l'onglet disent `Campagnes` ; le sous-titre de canaux est bancal (« WhatsApp bientôt disponibles » dans le rendu démo) et mélange prêts/à venir ; l'état vide `Aucune campagne préparée` n'offre pas d'action et laisse `Actualiser` comme seule action de la section ; `Remplir un service` est un libellé métier peu compréhensible depuis une page marketing ; les switches éteints sont visuellement discrets.
11. **Difficultés** : savoir si l'absence de campagne est normale ou si un envoi est bloqué (le bandeau le dit, mais on ne sait pas comment le réactiver) ; lier `Remplir un service` à la création de campagne.
12. **Références communes** : carte d'automation (titre + phrase + switch + Modifier), bandeau d'état des envois, section + événement vide.

**Classement : B.** **Score : 64/90** (desktop uniquement). Cohérence 15 · Pertinence 15 · Hiérarchie 11 · Parcours 10 · Interactions 6 · Finitions 7.

---

### 4.3 Nouvelle campagne — `/dashboard/marketing/campaigns/new`

Fichiers : `marketing/campaigns/new/page.tsx`, `Audience.tsx`, `Message.tsx`, `campaign.ts`, `SavedDraft.tsx`. Capture : `campagne-new.png` (étape 1).

1. **Objectif** : composer une campagne e-mail/SMS/WhatsApp (objectif, destinataires, message, vérification) et l'enregistrer en brouillon.
2. **Utilisateurs** : Owner/Manager.
3. **Infos prioritaires** : étape courante, objectif choisi, canal, aperçu du message, conséquence finale (« brouillon, aucun envoi »).
4. **Action principale** : le bouton de l'étape (`Voir les destinataires` → `Rédiger le message` → `Vérifier la campagne` → `Enregistrer le brouillon`).
5. **Actions secondaires** : `Retour`, stepper cliquable, choix du canal, `Modifier` au récapitulatif, `Voir l'aperçu` sur mobile.
6. **Structure** : en-tête → stepper 4 étapes → 2 colonnes : formulaire (1,4 fr) + aperçu (1 fr) → barre d'actions.
7. **Composants** : `Button`, `Input`, segmenteds locaux (`Midi/Soir`, canal), cartes-objectif sélectionnables, `<details>` pour le nom/date indicative, variables insérables, `MessagePreview`, `FeatureLockCard`.
8. **Interactions** : aperçu vivant ; focus replacé sur le titre à chaque étape (`aria-current="step"`) ; variable `Prénom` remplacée dans l'aperçu ; mention de désinscription automatique ; validation de date (aujourd'hui minimum).
9. **Qualités** : parcours guidé exemplaire, libellés de CTA explicites, aucun jargon, aperçu réellement fidèle, transparence maximale, récapitulatif éditable ligne par ligne, adaptation mobile (aperçu sous le formulaire).
10. **Incohérences** : l'état `Ce service est déjà complet.` s'affiche à l'étape 2 et à l'étape 4, mais le bouton `Rédiger le message` reste actif et l'aperçu continue d'afficher un destinataire ; le message d'état est en texte simple, sans hiérarchie d'alerte ; le décompte de destinataires n'apparaît pas dans cet état ; le stepper permet de sauter à n'importe quelle étape sans indiquer les étapes valides ; en démo, la date par défaut (20/12 soir) tombe sur un service complet dès l'ouverture.
11. **Difficultés** : croire que la campagne peut être enregistrée alors que le service est complet ; ne pas voir qui sont les destinataires (« À Camille » dans l'aperçu est un exemple, pas la liste) ; l'étape 4 mêle deux messages d'avertissement en texte courant.
12. **Références communes** : **le composeur 4 étapes + aperçu live** (à retenir comme pattern de création), le récapitulatif modifiable, la mention de transparence, le déplacement du focus.

**Classement : A** (référence officielle pour les parcours guidés, les étapes, les choix visuels, les aperçus et les actions de progression ; corriger le cas « service complet »). **Score : 86/100** (desktop + mobile 390). Cohérence 18 · Pertinence 19 · Hiérarchie 13 · Parcours 13 · Interactions 8 · Finitions 8 · Responsive/a11y 7.

---

### 4.4 Expériences — `/dashboard/experiences`

Fichier : `experiences/page.tsx` (+ `ExperienceSchedule.tsx`, `SessionPlanner.tsx`). Capture : `experiences.png`.

1. **Objectif** : cataloguer et planifier des expériences réservables (prix par personne, durée, capacité, dates).
2. **Utilisateurs** : Owner/Manager (offre Pro).
3. **Infos prioritaires** : expérience sélectionnée (Atelier vins, active), prix (55,00 €), durée (1 h 30), capacité (10 places), état de la réservation en ligne (« désactivées pendant le pilote »), prochaines dates / calendrier.
4. **Action principale** : `+ Créer une expérience` (page) et `+ Ajouter une date` (planification) — deux tâches indépendantes, coexistence conforme aux directives.
5. **Actions secondaires** : `Modifier`, menu `…`, navigation de mois, créneaux rapides, stepper de places.
6. **Structure** : onglets de section `Expériences / Événements / Cartes cadeaux` → titre + badge Pro + CTA → carte récap de l'expérience → message d'état vide → 3 colonnes (calendrier, formulaire de créneau, aperçu ticket).
7. **Composants** : `Button`, `StatusBadge`, calendrier maison (`use-calendar`), segmented `Midi/Soir`, stepper, carte d'aperçu claire.
8. **Interactions** : changement de date sur le calendrier ; calcul automatique `Fin à 20:30` ; créneaux rapides ; aperçu recalculé (`10 places × 55,00 €`, `Recette si complet 550,00 €`).
9. **Qualités** : densité maîtrisée, données économiques visibles, aperçu ticket clair très lisible, guidage (« Aucune date à venir. Planifiez le prochain service »), cohérence des calculs.
10. **Incohérences** : badge `Pro` sans explication ; le bandeau « réservations désactivées » côtoie un calendrier actif sans que la conséquence soit claire ; le champ `19:00` et la puce `19:00` font doublon visuel ; `Modifier` + `…` sans hiérarchie évidente.
11. **Difficultés** : savoir si l'ajout de date a un effet public malgré le pilote ; comprendre ce que fait `…` ; petit écran non testé.
12. **Références communes** : **la planification 3 colonnes avec aperçu ticket clair** ; le résumé d'objet (prix/durée/capacité) en ligne à filets.

**Classement : A** (référence officielle pour les interactions métier, la planification, la manipulation directe et la simulation du résultat). **Score : 74/90** (desktop uniquement). Cohérence 17 · Pertinence 18 · Hiérarchie 12 · Parcours 12 · Interactions 7 · Finitions 8.

---

### 4.5 Événements — `/dashboard/events`

Fichier : `events/page.tsx`. Capture : `evenements.png`.

1. **Objectif** : créer et gérer des événements à jauge (dates, tarifs, commandes, billets).
2. **Utilisateurs** : Owner/Manager (Pro).
3. **Infos prioritaires** : événements existants, état (brouillon), dates ouvertes, prochaine étape.
4. **Action principale** : `Ajouter une date` (carte Prochaine étape).
5. **Actions secondaires** : `Créer un événement`, `Activer l'événement`, sélection d'événement.
6. **Structure** : titre + badge Pro + description → CTA → bandeau pilote → 4 KPI → 2 colonnes : liste d'événements / détail (Brouillon, Prochaine étape, Prochaines dates).
7. **Composants** : `StatusBadge`, cartes KPI, `Card`, sélecteur, boutons.
8. **Interactions** : sélection d'événement dans la colonne ; `Ajouter une date` ; `Activer l'événement`.
9. **Qualités** : guidage par étapes très clair (carte Prochaine étape), état brouillon lisible, bandeau pilote transparent, explication du périmètre des KPI.
10. **Incohérences** : `Ajouter une date` apparaît **deux fois** (Prochaine étape + Prochaines dates) ; `Activer l'événement` est actif alors que 0 date/0 tarif ; 4 KPI à 0 occupent une grande place ; la description sous le titre est une information de contexte pilote, acceptable si elle reste nécessaire à la compréhension (sinon la déplacer en infobulle) ; la colonne gauche est très vide avec un seul événement.
11. **Difficultés** : savoir quelle action « Ajouter une date » utiliser ; comprendre pourquoi un brouillon peut être activé sans date ; l'empty state de la liste « Vos événements » n'est pas prévu (ici un seul item).
12. **Références communes** : **carte « Prochaine étape »** (excellent pattern d'amorçage), bandeau `Phase pilote`, sélecteur + détail.

**Classement : B.** **Score : 66/90** (desktop uniquement). Cohérence 16 · Pertinence 16 · Hiérarchie 11 · Parcours 11 · Interactions 5 · Finitions 7.

---

### 4.6 Cartes cadeaux — `/dashboard/gift-cards` (+ `/dashboard/gift-card-packs`)

Fichier : `gift-cards/page.tsx`, `components/gift-cards/*`. Pas de capture dédiée dans `docs/design/captures/` (état essentiellement vide).

1. **Objectif** : émettre, encaisser et suivre les cartes cadeaux et cagnottes.
2. **Utilisateurs** : Owner/Manager + équipe (encaissement).
3. **Infos prioritaires** : état Stripe, valeur émise, solde en circulation, cartes actives, liste des cartes.
4. **Action principale** : `Encaisser une carte` (salle).
5. **Actions secondaires** : `Créer une carte`, `Configurer` (Stripe), onglets `Cartes cadeaux / Packs`, filtres, recherche, `Bilan des paiements et export`.
6. **Structure** : titre + actions → bandeau paiements → onglets type → 3 KPI → bloc encaissement → section Vos cartes (segmented Cartes/Cagnottes, filtres, recherche, état vide) → Réglages.
7. **Composants** : `Button`, `StatusBadge`?, `Card`, segmented, `<details>`, `Input`, onglets, `GiftCardSectionNav`, `gift-card-cashier`, `gift-card-list`.
8. **Interactions** : saisie d'un code → bouton `Utiliser cette carte` désactivé tant que le champ est vide ; accordéon Bilan ; recherche/filtre.
9. **Qualités** : encaissement accessible directement dans la page, hiérarchie claire, état vide explicite et utile, mention « Mode test ».
10. **Incohérences** : **deux systèmes d'onglets** (`Cartes cadeaux / Packs cadeaux` en haut, puis `Cartes cadeaux / Cagnottes` dans Vos cartes) ; `Encaisser une carte` existe en double (bouton d'en-tête et bloc dédié) ; le placeholder de code affiche `SKR-…` (identifiant technique hérité de Sokar : préserver le format fonctionnel, faire évoluer sa présentation pour ne pas exposer la marque héritée) ; bouton `Utiliser cette carte` désactivé gris peu explicite ; `Créer une carte` et `Encaisser` cohabitent avec le bandeau Stripe.
11. **Difficultés** : distinguer les deux paires d'onglets ; savoir où se fait l'encaissement quand on arrive par l'en-tête ; le disabled du bouton n'indique pas pourquoi.
12. **Références communes** : bloc d'encaissement avec état désactivé, bandeau de configuration Stripe, état vide « Les cartes cadeaux vendues ou créées manuellement apparaîtront ici. ».

**Classement : B.** **Score : 64/90** (desktop uniquement). Cohérence 16 · Pertinence 15 · Hiérarchie 10 · Parcours 11 · Interactions 5 · Finitions 7.

**Packs cadeaux** (`/dashboard/gift-card-packs`) : 1. Objectif : packs d'expériences clés en main. 2. Owner/Manager. 3. Aucun pack. 4. `Créer`. 5. —. 6. Titre + onglets de section + état vide. 7. `Button`, cartes. 8. Aucune interaction testée. 9. État vide correct. 10. Page très pauvre : ne dit pas ce qu'est un pack au-delà de la phrase. 11. Comprendre l'objet « pack expérience ». 12. Rien de neuf. **Classement : C**, **48/90** (Cohérence 14 · Pertinence 10 · Hiérarchie 8 · Parcours 7 · Interactions 3 · Finitions 6).

---

### 4.7 Widget — `/dashboard/widget`

Fichier : `widget/page.tsx` + `features/widget/*`. Capture : `widget.png`.

1. **Objectif** : installer et personnaliser le widget de réservation sur le site du restaurant, suivre ses performances.
2. **Utilisateurs** : Owner/Manager (installation), parfois prestataire du site.
3. **Infos prioritaires** : visites (8), conversion (0 %), réservations (0), CA confirmé (0,00 €), état de détection (`Non détecté`), étape courante (1/4), aperçu client.
4. **Action principale** : `Personnaliser les couleurs →`.
5. **Actions secondaires** : `Voir la page`, `QR codes`, `Copier le lien`, `Analyser mon site`, choix du mode d'affichage, `Agrandir`.
6. **Structure** : titre + période + actions → 4 KPI → 2 colonnes (assistant à gauche : statut, stepper, champ site, mode d'affichage, pied « Étape 1 sur 4 » ; aperçu à droite).
7. **Composants** : `WidgetSetup`, `WidgetAppearance`, `WidgetPreview`, `WidgetStats`, `InstallOptions`, `InstallStatusCard`, `WebsiteCheckCard`, `BookingQr`.
8. **Interactions** : aperçu réel du widget (choix du nombre de personnes, dates) ; état complet géré avec repli (`Voir le prochain jour ouvert`, « Prochain jour ouvert : Lundi 21 décembre. Les places restent à vérifier. ») ; aide « Explorez les créneaux sans créer de réservation. ».
9. **Qualités** : Wizard + **aperçu réel** exemplaire ; transparence ; KPI définis ; étapes claires ; excellent candidat comme référence.
10. **Incohérences** : `Non détecté` avec 8 visites paraît contradictoire sans phrase d'explication ; l'étape 1 s'intitule `Format` mais le CTA parle de couleurs (étape 2) ; le duo `Voir la page` / `QR codes` / `Copier le lien` en 3 boutons de même poids ; l'aperçu est en état `Complet` dès l'ouverture (dépend des données démo).
11. **Difficultés** : comprendre ce qui est réellement installé ; lier `Analyser mon site` à un résultat lisible (non testé — appel réseau externe évité) ; petit écran non vérifié.
12. **Références communes** : **assistant + aperçu client**, la mention « explorez sans réserver ».

**Classement : A** (référence officielle pour la configuration progressive et l'aperçu client). **Score : 77/90** (desktop uniquement ; aperçu mobile rendu dans l'aperçu du dashboard). Cohérence 18 · Pertinence 18 · Hiérarchie 13 · Parcours 13 · Interactions 7 · Finitions 8.

---

### 4.8 Connect — Page publique (`/dashboard/connect` + éditeur)

Fichiers : `connect/page.tsx`, `site-editor.tsx`, `profile-checklist.tsx`, `customer-preview.tsx`, `connect-performance.tsx`. Capture : `connect.png`.

1. **Objectif** : voir/éditer la page publique du restaurant, sa complétude et ses performances.
2. **Utilisateurs** : Owner/Manager.
3. **Infos prioritaires** : statut publié (`En ligne`), URL, complétude de la fiche (6/11, 50 %), aperçu.
4. **Actions principales** : `Tester une réservation` et `Modifier mon site` — deux tâches réellement indépendantes, coexistence conforme aux directives ; chaque libellé annonce sa conséquence.
5. **Actions secondaires** : `Copier le lien`, `Voir la page`, onglets `Mon site / Personnaliser / Diffuser / Performances`, items de checklist, `Visibilité`, `Adresses web`, `KPIs pilote P1`.
6. **Structure** : titre + statut + URL + actions → onglets de page → 2 colonnes (checklist + jauge à gauche, aperçu à droite).
7. **Composants** : `StatusBadge`/badge statut, jauge `GaugeDial`, `CustomerPreview` (iframe mise à l'échelle, bascule Mobile/Ordinateur, refresh), onglets `ui/tabs`.
8. **Interactions** : checklist à cocher (navigation vers les sections), aperçu iframe réel, modification live dans l'éditeur (undo, historique de versions), test de réservation.
9. **Qualités** : checklist très lisible avec points et descriptions ; jauge engageante ; aperçu réaliste ; onglets de page clairs.
10. **Incohérences** : **aperçu resté en chargement puis indisponible en local** (l'iframe n'a jamais monté son `postMessage` `connect:preview-size`) ; l'URL locale avec badge `En ligne` (propre au mode démo) ; `50 %` pour 6/11 (calcul pondéré par points, non expliqué) ; `KPIs pilote P1` est un libellé interne/opérateur visible dans le dashboard restaurant : à retirer ou masquer (vocabulaire interne) ; l'éditeur affiche trois messages pour la même panne (`Aperçu indisponible` en bandeau, `Éditeur indisponible`, `Aperçu indisponible` au centre) et laisse `Publier` enclenché.
11. **Difficultés** : savoir si l'aperçu charge ou échoue (délai de 12 s avant échec) ; comprendre la pondération ; hiérarchie des actions ; état d'erreur de l'éditeur non résolutif.
12. **Références communes** : **checklist de complétude + jauge** ; aperçu client à bascule d'appareil ; onglets de page soulignés ; barre d'outils d'éditeur (`À jour`, `Versions`, `Publier`).

**Classement : B** (référence officielle pour l'édition de contenu et la personnalisation en temps réel, **sous réserve de vérification fonctionnelle de l'aperçu**). **Score : 67/90** (desktop uniquement ; iframe non observé en succès). Cohérence 17 · Pertinence 16 · Hiérarchie 11 · Parcours 11 · Interactions 5 · Finitions 7.
**Éditeur de site** : chrome observé, contenu non évalué → **classe E** (non évaluée, aperçu/éditeur indisponibles en local).

---

### 4.9 Réservations — `/dashboard/reservations`

Fichier : `reservations/page.tsx`.

1. **Objectif** : gérer le planning des réservations et la file d'attente d'une journée.
2. **Utilisateurs** : équipe de salle et gérant.
3. **Infos prioritaires** : date, nombre de réservations/couverts, file d'attente, liste des réservations, recherche.
4. **Action principale** : `+ Réservation`.
5. **Actions secondaires** : navigation de date (`< date >`), `Aujourd'hui`, recherche `Nom ou téléphone`, onglet `File d'attente`, lien `Ouvrir le widget`.
6. **Structure** : onglets de section `Réservations / Briefing / Appels` → titre + CTA + compteur + onglets de page → barre de date + recherche → liste (vide) / file d'attente.
7. **Composants** : `Tabs`, `Input`, `Button`, `MobileDataCard` (code), `DataFetchError`, panneaux de modification.
8. **Interactions** : changement de date, onglet file d'attente, clic ligne → détail (code), modification de réservation (`reservation-widget-modification`).
9. **Qualités** : barre de date évidente, compteurs dans les onglets, recherche, cohérence visuelle.
10. **Incohérences** : 0 réservation sur la date du jour alors que Pilotage annonce 24 (données démo) ; l'onglet `Réservations` apparaît à la fois dans les onglets de section et en onglet de page ; l'état vide `Aucune réservation le dimanche 20 décembre` + lien `Ouvrir le widget` manque d'action directe (`+ Réservation`) et d'explication ; le compteur `0 réservations · 0 couverts` est noyé entre le titre et les onglets.
11. **Difficultés** : comprendre pourquoi l'écran est vide alors que le Pilotage affiche des chiffres ; trouver l'action adaptée à une journée vide.
12. **Références communes** : barre de date, onglets avec compteurs, recherche constante, carte mobile à balayage.

**Classement : B** (structure ; comportement avec données non vérifié). **Score : 62/90** (desktop uniquement). Cohérence 16 · Pertinence 14 · Hiérarchie 11 · Parcours 10 · Interactions 4 · Finitions 7.

---

### 4.10 Clients — `/dashboard/customers`

Fichier : `customers/page.tsx` (+ CRM `customers/crm`).

1. **Objectif** : retrouver un client, lire son statut et agir (VIP, détail, segments).
2. **Utilisateurs** : Owner/Manager.
3. **Infos prioritaires** : fragments de segments (VIP, Habitués, À risque, Endormis, Nouveaux), total clients (67), nom/téléphone, visites 365 j, statut, dernière visite, VIP.
4. **Action principale** : ouvrir une fiche client (chevron) / `Doublons`.
5. **Actions secondaires** : recherche, `Filtres`, segments, étoile VIP, onglets `Clients / Fidélité / Réactivation`.
6. **Structure** : onglets de section → titre + `Doublons` → grille 2 colonnes (segments / fichier clients) → recherche + filtres + tableau.
7. **Composants** : `SectionTabs`, `Tabs`? (non : segments locaux), `Table`, `Input`, `StatusBadge`/`CustomerLifecycleBadge`, avatars initiaux, `MobileDataCard` (code).
8. **Interactions** : filtrage par segment, recherche, tri implicite par visites, action VIP.
9. **Qualités** : lecture immédiate, table dense mais aérée, statuts en badge, téléphone sous le nom, compteur total.
10. **Incohérences** : la somme des segments (3+57+3+0+7 = 70) dépasse le total `67` sans explication (segments recouvrables) ; `VIP` est à la fois un segment et une colonne étoile ; `Doublons` n'est accessible que par un bouton texte sans contexte ; la pagination n'est pas visible (scroll) ; le badge de statut (`Nouveau`, `Habitué`) et le segment (`Nouveaux`, `Habitués`) se ressemblent.
11. **Difficultés** : comprendre les recouvrements de segments ; savoir combien de lignes sont chargées ; distinguer filtre et statut.
12. **Références communes** : **master-détail segments + table**, recherche constante, ligne client (avatar + nom + téléphone).

**Classement : B.** **Score : 71/90** (desktop uniquement). Cohérence 17 · Pertinence 17 · Hiérarchie 12 · Parcours 12 · Interactions 6 · Finitions 7.

---

### 4.11 Appels — `/dashboard/calls`

Fichier : `calls/page.tsx`.

1. **Objectif** : consulter les appels reçus, leur issue et les messages laissés à l'assistante.
2. **Utilisateurs** : gérant, équipe.
3. **Infos prioritaires** : nombre total d'appels (942), messages à traiter (0), appelant, date, durée, intention, issue, transcription.
4. **Action principale** : traiter un message / ouvrir un appel (non visible dans l'état observé).
5. **Actions secondaires** : aucune barre de filtre/recherche visible.
6. **Structure** : onglets de section → titre + compteur → carte `Messages à traiter` → tableau.
7. **Composants** : tableau `Table`, badges de statut, `Card`.
8. **Interactions** : aucune interaction testée ; lignes probablement cliquables (non vérifié).
9. **Qualités** : lecture rapide, badges d'issue différenciés, carte messages séparée, compteur global utile.
10. **Incohérences** : aucun filtre/recherche/pagination visible pour 942 appels ; colonne `Transcription` toujours `—` dans la démo (coût visuel si la fonction n'est pas livrée) ; `0 à traiter` côtoie des lignes `Message` (ambiguïté de « traité ») ; numéros de démo quasi identiques ; appelant dupliqué sans regroupement.
11. **Difficultés** : retrouver un appel précis ; comprendre ce qui reste « à traiter » ; lire un volume élevé.
12. **Références communes** : carte d'attention en tête, tableau à badges.

**Classement : C.** **Score : 59/90** (desktop uniquement). Cohérence 16 · Pertinence 12 · Hiérarchie 11 · Parcours 9 · Interactions 4 · Finitions 7.

---

### 4.12 Salle (service en direct) — `/dashboard/floor-plan?view=service-live`

Fichiers : `floor-plan/page.tsx`, `_components/FloorPlanCanvas.tsx` (≈ 10 000 lignes), `table-status.ts`, `useUndoHistory.ts`, `plan-write-queue.ts`. Capture : `salle-desktop2.png`.

1. **Objectif** : conduire le service en salle : voir l'état des tables, les arrivées, agir vite.
2. **Utilisateurs** : équipe de salle, gérant.
3. **Infos prioritaires** : date, état du service, tables (nom, capacité, état), filtres utiles (`Sans résa`, tailles).
4. **Action principale** : action sur une table (affectation / statut) — non atteinte dans la démo.
5. **Actions secondaires** : `Simuler`, filtres de couverts, légende, info, zoom / recentrer, bascule live/édition.
6. **Structure** : chrome dédié (sélecteur `Salle` + menu des plans, sans SectionTabs) → barre de service → canvas plein cadre → portail d'action mobile.
7. **Composants** : `FloorPlanCanvas`, `FloorPlanCrud`, `FloorPlanSelector`, `ServiceCopilotSimulator`, `WalkInPlacement`, `PlanningTab`, `StatsTab`, tokens `--floor-*`.
8. **Interactions** : zoom, recentrer, sélection de table, panneau d'action mobile au-dessus de la navigation, undo (édition), file d'écriture.
9. **Qualités** : vraie interface opérationnelle, langage visuel propre (formes, halo, parquet), navigation adaptée (la barre mobile change d'items), grands espaces tactiles.
10. **Incohérences** : **`Chargement de la salle…` reste affiché après plus de 20 s** alors que le plan est rendu et que l'API répond (à investiguer : `serviceHeader` non résolu) ; barre supérieure très dense (date, état, simuler, filtre, tailles, légende, info) ; numérotation spatiale non séquentielle (sans impact si le plan est réel) ; aucune donnée de réservation pour juger les états.
11. **Difficultés** : Impossible de savoir si la salle est chargée ou non ; retrouver une table par nom dans un plan dense ; comportement tactile non testé.
12. **Références communes** : **écran opérationnel dédié**, tokens de statut de table, barre mobile contextuelle.

**Classement : B** (évaluation partielle : données et interactions non vérifiées ; **référence officielle pour les interactions opérationnelles et tactiles, sous réserve de validation pendant un service représentatif**). **Score : 77/100** (desktop + mobile 390 ; interactions non testées). Cohérence 18 · Pertinence 17 · Hiérarchie 12 · Parcours 10 · Interactions 6 · Finitions 8 · Responsive/a11y 6.

---

### 4.13 Companion (panneau global)

Fichiers : `features/companion/CompanionPanel.tsx`, `TonightCard.tsx`, `campaign-draft.ts`, intégration dans `_layout-client.tsx`.

1. **Objectif** : poser une question sur les chiffres du restaurant et obtenir une réponse sourcée ou un brouillon, sans quitter la page.
2. **Utilisateurs** : Owner/Manager (masqué pour `STAFF` et `READ_ONLY`).
3. **Infos prioritaires** : carte `Ce soir` (état du service), suggestions de questions, fil de conversation, sources.
4. **Action principale** : envoyer une question (`Posez une question sur vos chiffres`).
5. **Actions secondaires** : suggestions cliquables, fermer (clic extérieur, Échap), navigation depuis une ligne de `Ce soir`.
6. **Structure** : panneau `role="dialog"` fixé sous le sélecteur (largeur 28 rem, hauteur max 70 vh), carte `Ce soir` + fil + champ.
7. **Composants** : `CompanionPanel`, `TonightCard`, `Button`, historique par site en `sessionStorage`.
8. **Interactions** : suggestions cliquables ; sources dédupliquées ; brouillon de campagne transmis au composeur (`campaign-draft`) ; panneau monté même fermé pour conserver une réponse en cours ; fermeture à chaque navigation.
9. **Qualités** : réponse contextuelle sans rupture, persistance de session, sources, ton sobre, fermeture automatique quand la page change.
10. **Incohérences** : le panneau est centré et recouvre le contenu (masque une partie des graphiques) ; le sélecteur garde `Copilot` actif pendant que Companion est ouvert ; les suggestions ressemblent à des boutons de contenu ; aucun état d'accueil expliquant ce que Companion sait faire ; non testé en interrogation (appel externe évité).
11. **Difficultés** : découvrir Companion ; savoir ce qui est envoyé à un modèle ; gérer la hauteur sur petits écrans.
12. **Références communes** : **assistant contextuel superposé** avec suggestions et sources, transmission vers un écran produit (brouillon de campagne).

**Classement : B.** **Score : 69/90** (desktop, panneau ouvert ; interaction LLM non testée). Cohérence 17 · Pertinence 16 · Hiérarchie 12 · Parcours 12 · Interactions 5 · Finitions 7.

---

### 4.14 Paramètres — `/dashboard/settings`

Fichier : `settings/page.tsx` (+ cartes `features/*`).

1. **Objectif** : configurer l'établissement (identité, horaires, règles, équipe, facturation…).
2. **Utilisateurs** : Owner/Manager.
3. **Infos prioritaires** : onglet actif, formulaires de la section, état de publication de la fiche.
4. **Action principale** : `Enregistrer` (par carte).
5. **Actions secondaires** : onglets `Restaurant · CRM · Affichage · Abonnement · Annulation · File d'attente · Cartes cadeaux · Assistant`, ajout de photo, aperçu.
6. **Structure** : titre → 8 onglets → cartes (`Informations`, `Fiche du restaurant`…) → formulaire + aperçu.
7. **Composants** : `Tabs`, `Input`, `Label`, `Button`, upload d'image, prévisualisation.
8. **Interactions** : édition des champs, upload, aperçu client. Sauvegarde non testée.
9. **Qualités** : cartes claires, contraintes d'upload explicites, aperçu client, ton posé.
10. **Incohérences** : **huit onglets** de page pour un seul écran ; champs étroits dans une carte pleine largeur (espace perdu) ; pas d'indicateur de modifications non enregistrées ; numéro de téléphone brut ; l'email du gérant est affiché en clair sans mise en forme (donnée personnelle).
11. **Difficultés** : trouver le bon onglet ; savoir ce qui a été enregistré ; appréhender la longueur de l'écran.
12. **Références communes** : formulaire en carte avec enregistrement par bloc, aperçu client.

**Classement : C.** **Score : 58/90** (desktop uniquement). Cohérence 15 · Pertinence 14 · Hiérarchie 9 · Parcours 10 · Interactions 4 · Finitions 6.

---

### 4.15 Briefing du service — `/dashboard/briefing`

Fichier : `briefing/page.tsx` (+ `RoomStatistics.tsx`, `StatsPanel.tsx`).

1. **Objectif** : préparer le service (couverts prévus, occupation, alertes).
2. **Utilisateurs** : équipe de salle, gérant.
3. **Infos prioritaires** : date, réservations du jour, taux d'occupation, couverts prévus, tables actives, en service, prévisions par créneau, alertes.
4. **Action principale** : aucune (écran de lecture).
5. **Actions secondaires** : navigation de section vers Réservations/Appels.
6. **Structure** : titre + date → message vide → statistiques (4 KPI) → prévisions → alertes.
7. **Composants** : cartes, KPI, graphique de prévisions, `SectionTabs`.
8. **Interactions** : lecture seule.
9. **Qualités** : synthèse utile, libellés clairs, cohérence de la famille Pilotage.
10. **Incohérences** : totalement vide sans réservation (aucun CTA ni renvoi utile en dehors de la navigation) ; 4 KPI à zéro ; pas de distinction visuelle entre « pas de données » et « journée sans réservation ».
11. **Difficultés** : que faire de cette page une journée vide ; trouver une action depuis un écran de lecture.
12. **Références communes** : bande de statistiques de salle.

**Classement : B** (socle). **Score : 60/90** (desktop uniquement). Cohérence 16 · Pertinence 13 · Hiérarchie 11 · Parcours 9 · Interactions 4 · Finitions 7.

---

### 4.16 Avis clients (Réputation) — `/dashboard/reputation`

Fichier : `reputation/page.tsx`.

1. **Objectif** : suivre la satisfaction (retours privés post-visite) et traiter les notes faibles.
2. **Utilisateurs** : Owner/Manager.
3. **Infos prioritaires** : note moyenne (3,7/5), distribution (5→1), part 4–5 étoiles (61 %), à traiter (40), en cours (22), liste des avis, pagination.
4. **Action principale** : `Prendre en charge` un avis.
5. **Actions secondaires** : filtre `Toutes les notes`, `Actualiser`, onglet de section `Avis`.
6. **Structure** : onglets de section → titre + `Actualiser` → carte Note moyenne (chiffre + histogramme) → carte Notes 4–5 étoiles + compteurs → filtres → liste d'avis → pagination.
7. **Composants** : `Card`, `StatusBadge`, badges `1/5`, boutons, `Tabs` éventuel (code).
8. **Interactions** : prise en charge, filtre par note, actualisation. Transition de statut non testée.
9. **Qualités** : indicateur de score lisible, histogramme simple, compteurs de traitement actionnables, données de démo réalistes.
10. **Incohérences** : titre `Avis clients` vs onglet `Avis` ; pas de recherche ni de filtre par période ; les cartes d'avis montrent `1/5` en badge mais pas de contenu de commentaire dans la capture (données démo) ; le bouton `Prendre en charge` est répété sur chaque carte sans action secondaire visible.
11. **Difficultés** : retrouver un avis précis dans 100 entrées ; comprendre la différence « À traiter » / « En cours » sans description.
12. **Références communes** : carte score + histogramme, liste avec pagination et action de prise en charge.

**Classement : B.** **Score : 68/90** (desktop uniquement). Cohérence 16 · Pertinence 17 · Hiérarchie 12 · Parcours 11 · Interactions 5 · Finitions 7.

---

### 4.17 Fidélité — `/dashboard/loyalty`

Fichier : `loyalty/page.tsx` (+ formulaires).

1. **Objectif** : créer un avantage (café, dessert, apéritif, autre) et comprendre comment il est remis en salle.
2. **Utilisateurs** : Owner/Manager.
3. **Infos prioritaires** : modèles, critères (visites, anniversaire, dépense), validité, limite, aperçu du coupon.
4. **Action principale** : `Créer l'avantage`.
5. **Actions secondaires** : choix du modèle, `Coût et consignes pour l'équipe` (replié), `Comment ça marche ?`.
6. **Structure** : onglets de section → titre → tuiles de modèles 2×2 → formulaire → aperçu coupon à droite → explication → CTA.
7. **Composants** : cartes sélectionnables (même pattern que les objectifs de campagne), `Input`/`Select`, coupe ticket claire.
8. **Interactions** : sélection de modèle, aperçu dynamique (nom, seuil, validité, limite). Création non testée.
9. **Qualités** : aperçu live remarquable, modèles qui réduisent la friction, valeurs par défaut sensées, transparence (« Aucun envoi automatique »).
10. **Incohérences** : le modèle « anniversaire » n'adapte pas le champ « Nombre de visites requis » ; pas de validation visible (bornes) ; `Facultatif` discret ; grand vide entre le formulaire et le CTA ; `aria-checked` non vérifié sur les tuiles.
11. **Difficultés** : comprendre comment le code est remis au client (l'explication est sous l'aperçu) ; savoir si « Autre avantage » a des champs suffisants.
12. **Références communes** : **formulaire + aperçu coupon**, tuiles de modèles avec coche.

**Classement : A** (référence du motif formulaire + aperçu ; à adapter par modèle). **Score : 72/90** (desktop uniquement). Cohérence 18 · Pertinence 17 · Hiérarchie 12 · Parcours 11 · Interactions 6 · Finitions 8.

---

### 4.18 Relances VIP — `/dashboard/reactivation`

Fichier : `reactivation/page.tsx`.

1. **Objectif** : valider et envoyer une relance aux clients VIP qui ne sont pas revenus.
2. **Utilisateurs** : Owner/Manager.
3. **Infos prioritaires** : liste à valider (1 client VIP), date de la liste, état d'envoi, aperçu de l'e-mail.
4. **Action principale** : `Envoyer la campagne`.
5. **Actions secondaires** : `Modifier l'e-mail`, `Ignorer`, `Clients concernés` (replié), `Actualiser`.
6. **Structure** : onglets de section `Fidélité / Réactivation` → titre + badge `Envoi d'e-mails désactivé` + `Actualiser` → 2 colonnes (carte de validation / aperçu e-mail).
7. **Composants** : `StatusBadge`, cartes, `<details>`, aperçu e-mail clair (`Exemple`).
8. **Interactions** : validation humaine, édition du message, ignorer, envoi (désactivé par l'environnement). Non testé.
9. **Qualités** : parcours de validation explicite (`À valider` → envoyer), aperçu fidèle, mention de personnalisation, ton chaleureux et sobre.
10. **Incohérences** : titre + badge au même niveau sans hiérarchie forte ; la liste des clients est repliée (on ne voit pas qui est concerné) ; `Ignorer` sans confirmation ni annulation ; aucun KPI de résultat ; la date de liste (`16 décembre 2026`) diffère de la date du jour sans explication ; l'état d'envoi désactivé ne dit pas comment l'activer.
11. **Difficultés** : savoir pourquoi le CTA est grisé ; vérifier qui est ciblé ; revenir sur un « Ignorer » par erreur.
12. **Références communes** : **carte de validation humaine + aperçu e-mail**, badge d'état d'envoi.

**Classement : B.** **Score : 63/90** (desktop uniquement). Cohérence 15 · Pertinence 14 · Hiérarchie 11 · Parcours 11 · Interactions 5 · Finitions 7.

---

### 4.19 Distribution — `/dashboard/distribution`

Fichier : `distribution/page.tsx`, `FeatureLockCard`.

1. **Objectif** : connecter des canaux de distribution (fonctionnalité Pro sous flag).
2. **Utilisateurs** : Owner/Manager (non activé en démo).
3. **Infos prioritaires** : fonction indisponible + contact.
4. **Action principale** : aucune (état verrouillé).
   5–8. Structure : onglets de section → titre + badge Pro → `FeatureLockCard` (« Cette fonctionnalité n'est pas encore ouverte sur votre compte. » + e-mail). Aucune interaction.
5. **Qualités** : état de verrou calme, pas de rouge, contact utile — bon usage du composant.
6. **Incohérences** : aucun aperçu de ce que fera la fonctionnalité ; le badge Pro sans explication.
7. **Difficultés** : aucune action possible, c'est cohérent avec le verrou.
8. **Références communes** : `FeatureLockCard` comme pattern d'état verrouillé.

**Classement : E** (non évaluée : fonction verrouillée).

---

### 4.20 Agents IA — `/dashboard/agentic`

Fichier : `agentic/page.tsx`.

1. **Objectif** : activer/désactiver les accès assistants IA et gérer les clés (MCP / OpenAI Reserve).
2. **Utilisateurs** : Owner/Manager (fonction avancée).
3. **Infos prioritaires** : canaux activés, clés (nom, scopes, dernière utilisation, sites autorisés), règles de réservation.
4. **Action principale** : gérer une clé / `Créer une clé`.
5. **Actions secondaires** : `Désactiver` par canal, menu `…`, `<details>` `Créer une clé` et `Modifier les limites et règles`.
6. **Structure** : onglets de section `Widget/Connect/Distribution/Agents IA` → titre → carte `Canaux` → carte `Clés d'accès` → carte `Paramètres de réservation`.
7. **Composants** : cartes, `StatusBadge`/badges, `Switch`/boutons, `<details>`, menu contextuel.
8. **Interactions** : activation/désactivation, création de clé (non testée), révocation via menu (non testée). Aucun secret n'est reproduit ici.
9. **Qualités** : principe de moindre privilège visible (scopes, allowlist, clé masquée), hiérarchie claire, mention bêta, traçabilité.
10. **Incohérences** : libellés `Activé` / `Activée` selon la carte ; pas de date de création/expiration de clé visible ; `Désactiver` sans confirmation visible ; deux chevrons sans affordance forte ; pas de description du canal OpenAI Reserve.
11. **Difficultés** : évaluer le risque d'une clé (pas de date, pas de rotation) ; comprendre les règles de réservation repliées.
12. **Références communes** : liste de clés avec scopes + dernière utilisation, `FeatureLockCard` non applicable.

**Classement : B.** **Score : 61/90** (desktop uniquement). Cohérence 15 · Pertinence 15 · Hiérarchie 11 · Parcours 10 · Interactions 4 · Finitions 6.

---

### 4.21 Caisse — `/dashboard/caisse`

Fichier : `caisse/page.tsx`.

1. **Objectif** : mesurer la dépense réelle par table à partir des tickets (fonctionnalité caisse).
2. **Utilisateurs** : Owner/Manager (capability `pos.connect`).
3. **Infos prioritaires** : fonction non ouverte + explication.
   4–8. Structure : titre + description → `FeatureLockCard` `Import de tickets pas encore ouvert`. Aucune interaction.
4. **Qualités** : message rassurant, pas d'erreur, page propre.
5. **Incohérences** : la description promet une mesure que la page ne peut pas montrer ; grand vide ; aucun CTA alternatif (ex. être prévenu).
6. **Difficultés** : aucune action possible ; on ne sait pas quand ce sera disponible.
7. **Références communes** : `FeatureLockCard`.

**Classement : E** (non évaluée : fonctionnalité verrouillée).

---

### 4.22 Pages secondaires et écrans publics

- **Page publique d'un restaurant** (`/r/carmelo`, Connect) : capture `public-restaurant-desktop.jpg`, `mobile` testé. Identité propre forte (crème, rouge brique, script/serif/sans, photo de salle), réservation immédiate, CTA `Réserver` répété, section `Réserver une table` préremplie (date, convives, horaire), bonne adaptation mobile. Points de vigilance : contraste du texte sur la photo, trois familles typographiques, `11h45` comme horaire de démo, badge flottant non expliqué. **Classe A** (univers public), **score 84/100** (desktop + mobile) : cohérence 19 · pertinence 18 · hiérarchie 13 · parcours 13 · interactions 6 · finitions 8 · responsive/a11y 7.
- **Widget public de réservation** (`/widget/carmelo`) : carte blanche sur photo, résumé à gauche, sélection (personnes, date, créneau) à droite, état `Complet` géré avec repli « Voir le prochain jour ouvert » et transparence « Les places restent à vérifier », lien carte cadeau. **Classe A**, **score 75/90** (desktop uniquement) : cohérence 18 · pertinence 18 · hiérarchie 13 · parcours 12 · interactions 6 · finitions 8. Points de vigilance : message « complet » redondant à gauche/droite, flèche `‹` paraît active, contraste du texte d'aide.
- **Pilote Connect** (`/dashboard/connect/pilot`) : tableau de bord opérateur (`RED`, `2 critères ou plus en échec`, taux hold→confirm, latence p95, fuites de données personnelles, incidents). Utile et honnête, mais c'est un écran **opérateur** dans le dashboard restaurant. **Classe E** (hors périmètre d'audit produit).
- **Segments** (`/dashboard/marketing/segments`) : constructeur complet (nom, combinaison Toutes/Au moins une, conditions champ/opérateur/valeur, prévisualiser, enregistrer ; segments système avec `Recalculer`). Structure lisible, mais non testée en interaction. **Classe C**.
- **Mon abonnement** (`/dashboard/billing`) : récapitulatif de formule, comparatif Essential 199 € / Pro 299 € (formule actuelle) / Multi-site 299 € + 99 €, bascule mensuel/annuel −10 %, note TVA/prorata. Bon exemple de page de tarifs dans l'app. Non testé en interaction. **Classe B**.
- **Qualité des recommandations** (`/dashboard/copilot/quality`) : analyse des recommandations Copilot sur 7/30/90 jours, état vide honnête (« Pas encore de signal à analyser »). Contient un micro-titre `COPILOT` en capitales, probablement dans les exceptions ESLint datées. **Classe C** (évaluation légère).
- **Accueil public Suppernote** : univers éditorial distinct (bleu nuit, serif Fraunces, CTA démo/essai). Hors périmètre de refonte, mais confirme la séparation des univers.

## 5. Incohérences transversales (constats vérifiables)

1. **Actions qui répètent la même tâche** : `Encaisser une carte` (en-tête + bloc dédié) ; `Ajouter une date` en double dans Événements. Les coexistences Connect (`Tester une réservation` / `Modifier mon site`) et Expériences (`Créer une expérience` / `Ajouter une date`) relèvent de tâches indépendantes et sont conformes.
2. **Noms de pages divergents** : `Marketing` vs onglet/nav `Campagnes` ; `Avis clients` vs onglet `Avis` ; `Réservations en ligne` vs onglet/nav `Widget` ; `Page publique` vs onglet `Connect`.
3. **Navigation locale en trois couches** sur certaines pages : section (`SectionTabs`) + onglets de page (`ui/tabs`) + segmenteds locaux (Cartes cadeaux ajoute une rangée supplémentaire) — dépasse la limite de deux niveaux.
4. **États de chargement qui ne se résolvent pas** en local : Salle (`Chargement de la salle…`), Connect (aperçu), éditeur de site. À re-tester sur staging et instrumentaliser.
5. **Données de démo divergentes** : Pilotage (68 couverts, 24 résas) vs Briefing/Réservations (0). Impacte la confiance dans la démo et la lecture de l'audit.
6. **États « condition non remplie » non bloquants** : campagne sur service complet, événement activable sans date, envoi désactivé mais CTA visibles.
7. **Compteurs inexpliqués** : segments Clients (70) vs total (67) ; complétude Connect 50 % vs 6/11.
8. **Vocabulaire hérité/interne** : `SKR-…` dans Cartes cadeaux (identifiant technique à préserver pour le fonctionnement, présentation à faire évoluer pour ne pas exposer l'ancienne marque) ; `KPIs pilote P1` visible dans le dashboard restaurant (à retirer/masquer).
9. **Doublons de composants** : `Card` vs `.suppernote-card` ; `StatusBadge` vs `Badge` ; `GaugeDial` en double ; en-têtes de page et bandes KPI recodés sur chaque écran.

## 6. Les cinq améliorations au meilleur rapport bénéfice / effort

| #   | Amélioration                                                                                                                                                                                                          | Bénéfice                                                       | Effort |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------ |
| 1   | **Fiabiliser les états de chargement** (Salle, aperçu Connect, éditeur) : timeout + `DataFetchError`/retry, message d'état, ne jamais laisser `Chargement…` indéfiniment                                              | confiance immédiate sur les deux écrans les plus « signature » | M      |
| 2   | **Garde-fous de parcours** : bloquer/dévier `Rédiger le message` quand le service est complet ; désactiver `Activer l'événement` sans date/tarif ; afficher la raison à côté du bouton                                | supprime des actions qui mènent à un échec                     | S      |
| 3   | **Hiérarchie des actions et en-tête de page partagé** : une action dominante par tâche, actions importantes indépendantes clairement distinctes, en-tête conforme à l'échelle à deux niveaux (sans migration massive) | cohérence immédiate, lecture plus rapide                       | S–M    |
| 4   | **Appels : recherche, filtres (date/intention/issue), pagination, détail de l'appel**                                                                                                                                 | rend une page de 942 lignes réellement exploitable             | M      |
| 5   | **États vides typés et actionnables + suppression des doublons de navigation** (Campagnes : CTA dans l'état vide ; Cartes cadeaux : une seule paire d'onglets)                                                        | moins de clics perdus, moins de confusion                      | S      |

## 7. Pages à traiter en priorité

1. **Salle + Connect** (fiabilité des états, aperçu) — ce sont les écrans qui portent la promesse.
2. **Campagnes + Nouvelle campagne** (garde-fous, état vide, nommage) — le parcours apprécié du fondateur doit être irréprochable.
3. **Appels + Réservations** (quotidien, volume, données de démo cohérentes).
4. **Paramètres** (dette structurelle : 8 onglets, formulaires, état modifié).
5. **Cartes cadeaux / Packs** (doublons et présentation du préfixe hérité).

## 8. Arbitrages intégrés (prompt maître)

Les points suivants sont tranchés et n'ont plus à être rediscutés ; les appliquer lors des interventions :

1. **`StatusBadge` niveau `action`** : privilégier un contour discret ; les surfaces d'alerte renforcées sont réservées aux situations qui nécessitent réellement une attention particulière. L'implémentation actuelle (aplat `warning`) sera alignée lors d'une intervention dédiée sur le composant, sans migration globale.
2. **Échelle de titres de page** : deux niveaux assumés — pages principales `text-2xl md:text-3xl` (24/30 px), parcours/éditeurs/pages de travail `text-xl md:text-2xl` (20/24 px) ; un seul `h1` par page ; exceptions justifiées conservées.
3. **Navigation locale** : deux niveaux maximum (`SectionTabs` + `ui/tabs`) ; filtres, périodes et catégories = contrôles locaux ; `Cartes cadeaux / Cagnottes` est un contrôle local, pas un onglet de navigation supplémentaire.
4. **Surfaces et rayons** : `Card` privilégié pour les nouvelles surfaces ; pas de migration automatique des `.suppernote-card` ; conserver les rayons de 16 et 12 px.
5. **Mode clair** : même niveau de finition que le sombre (référence artistique) ; corriger `faint-foreground` et les accents champagne, ne pas le traiter comme un confort secondaire.
6. **Libellés internes / hérités** : retirer ou masquer le jargon opérateur (`KPIs pilote P1`) et tout terme technique incompréhensible ; préserver les identifiants techniques nécessaires au fonctionnement (`SKR-…`) et faire évoluer leur présentation si besoin.
7. **États vides** : distinguer première utilisation, absence normale, aucun résultat après filtrage, non configuré, indisponible, erreur de chargement ; adapter message et action à chaque cas.

Restent des chantiers (pas des choix d'identité) : fiabiliser l'aperçu Connect/éditeur et l'état `Chargement de la salle…`, corriger les contrastes du mode clair, nettoyer les doublons de composants et de vocabulaire.

## 9. Limites de cet audit

- Dimension **responsive** non notée pour la majorité des pages (desktop uniquement) ; seuls Pilotage, Campagne, Salle, page publique restaurant et quelques aperçus ont été vus en mobile/iPad.
- **Mode clair** non vérifié au-delà de Pilotage.
- **Clavier / lecteur d'écran** non testés ; seules les intentions d'accessibilité présentes dans le code sont rapportées.
- **États de succès / erreur d'action / permissions / volume** non exécutés.
- **Éditeur de site Connect, aperçu Connect, Salle avec réservations** non observés en fonctionnement complet (limites locales).
- Les pages **Paramètres, Segments, Billing, Qualité Copilot, Fidélité, Relances VIP, Agents IA** n'ont été observées qu'en desktop et sans interaction d'écriture.
- Les pages **admin/opérateur** (`/admin/*`, `/dashboard/admin/*`, `/dashboard/usage`) ne sont pas dans le périmètre de cet audit.
- Les observations de données reflètent le jeu démo local « Carmelo » du 20/12/2026 ; certaines incohérences peuvent être des artefacts de démonstration.
