# 04 — Recommandation

> Synthèse lisible en cinq minutes. Verdict, livrable existant, perte hebdomadaire, premier chantier, première mesure
> non reconstructible, dépendances, arbitrages fondateur. Aucune décision d'architecture n'est actée par cet audit.

## Verdict sur la reconstitution du carnet à une date passée

**Reconstitution exacte non garantie ; reconstruction partielle possible par l'audit, à condition de connaître les limites.**
`Reservation.state` est un état final, sans API `asOf`. L'audit append-only permet de retrouver les transitions d'état
(et donc les réservations confirmées à T), et `reservation_created.metadata.partySize` donne la taille initiale. En revanche :

- la date/heure prévue n'est **pas** dans l'audit de création ; une réservation déplacée vers/depuis vendredi n'est pas
  positionnable à T (seul le chemin MCP/lien personnel écrit `previousStartsAt`) ;
- le chemin legacy d'édition (`ReservationService.update`) n'écrit que des **noms de champs**, jamais l'ancienne valeur
  (`reservation.service.ts:152`) ; une taille passée de 2 à 5 ne laisse pas de « 2 » côté audit legacy ;
- les créations par promotion de liste d'attente et les walk-ins n'ont pas d'audit `reservation_created` ;
- horaires, fermetures et fuseau ne sont pas versionnés : un service passé est résolu avec la configuration actuelle ;
- la durée de rétention réelle de l'audit est inconnue sans base.

Le mini-cas de contrôle (attendu **6**, requête naïve sur l'état courant **5**) ne se reconstruit donc **que** si les traces
sont complètes pour les 3 réservations ; en pratique il manque souvent l'ancienne valeur d'une modification de taille ou
l'ancienne date. **Un instantané minimal par service à échéance fixe suffit** pour le nombre attendu (confirmés / en attente,
couverts, canaux, hash de configuration), sans stocker d'identité client.

## Ce que l'on peut réellement livrer avec l'existant

- **Pilotage / contexte de service** : services résolus (horaires, fermetures, après minuit, DST), indicateurs du service
  (confirmés, encore attendus, installés, en attente, walk-ins), arrivées prévues par fenêtre de 30 min et pic ; exposé par
  `GET /dashboard/service-context` (direction). Les écrans `_pilotage` en cours chez l'agent Pilotage V2 le consomment (WIP non vérifié).
