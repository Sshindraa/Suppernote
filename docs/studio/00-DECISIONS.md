# Suppernote · Direction de campagne

Dossier de conception proposé à Hamza. Aucun changement de produit, aucune décision de mise en production. Les cas Carmelo sont des simulations. Les seuils de la politique sont des hypothèses à éprouver.

## Décision validée · Une seule marque dans le parcours

Le restaurateur travaille de bout en bout dans Suppernote. Il choisit le résultat souhaité, garde la main sur ce qui engage sa maison et retrouve son travail au même endroit. Les outils de production restent internes. Les communications destinées aux convives reprennent l’identité du restaurant. Cette règle s’applique aussi aux erreurs, notifications, exports et demandes d’aide. Voir le [parcours de marque](05-UX.md) et les [tests de recette](07-RECETTE.md).

## Promesse à tester

« Quand un service mérite votre attention, vous savez pourquoi. Si une invitation a du sens, son texte et son visuel sont déjà préparés pour votre relecture. Vous gardez la main sur ce qui part. »

Le travail invisible commence au choix de la bonne intervention. Une indisponibilité sur mobile justifie de réparer le parcours. La fin d’un produit justifie de retirer un message. Une spécialité confirmée peut mériter une belle invitation même en l’absence de données historiques.

## La première tranche à faire essayer

Un gérant de Carmelo veut faire connaître ses tagliolini du jeudi. À 16 h, en moins d’une minute sur téléphone, il doit pouvoir comprendre la raison du conseil, vérifier ce qui sera réellement proposé, corriger une phrase et retrouver un brouillon. Son associé doit pouvoir comprendre ce qui a été approuvé. Le temps est un objectif de test.

- Porte d’entrée principale dans Campagnes. Un seul sujet recommandé, si justifié. Création libre toujours disponible selon les permissions actuelles.
- Même parcours Objectif → Clients → Message → Vérification. Le travail de création se concentre dans Message. Aucun onglet Studio, aucune galerie de modèles techniques, aucun chat obligatoire.
- Une proposition aboutie, deux alternatives réellement distinctes à la demande. Les variantes locales utilisent les ressources déjà autorisées. Aucun calcul payant au chargement.
- La première version testable fonctionne intégralement sur données fictives. Son dernier geste conserve un brouillon de démonstration. La suite intégrera successivement les vraies lectures, la production graphique, puis le transport de l’e-mail illustré après vérification de bout en bout.
- Un e-mail et son adaptation verticale permettent de juger la cohérence. Aucune automatisation sociale, aucun remplacement des flux SMS, WhatsApp ou de la page Connect.

## Ce qui existe et ce qu’il faut construire

| Appui dans le dépôt                                                                               | Limite vérifiée ou précaution                                                                                                  | Ajout proposé                                                                                                    |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `apps/dashboard/src/app/dashboard/marketing/campaigns/new/page.tsx`, `Message.tsx`, `campaign.ts` | 4 étapes, destinataires éligibles, aperçu texte, sauvegarde. Aucun champ image parmi les paramètres actuels de MessagePreview. | Une composition facultative liée à une version de brouillon. Préserver le parcours texte.                        |
| `apps/api/src/modules/marketing/`                                                                 | Ciblage, permissions, exclusions, préparation, livraison et attribution ont des responsabilités distinctes.                    | Réutiliser leurs contrôles et identifier le rendu réellement envoyé avant toute promesse d’image dans un e-mail. |
| `docs/architecture/service-book-memory.md` et `service-context.md`                                | Collecte des relevés désactivée par défaut. La disponibilité réservable doit être contrôlée séparément.                        | Lecture facultative, décision explicable, jamais de reconstitution de relevés absents.                           |
| `docs/architecture/decision-center.md`                                                            | Les campagnes manuelles READY admissibles sont des suggestions de faible priorité, sans action d’envoi.                        | Laisser ce contrat intact. Évaluer plus tard la reprise d’une proposition depuis Pilotage sans doublon.          |
| Connect et galerie du restaurant                                                                  | Une image publiée sur le site ne prouve ni le droit d’édition externe ni la disponibilité du plat.                             | Sélection autorisée, usages par support et référence source.                                                     |
| Higgsfield API                                                                                    | Génération et édition asynchrones documentées. Aucun accès de production vérifié ici.                                          | Uniquement à la demande, après qualification des droits, coûts, formats et qualité.                              |

## Ordre de travail

1. [Intelligence métier](01-INTELLIGENCE.md) et [mémoire de maison](02-MAISON.md).
2. [Consignes de création](03-REDACTION-ET-IMAGE.md) et [squelette technique](04-CONTRATS.md).
3. [Parcours desktop et mobile](05-UX.md), [qualification Higgsfield](06-HIGGSFIELD.md).
4. [Cas de recette](07-RECETTE.md), puis [mission du premier lot](08-PROMPT-AGENT.md).

Ces documents constituent des règles de conception versionnables. Utiliser uniquement les consignes utiles à la tâche du modèle. Les autorisations, validations, budgets et transitions doivent être exécutés par le serveur. Charger un dossier de Markdown dans un modèle ne suffit pas à les appliquer.
