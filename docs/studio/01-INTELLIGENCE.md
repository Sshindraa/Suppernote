# 01 · Décider avant de créer

## Trois intentions, trois décisions différentes

| Intention               | Question métier                                                         | Préparation                                         | Observation après service                                                                   |
| ----------------------- | ----------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Remplir un service      | Est-ce inhabituel et réservable maintenant ?                            | Une invitation pour un service précis si utile.     | Couverts effectivement honorés si mesurables, annulations, évolution de la semaine entière. |
| Donner envie de revenir | Les clients concernés ont-ils eu le temps de revenir ?                  | Une nouveauté confirmée pour une audience éligible. | Deuxième visite honorée sur une cohorte ayant le recul nécessaire.                          |
| Annoncer une actualité  | Le restaurateur a-t-il confirmé le fait, la période et la destination ? | Invitation ou support éditorial de la maison.       | Visites suivies, réservations attribuées, retours.                                          |

Implémenter d’abord le premier cas et la demande explicite d’annonce. Le retour client exige une identité fiable et des cohortes comparables. Le garder en scénario de conception tant que ces conditions sont inconnues.

## Ce que décide Suppernote

À chaque évaluation, distinguer la demande explicite d’une suggestion spontanée. Lire les faits avec établissement, date d’exploitation, fuseau, source, heure d’observation et validité. Une donnée absente vaut inconnu. Garder les relevés historiques distincts de l’état actuel.

Ordre de résolution proposé, du plus contraignant au plus souple.

1. **Accès.** Vérifier établissement, rôle et capacité. Un accès refusé ne révèle ni audience ni offre. Ne jamais donner au modèle la décision d’autorisation.
2. **Pertinence actuelle.** Service passé, fermé, complet ou configuration modifiée depuis le relevé pour une invitation datée → RETIRER ou RÉEXAMINER. Conserver le travail déjà fait. Ne jamais déplacer une campagne de date sans accord.
3. **Parcours client.** Vérifier un créneau réellement réservable pour la taille et la période annoncées, puis la destination de réservation. Si le carnet semble libre mais la réservation échoue, proposer de vérifier les disponibilités. Si le contrôle est impossible, le signaler. Ne déduire aucune place de la différence avec une médiane.
4. **Mandat.** Une annonce explicitement demandée peut continuer sans historique. Aucune urgence chiffrée dans ce cas. Pour suggérer spontanément un remplissage, appliquer la politique ci-dessous.
5. **Pression commerciale.** Repérer campagne équivalente, brouillon existant, refus pour cette occurrence et envoi en cours. Reprendre le bon brouillon ou rester silencieux. Réutiliser les exclusions métier et la fréquence du canal. Audience éligible vide → pas d’envoi ou de génération payante pour cet e-mail. Conserver la possibilité d’un support public indépendant demandé par le gérant.
6. **Motif crédible.** Un produit, un événement, un créneau ou un service réel doit justifier le message. Une seule question à la fois si un fait nécessaire manque. Exemple « Les tagliolini à la truffe blanche seront-ils à la carte jeudi soir ? » Réponses « Oui, jeudi soir », « Choisir un autre plat », « Laisser de côté ». Une confirmation ponctuelle ne devient jamais une permanence.
7. **Préparer.** Produire un angle, les sources qui le justifient, le canal disponible et une version sans génération distante. Autoriser une production supplémentaire uniquement après contrôle du coût. Refaire les vérifications à la reprise, au passage en vérification et avant toute exécution ultérieure.

## Politique expérimentale pour le remplissage

Le moteur de mémoire conserve ses définitions. Cette politique appartient au marketing. Les seuils supplémentaires ci-dessous sont proposés pour une simulation à blanc, jamais présentés comme une prévision.

- J−2 et J−1 à 16 h locales, utiliser la même échéance et les comparables du module. À H−2, suspendre toute nouvelle suggestion de campagne de masse. Une demande manuelle reste contrôlée.
- MESURE_MANQUANTE ou HISTORIQUE_INSUFFISANT → silence spontané. CONSTAT_DESCRIPTIF (4 à 7 comparables) → fait consultable uniquement. COMPARAISON_COMPLETE (8) → autoriser l’examen.
- Pour le pilote, déclencher un examen si les confirmés du relevé sont **strictement sous le minimum observé** des huit références, à configuration stable. Règle volontairement prudente et sensible aux valeurs extrêmes. Surveiller les occasions manquées. Ne pas supprimer un point aberrant en silence.
- Si les couverts en attente suffiraient à revenir dans la fourchette, traiter en premier les éventuelles validations humaines éligibles. Une attente d’empreinte ne crée aucune intervention. Ne jamais compter ces couverts comme confirmés.
- Si le carnet actuel est déjà revenu dans la fourchette, retirer le conseil. Cette vérification protège d’un conseil périmé, sans remplacer le relevé historique.
- Une anomalie isolée donne EXAMINER. Une invitation demande aussi une raison commerciale vérifiée, une disponibilité réelle, une audience autorisée et aucune sollicitation équivalente. Un rattrapage tardif régulièrement observé peut justifier ATTENDRE. En l’absence de mesures appariées, ne rien affirmer sur ce rattrapage.
- Pendant le service, garder le travail disponible dans Campagnes. Aucune interruption prioritaire de Pilotage pour du marketing.

## Exemple exécutable sur données de test

Jeudi 10 décembre 2026 au dîner, Europe/Paris. Relevé du mardi 8 à 16 h. Huit valeurs triées de référence en couverts confirmés à J−2, [30, 32, 34, 36, 40, 41, 44, 46]. Médiane 38. Cible 24 confirmés, 2 en attente. Écart de 14 avec la médiane. Le carnet courant reste à 24. Deux places sont réservables ensemble à 19 h 30 dans le scénario. 86 contacts e-mail éligibles après exclusions. Offre du chef confirmée pour le jeudi uniquement.

**Conseil interne** — « Mardi à 16 h, 24 couverts étaient confirmés pour jeudi soir. Les huit jeudis comparables en comptaient entre 30 et 46. » Détail « 2 couverts en attente, exclus du calcul. » Ensuite « Préparer une invitation » si les autres contrôles passent.

**Message client** — « Jeudi soir, les tagliolini à la truffe blanche sont à la carte chez Carmelo. » Aucun chiffre de remplissage ou segment client ne sort du restaurant.

**Contre-exemples** — Si le service passe à complet, retirer l’invitation. Si le restaurant n’a jamais activé la collecte, garder la préparation à la demande. Si le plat n’est plus disponible, supprimer uniquement l’angle correspondant et invalider les supports dépendants.

## Priorités et mémoire des refus

Affichage d’un seul conseil. Préférer une demande explicite en cours, puis une correction indispensable à un brouillon ouvert, puis une occasion datée admissible par échéance. Départager de manière stable par identifiant. Les opérations du service restent prioritaires dans Pilotage.

« Plus tard » reporte jusqu’à la prochaine échéance pertinente, jamais après le service. « Pas pour ce jeudi » ferme cette occurrence. « Éviter les promotions » modifie la règle de maison uniquement après confirmation par une personne autorisée. Un silence ne vaut ni accord ni apprentissage négatif.

Mesurer séparément la pertinence des conseils, le travail économisé, les réservations attribuées et l’effet causal. Le dernier requiert un protocole comparatif adapté et suffisamment de volume. Une salle remplie après un envoi ne démontre rien à elle seule.
