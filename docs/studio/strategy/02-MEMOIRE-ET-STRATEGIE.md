# Mémoire de maison et arbitrage

Lecture du code local au 22 décembre 2026 (branche `wip/connect-19-12`, avec des travaux non enregistrés d'autres agents). Aucun test ni serveur n'a été lancé. Seul le moteur de démonstration a été rejoué, sur des copies hors du dépôt.

## 1. Ce qui existe vraiment

| Capacité                                                                                           | État                                  | Preuve                                                                                                                     | Limite à connaître                                                                                        |
| -------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Créer, programmer, envoyer, annuler une campagne                                                   | Exploitable, envois coupés par défaut | `apps/api/src/modules/marketing/marketing-campaign.service.ts`, `marketing-campaign.worker.ts` (`MARKETING_SENDS_ENABLED`) | Une campagne programmée ne se modifie pas. Texte seul, pas d'image                                        |
| Consentement, exclusions, désinscription                                                           | Exploitable                           | `buildAudience`, `marketing-permission.service.ts`, `marketing-opt-out.service.ts`                                         | Aucun contrôle des audiences des autres campagnes                                                         |
| Fréquence                                                                                          | Exploitable, très étroite             | `MAX_SENDS_PER_FREQUENCY_WINDOW = 3`                                                                                       | Par contact, par canal et **par jour**. Aucune règle par semaine ou par maison                            |
| Créneaux à remplir                                                                                 | Exploitable                           | `fill-suggestions.service.ts`, `fill-forecast.ts`                                                                          | Sous 4 services d'historique, toutes les places libres sont comptées vides. Ni fêtes ni saison            |
| Choix des destinataires d'un créneau                                                               | Exploitable                           | `fill-targeting.ts`, `fill-service.service.ts`                                                                             | Probabilités posées à la main. Groupe témoin à partir de 20 contacts                                      |
| Arrêt si le service est complet                                                                    | Exploitable                           | `marketing-campaign.worker.ts` (`TARGET_SERVICE_FULL`)                                                                     | Rien n'arrête une campagne quand un plat ou un prix devient faux                                          |
| Disponibilité comme un client                                                                      | Exploitable en partie                 | `floor-plan/availability-capacity-aware.service.ts` (`getAvailability`, `minLeadTimeMinutes`), `connect/connect.routes.ts` | La suggestion de créneau ne transmet pas le délai en ligne : elle ne verrait pas le blocage de la Cantine |
| Intégration sur le site                                                                            | Exploitable                           | `connect/embed-check` (`inspectWebsite`)                                                                                   | Vérifie la présence, pas une réservation de bout en bout. Une demande refusée n'est pas enregistrée       |
| Relevés J−2, J−1, H−2                                                                              | Dépend d'une collecte                 | `apps/api/src/modules/service-book-memory/`, `docs/architecture/service-book-memory.md`                                    | Désactivée, migration non appliquée, aucune route publique, aucun rattrapage du passé                     |
| Comparables reconstitués depuis les réservations                                                   | Exploitable en approximation          | `loadForecastHistory` (12 semaines, `createdAt`)                                                                           | Les annulations postérieures ne sont pas reconstituées : le J−2 passé est sous-estimé                     |
| Fiches clients, préférences                                                                        | Exploitable, au niveau du client      | `customers/customer-lifecycle.ts`, modèle `CustomerPreference`                                                             | Aucune mémoire ni objectif **de l'établissement**                                                         |
| Faits de maison                                                                                    | Exploitable en partie                 | champs `Restaurant` (horaires, fermetures, `practicalInfo`), `packages/shared/src/connect-site.ts`                         | Carte et photos sans date de validité ni droits                                                           |
| Attribution                                                                                        | Exploitable                           | `marketing-attribution.service.ts`, `marketing-report.service.ts`                                                          | Réservations seulement, pas les bons cadeaux                                                              |
| Centre de décisions                                                                                | Exploitable en lecture                | `apps/api/src/modules/decisions/`, `docs/architecture/decision-center.md`                                                  | N'intègre pas les créneaux à remplir, pas d'historique des refus                                          |
| Studio (états, contenu, visuels)                                                                   | **Démo seulement**                    | `apps/dashboard/src/features/studio/` (`decideStudio`, `buildCreativePlan`, `demo-store.ts`), `app/dashboard/studio-demo/` | Données figées, mémoire dans le navigateur, fournisseur créatif simulé                                    |
| Mémoire de maison, chevauchement, fréquence de maison, retrait sur fait périmé, droits des visuels | **À construire**                      | aucun module                                                                                                               |                                                                                                           |

Écarts observés dans la démo : la variante Cantine reste à 19 h alors que son texte parle du midi ; la question générée pour elle est incorrecte (« Les soupe du jour seront-ils à la carte ce jeudi soir ? ») ; aucune maison gastronomique.

## 2. Ce que Suppernote doit apprendre de chaque établissement

Quatre natures, jamais mélangées : **fait temporaire** (vrai pour une date), **consigne durable** (jusqu'à correction), **objectif à échéance**, **observation incertaine** (ne devient jamais une consigne seule).

| Connaissance                                        | Nature               | Source                         | Portée                         | Date et validité                       | Confirme       | Corriger ou effacer                     | Décision influencée        |
| --------------------------------------------------- | -------------------- | ------------------------------ | ------------------------------ | -------------------------------------- | -------------- | --------------------------------------- | -------------------------- |
| Horaires, fermetures, capacité                      | Fait                 | Réglages                       | Établissement                  | Version courante                       | Direction      | Dans les réglages                       | Rien à proposer, retrait   |
| Délai de réservation en ligne                       | Consigne             | Réglages                       | Établissement                  | Daté à chaque changement               | Direction      | Dans les réglages                       | Corriger ou attendre       |
| Plat, prix, formule                                 | Fait temporaire      | Message du gérant, carte       | Un service ou une période      | Expire après le service                | Gérant ou chef | « Ce n'est plus à la carte »            | Préparer, retirer          |
| Fréquence maximale de sollicitation                 | Consigne             | Phrase du gérant               | Établissement                  | Jusqu'à correction                     | Direction      | Carte « Ce que Suppernote retient »     | Silence                    |
| Interdits (remise, image synthétique, mot à éviter) | Consigne             | Phrase ou correction explicite | Établissement, support précisé | Idem                                   | Direction      | Idem                                    | Contenu                    |
| Objectif (rendez-vous du jeudi, bons cadeaux)       | Objectif             | Demande du gérant              | Établissement                  | Échéance obligatoire                   | Direction      | Fermeture à l'échéance                  | Choix du sujet             |
| Photo et droit d'usage                              | Fait                 | Dépôt par le gérant            | Fichier et support             | Date du dépôt, retrait possible        | Gérant         | Effacement du droit                     | Visuel ou texte seul       |
| Heure habituelle de réservation d'un service        | Observation          | `createdAt` des réservations   | Établissement et jour          | Recalculée, fenêtre de 12 semaines     | Personne       | Disparaît avec les données              | Moment et test du parcours |
| Rattrapage J−2 → H−2                                | Observation          | Relevés                        | Jour et service                | 8 valeurs appariées                    | Personne       | Idem                                    | Attendre                   |
| Résultat d'une invitation                           | Observation          | Attribution                    | Campagne                       | Daté                                   | Personne       | Conservé comme fait, sans règle déduite | Aucune à lui seul          |
| « Ils décident le matin »                           | Observation déclarée | Gérant                         | Établissement                  | Datée, à vérifier par les réservations | Gérant         | Remplacée                               | Heure d'envoi              |

### Règles d'écriture

1. Retenir seulement ce qui est dit (« Retenir pour les prochaines ») ou réglé. Un choix unique n'est pas un goût.
2. Un silence, un refus « Pas pour ce jeudi » ou un envoi non ouvert ne créent aucune consigne.
3. Une correction de prix corrige l'offre. Elle ne dit rien du style.
4. Une nouvelle consigne remplace l'ancienne, avec sa date. Effacer retire la valeur, pas seulement son affichage.
5. Tout est rattaché à un `restaurantId`. Deux maisons d'un même groupe ne partagent rien.
6. Une consigne sans échéance connue est relue quand elle bloque une proposition, jamais dans un questionnaire périodique.

## 3. Arbitrer la semaine

Une seule proposition prioritaire, dans cet ordre : parcours cassé, travail à retirer, brouillon à reprendre, demande du gérant, occasion datée. La création libre reste toujours ouverte selon les droits. Les douze règles détaillées sont dans la simulation.

Trois points appris par la simulation :

- **Le minimum strict est fragile.** La seule semaine à 24 de Carmelo fait passer le bas de la fourchette de 30 à 24. Les comparables contiennent aussi des semaines avec campagne ou avant des fêtes. Il faut les marquer et les montrer, pas les supprimer en silence.
- **Le parcours passe avant la demande.** Une invitation qui mène à un refus de réservation abîme la relation. Ce contrôle ne demande aucun historique.
- **Le rattrapage évite de fausses alertes.** La Cantine paraît vide tous les mardis et se remplit le jeudi matin.

## 4. Qui décide quoi

| Règles déterministes                                                                                                       | Jugement créatif (modèle)                                                     | Gérant                                                                   |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Droits, consentements, exclusions, fréquence, chevauchement, disponibilité, fraîcheur des faits, états de campagne, seuils | Angle, formulation, rythme, adaptation verticale, à partir de faits confirmés | Offre, objectif, limites, droits des visuels, validation de chaque envoi |

Le modèle créatif reçoit des faits de maison et des consignes. Il ne reçoit **aucune donnée individuelle de client** : ni nom, ni adresse, ni historique de visite, ni segment nominatif. Les variables comme le prénom sont remplies après, par le serveur. Il ne choisit ni le public, ni le moment, ni l'envoi.

## 5. Mesurer sans se raconter d'histoires

| Terme                 | Signifie                                                                        | Ne signifie pas                              |
| --------------------- | ------------------------------------------------------------------------------- | -------------------------------------------- |
| Réservation attribuée | Faite après un clic sur le lien du message                                      | Qu'elle n'aurait pas eu lieu sans le message |
| Visite honorée        | Le client est venu                                                              | Un paiement connu                            |
| CA estimé             | Montant confirmé, sinon estimé (`docs/architecture/indicator-dictionary.md`)    | Un encaissement                              |
| Encaissement          | Paiement enregistré                                                             | Un gain net                                  |
| Effet causal          | Écart mesuré avec un groupe témoin, `proven` dans `marketing-report.service.ts` | Ce qu'un total ou une attribution suggère    |

Sur de petites maisons, l'effet causal restera le plus souvent non démontré. Le produit doit pouvoir le dire.

## 6. Cas de test

| #   | Situation                                                 | Attendu                                                                   |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------------- |
| T1  | Aucun historique, aucune demande                          | Silence, même si la salle paraît vide                                     |
| T2  | Aucun historique, demande avec offre confirmée            | Brouillon                                                                 |
| T3  | 4 à 7 comparables sous le minimum                         | Consultable, sans proposition                                             |
| T4  | 8 comparables, relevé égal au minimum                     | Silence                                                                   |
| T5  | Sous le minimum, attentes qui couvrent l'écart            | Attendre                                                                  |
| T6  | Sous le minimum, rattrapage qui couvre l'écart            | Attendre                                                                  |
| T7  | Client fictif refusé à l'heure habituelle                 | Corriger, aucune invitation                                               |
| T8  | 61 contacts sur 86 déjà programmés, reliquat sans habitué | Aucune invitation                                                         |
| T9  | Chevauchement impossible à calculer                       | Aucune préparation, fait signalé                                          |
| T10 | Plat retiré avant l'heure d'envoi                         | Campagne annulée, rien ne part                                            |
| T11 | Prix corrigé                                              | Offre mise à jour, aucune préférence créée                                |
| T12 | Préférence « photo d'ardoise » puis « texte seul »        | Seule la dernière s'applique                                              |
| T13 | Objectif expiré                                           | Plus aucune influence                                                     |
| T14 | Photo sans droit confirmé                                 | Texte seul                                                                |
| T15 | « Pas pour ce jeudi »                                     | Aucune consigne durable                                                   |
| T16 | Noms des restaurants échangés                             | Décisions identiques                                                      |
| T17 | Deux établissements d'un groupe                           | Aucune lecture croisée                                                    |
| T18 | Utilisateur sans rôle de direction                        | Ni proposition ni données, comme `restaurants/role-policy.ts` aujourd'hui |
| T19 | Proposition préparée, service devenu complet              | « Ce jeudi soir est complet. Votre texte est conservé. »                  |

Les cas A à AA de `docs/studio/07-RECETTE.md` restent valables. Ceux-ci les complètent.
