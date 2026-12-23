# 06 · Higgsfield comme atelier de production

## Ce qui est vérifié

L’[API Higgsfield](https://docs.higgsfield.ai/docs) documente une requête asynchrone par modèle, un identifiant de requête, un suivi de statut et des webhooks. Les sorties sont disponibles au moins sept jours selon cette documentation. Prévoir une copie dans le stockage autorisé du produit pour un support durable. Cette durée annoncée ne garantit aucun délai de suppression des données chez le fournisseur.

[Marketing Studio Image](https://open.higgsfield.ai/models/marketing-studio/image/playground) décrit la création et l’édition à partir de texte ou d’images. La [grille de prix API](https://open.higgsfield.ai/pricing) et la [FAQ](https://docs.higgsfield.ai/docs/help/faq) doivent être vérifiées pour le modèle, le compte et le format qualifiés. Le connecteur de travail de l’équipe, l’abonnement grand public et l’API de Suppernote sont des contextes distincts. Aucune hypothèse de génération illimitée.

## Critère de choix du fournisseur

Avant le pilote commercial, vérifier que les conditions de l’offre API autorisent le parcours sous marque Suppernote, la distribution aux restaurants et les usages prévus. Examiner les éventuelles obligations d’attribution et de provenance. Si un format impose une marque tierce incompatible, écarter ce format ou négocier une offre adaptée. Ne retirer aucun filigrane ou marquage obligatoire. Si le service est indisponible, maintenir le parcours local sans basculer les médias vers un prestataire non autorisé.

## Choix de production

| Besoin               | Premier traitement                                           | Quand utiliser Higgsfield                                                                         |
| -------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Plat réel            | Conserver l’original, ajustements non génératifs réversibles | Créer un décor séparé uniquement si la zone produit est conservée et si les droits le permettent. |
| Affiche d’une soirée | Composition typographique et motif existant                  | Générer un nouveau motif illustré sans texte si nécessaire.                                       |
| Portrait, lieu       | Photo réelle autorisée, sinon composition sans personne      | Aucun faux portrait du chef ou de la salle.                                                       |
| Autre format         | Recomposer localement en protégeant les zones utiles         | Si impossible, proposer une composition alternative avant de demander une nouvelle image.         |
| Prix, message, date  | Mettre à jour les calques concernés                          | Aucun appel image.                                                                                |

Le modèle distant ne garantit pas la fidélité exacte du plat. Si une transformation générative du plat est indispensable à l’idée, écarter cette idée de la V1. Pour le premier pilote fournisseur, comparer une illustration créée depuis du texte et une composition avec original protégé. Ne sélectionner un modèle qu’après vérification de son schéma public, de ses formats et des droits de l’offre professionnelle.

## Chemin de production futur

1. Vérifier la permission, la finalité du transfert, les droits sur chaque ressource, la taille et la validité du fichier. Retirer les métadonnées inutiles. Ne jamais transmettre de données CRM ni de photo non autorisée. Garder les secrets exclusivement côté serveur.
2. Produire un plan avec paramètres explicites, référence de tarif datée et limite de dépense. Interdire un envoi si l’estimation majorée est inconnue ou si l’enveloppe est dépassée. Le bouton doit indiquer toute déduction de quota ou facturation client avant accord.
3. Enregistrer et réserver atomiquement le montant pour une intention unique par restaurant, version du brief, actifs, modèle, format et tentative autorisée. Un double clic ou un redémarrage ne crée pas une nouvelle intention.
4. Utiliser le mécanisme de tâches existant si adapté. Soumettre une fois puis conserver le request_id. Pour un premier essai, préférer le suivi de statut borné. En cas de retour réseau perdu après soumission, placer en état inconnu, conserver la réservation et réconcilier avant toute nouvelle dépense. Ne pas supposer que le fournisseur déduplique.
5. Contrôler le fichier retourné, l’établissement, les versions et les droits en cours. Si le texte a évolué, ne pas écraser le brouillon. Une réponse tardive rejoint les versions candidates uniquement si elle reste admissible. Aucun fichier distant ne devient automatiquement un actif approuvé.
6. Rapprocher coût réservé et coût constaté. Compter aussi les créations techniques réussies que le gérant refuse. Réutiliser la dernière version recevable en cas de panne. Historiser la provenance et le statut, sans contenu privé ni URL d’accès dans les journaux.

## Coût à mesurer pendant l’essai

Coût par création retenue = dépenses image de toutes les tentatives de la cohorte ÷ nombre de créations distinctes retenues. Si aucune n’est retenue, afficher le montant dépensé et zéro adoption, sans quotient. Compter séparément déclinaisons, stockage, texte, contrôle humain, temps d’attente et coût d’exploitation.

Test de sensibilité, hors taxes, valeurs fictives en dollars. Pour 12 briefs, 2 essais par brief et 4 corrections génératives, on obtient 28 sorties facturées. Avec un prix moyen hypothétique de 0,10 USD, cela donne 2,80 USD. À 0,40 USD, cela donne 11,20 USD. Si 8 propositions sont retenues, le coût image par proposition retenue passe de 0,35 à 1,40 USD. Ces hypothèses ne constituent ni un devis Higgsfield ni un plafond client. Abandonner l’ancienne estimation OpenAI comme référence budgétaire pour cette intégration.

## Conditions d’un pilote externe

Vérifier conditions commerciales et usage pour le compte de restaurants tiers, traitement et suppression des médias, autorisations, modèles réellement ouverts au compte API, visibilité des coûts, récupération de statut et conservation des sorties. Faire approuver un budget d’essai et les actifs avant tout transfert. Commencer par un motif sans référence client. Aucune génération ni mise en ligne n’est requise pour le squelette UX.