- **Remplissage** : prévision de places vides par service (`fill-forecast`, `fill-suggestions`, `fill-service`) — utilisable pour
  repérer les services faibles, avec les limites connues (découpage 16 h, `Europe/Paris`, historique filtré sur l'état courant, campagnes non exclues).
- **Salle / Copilot** : durée prévue (audits seated→honored, couverture nulle en prod au 10/12), retards annoncés, simulation d'impact,
  plans de récupération audités, télémétrie des recommandations.
- **Clients** : cycle de vie (habitué, à risque, dormant), fiche service (habitué, régime/accessibilité confirmés, occasion, absences),
  préférences confirmées (zone/table/occasion) utilisées par la voix, taille habituelle.
- **Marketing** : rapport de campagne (audience, conversions `RESERVATION_CREATED`/`HONORED`, CA estimé/confirmé), attribution par lien/session,
  témoin de remplissage dans `fill-service` ; no-show global et comparaison SMS ; canaux en volume.
- **Centre de décisions V1** : agrégation lecture seule de 5 sources (appels, réservations, réputation, marketing, salle).

## Ce que l'on perd chaque semaine

1. **Le carnet tel qu'il était à une échéance** : impossible de comparer le « 42 confirmés jeudi 16 h » à un historique fiable ;
   toute décision « lancer une campagne ou attendre » reste une heuristique actuelle (le 34/03 sont biaisés).
2. **La demande non servie** : un client qui demande 20 h 30 sur le widget, le site ou par téléphone et repart sans réserver
   ne laisse aucune trace exploitable (sauf liste d'attente). On perd le créneau, la disponibilité et l'alternative.
3. **Les anciennes valeurs des modifications** : chaque changement de date/taille écrase l'information sans la conserver
   (hors MCP/lien) ; toute courbe de remplissage future sera biaisée si on ne corrige pas.
4. **Les changements d'horaires/fermetures** : un seul JSON courant ; un service passé change de définition quand la config change.
5. **L'issue des offres de liste d'attente** : statut final partiel, aucune trace de l'offre envoyée ni du refus.

## Premier chantier produit recommandé

**« Rythme de remplissage par service » — instantané quotidien + lecture dans Pilotage.** C'est le plus petit chantier qui
démontre une valeur opérationnelle directe : savoir si un service se remplit en retard **par rapport à son propre historique**,
sans promettre une efficacité de campagne.

- **Contenu** : (a) job quotidien qui écrit un agrégat par restaurant / date d'exploitation / service aux échéances fixes
  (ex. J-2 18 h, J-1 16 h, paramétrables) : confirmés, en attente séparé, couverts, comptes par canal, `configHash` ;
  (b) lecture Pilotage : valeur courante vs médiane des services comparables passés (même jour, même service, mêmes horaires/fermetures),
  nb de comparables, min/max, et trois sorties explicites **ATTENDRE / EXAMINER / HISTORIQUE_INSUFFISANT** ;
  (c) mention permanente « preuve de remplissage, pas d'efficacité de campagne ».
- **Ce que ça réutilise** : `service-resolution.ts` (serviceId stable), `restaurant-day.ts`, `service-indicators.ts`, le scheduler
  et le modèle de worker existants ; côté UI, la dimension Pilotage V2 en cours.
- **Effort relatif** : S/M (un agrégat + une requête + une carte) ; **pas de nouvelle architecture**, pas de changement de contrat public.
- **Garde-fous** : pas de données nominatives ; sortie silencieuse quand <4 services comparables ou `configHash` différent ;
  aucune prévision présentée comme une garantie.

**Première mesure non reconstructible à envisager** : cet **instantané par service**. Il ne peut pas être rétro-rempli : chaque
service passé sans lui est perdu. À lancer avant le prochain service si le chantier est validé. La deuxième mesure non
reconstructible est l'événement de **demande non servie** (lacune 2 de `03-HISTORIQUE-A-PRESERVER.md`), mais elle exige un arbitrage
de confidentialité et un consommateur clair.

## Dépendances

- Arbitrage et priorités du **Pilotage V2** (agent concurrent) : ne pas dupliquer la carte ; le socle `service-context` (module non commité,
  modifié pendant l'audit) doit d'abord être stabilisé.
- Correctif d'audit (anciennes valeurs de modification + `reservedAt` à la création) — utile aux courbes fines, **non bloquant**
  pour l'instantané, mais nécessaire pour toute reconstruction par réservation.
- Historique de configuration (horaires/fermetures) pour garantir la comparabilité.
- Décision de rétention (instantanés, demande, offres) et accès direction.
- Les chantiers « capacité cuisine », « confort de salle », « objectif du moment », « équilibre des priorités » attendent des
  **déclarations de la direction** : aucun calcul ne peut les remplacer.
- Point d'attention : le topic outbox `crm` n'a pas de consommateur interne ; ne pas conclure à l'absence de système externe sans confirmation.

## Ce qui doit attendre

- Toute **preuve d'efficacité causale d'une campagne** : volume trop faible (essais créés à la main), pas de plan randomisé généralisé ;
  se limiter à « attribué » et, pour le remplissage, au témoin existant.
- La **demande non servie** tant que la décision de collecte pseudonyme et de rétention n'est pas prise.
- Les **suggestions de capacité humaine / cuisine / zones** tant qu'aucune limite n'est déclarée par le restaurant.
- La **personnalisation du Pilotage** (indicateurs préférés, moments de consultation) : aucune télémétrie ni préférence déclarée aujourd'hui.

## Trois arbitrages pour le fondateur

1. **Lancer le chantier « instantané + rythme de remplissage »** et fixer les échéances (J-2 / J-1 16 h ou autres) ainsi que
   la rétention des instantanés. Sans cela, chaque semaine supplémentaire perd son historique de décision.
2. **Autoriser (ou non) la collecte pseudonyme de la demande non servie** (recherches de disponibilité et refus, session éphémère,
   rétention détail 90 jours / agrégats au-delà) — c'est le seul moyen de mesurer la demande perdue du cas C.
3. **Trancher la promesse commerciale** : « rythme de remplissage » (ce que l'existant peut prouver) ou « efficacité de campagne »
   (qui exige témoin/volume et ne doit pas être promis aujourd'hui).
