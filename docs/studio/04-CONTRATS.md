# 04 · Squelette fonctionnel et technique

Les noms et objets ci-dessous décrivent des contrats internes proposés. Aucun endpoint, statut Prisma, worker ou flag nouveau n’est présenté comme existant. Commencer par des fonctions pures et des échantillons locaux.

## Circuit d’une proposition

1. **Lire.** L’API assemble un contexte daté à partir du restaurant autorisé côté serveur. Les services existants restent la référence pour les horaires, le carnet, l’audience et les exclusions. Traiter un refus ou une lecture indisponible avant de construire une consigne.
2. **Arbitrer.** Une fonction déterministe reçoit ce contexte et l’intention. Elle renvoie une seule décision, ses preuves et les actions permises. Elle ne modifie aucun état externe. Une même entrée donne la même décision.
3. **Composer.** Un plan réduit aux faits autorisés produit un texte et une composition avec les ressources déjà prêtes. Les préférences du restaurant ordonnent les options autorisées. Le rendu peut fonctionner sans modèle génératif.
4. **Produire sur demande.** Une nouvelle illustration passe par la frontière fournisseur décrite dans le document 06. Seule la tâche d’image prend cette voie.
5. **Vérifier et conserver.** Lier l’aperçu au texte et aux versions des actifs réellement utilisables. Revalider les faits et la date. La sauvegarde du brouillon, l’approbation humaine et l’envoi sont des décisions différentes.
6. **Observer.** Utiliser les rapports existants par campagne quand le canal le permet. Mesurer aussi le travail humain et les refus. Enregistrer des événements minimaux, sans texte libre client ni média.

## Échantillon de contexte fictif

```json
{
  "scope": "demo-carmelo",
  "intent": "FILL_SERVICE",
  "origin": "PROACTIVE",
  "asOf": "2026-12-08T16:05:00+01:00",
  "service": {
    "id": "svc:2026-12-10:1",
    "timezone": "Europe/Paris",
    "startsAt": "2026-12-10T19:00:00+01:00",
    "endsAt": "2026-12-10T23:00:00+01:00",
    "currentConfirmed": 24,
    "bookableForTwo": true,
    "bookingLinkVerified": true,
    "configurationChanged": false
  },
  "evidence": {
    "ref": "book-01",
    "checkpoint": "J_MINUS_2",
    "status": "COMPARAISON_COMPLETE",
    "observedAt": "2026-12-08T16:00:00+01:00",
    "confirmed": 24,
    "pending": 2,
    "comparableConfirmed": [30, 32, 34, 36, 40, 41, 44, 46]
  },
  "offer": {
    "ref": "chef-01",
    "title": "Tagliolini à la truffe blanche",
    "confirmedFor": "svc:2026-12-10:1",
    "validUntil": "2026-12-10T23:00:00+01:00"
  },
  "audience": { "channel": "EMAIL", "eligibleCount": 86, "version": 4 },
  "policy": {
    "canPrepare": true,
    "frequencyAllowed": true,
    "hasEquivalent": false,
    "dismissed": false
  },
  "houseVersion": 3,
  "creativeVersion": 1
}
```

Le résultat métier attendu est PREPARER avec la raison SOUS_FOURCHETTE et les références book-01 et chef-01. Toute propriété requise absente bloque la décision qui en dépend. Ne jamais fabriquer une valeur par défaut favorable. La sélection des destinataires demeure hors de cet objet.

## Contrat de décision proposé

| État interne | Effet UI                                                    | Ce qui reste interdit                       |
| ------------ | ----------------------------------------------------------- | ------------------------------------------- |
| SILENCE      | Laisser la création manuelle disponible selon le rôle       | Suggestion proactive et achat               |
| ATTENDRE     | Afficher la raison seulement si le gérant consulte le sujet | Nouvelle relance automatique                |
| EXAMINER     | Donner le constat ou la vérification à effectuer            | Invitation anticipée                        |
| QUESTION     | Demander un fait précis                                     | Publication et création payante dépendantes |
| REPRENDRE    | Rouvrir le travail sur la même occurrence                   | Seconde campagne identique                  |
| PREPARER     | Afficher la composition ou l’éditeur                        | Achat automatique, envoi implicite          |
| RETIRER      | Geler l’invitation devenue inadaptée et garder le contenu   | Réutilisation de la date invalide           |

Conserver des champs distincts pour le motif, les références d’observation, la prochaine réévaluation, les actions autorisées et l’expiration. Les erreurs de lecture, d’accès et de stockage restent des erreurs explicites, jamais converties en SILENCE.

## Versions et dépendances

| Changement                     | Réutiliser                        | Refaire                                                                  |
| ------------------------------ | --------------------------------- | ------------------------------------------------------------------------ |
| Objet de l’e-mail              | Image, recadrage, choix du public | Aperçu et relecture texte                                                |
| Logo ou typographie            | Illustration sans texte           | Support composé et relecture visuelle                                    |
| Date                           | Motif compatible, style choisi    | Offre, horaire, disponibilité, audience, destination, texte, approbation |
| Plat                           | Identité et format                | Confirmation, photo, copie, composition et approbation                   |
| Audience ou règles d’exclusion | Image et texte encore appropriés  | Décompte, contrôles et récapitulatif                                     |
| Retrait de droit               | Éléments indépendants             | Invalider tous les dérivés concernés, y compris les tâches tardives      |

Au premier lot, conserver uniquement un état en mémoire et simuler le brouillon. Pour la persistance future, auditer le schéma de campagne et les actifs existants avant de proposer une extension additive. Sauvegarder la révision relue et vérifier qu’elle correspond encore à celle du serveur. En cas de conflit, conserver la proposition locale et proposer de revoir les différences. Aucune écriture silencieuse sur une campagne déjà programmée.

## Contrat de présentation interne à Suppernote

Séparer l’état métier de la tâche technique. Prévoir une projection dédiée à l’écran, fondée sur une liste de champs autorisés. Exemple fictif pour un visuel en attente.

```json
{
  "creativeId": "demo-illustration-01",
  "state": "PREPARING",
  "canEditText": true,
  "canRequestAnother": false,
  "currentAssetId": "demo-approved-01",
  "supportRef": "demo-assistance-01"
}
```

Le client traduit les états connus en messages Suppernote selon le document 05. Un état inconnu donne une explication neutre et une voie de récupération. Ne jamais afficher une exception brute. Garder une référence d’assistance opaque distincte de l’identifiant du prestataire.

La réponse du fournisseur, les URL temporaires distantes, les noms de modèles, les consignes, les paramètres, les coûts internes et les identifiants de requête restent côté serveur. Les exclure également des contenus accessibles, événements d’interface, notifications et pièces jointes. Fournir uniquement des actifs autorisés via les mécanismes de diffusion maîtrisés par Suppernote. Conserver les données de provenance nécessaires. Un incident interne ne doit pas devenir un supplément facturé au restaurant.

## Frontières à protéger

- Le modèle texte reçoit uniquement vocabulaire, faits publics confirmés, support, longueur et interdits. Le modèle d’image reçoit motif, contraintes visuelles et médias spécifiquement autorisés. Le système de ciblage demeure seul détenteur des destinataires.
- Les objets envoyés par le navigateur ne font foi ni pour les droits, ni pour le prix, ni pour les permissions, ni pour la disponibilité. Vérifier les identifiants dans le périmètre du compte connecté.
- Le SMS reste textuel. Pour l’e-mail, un aperçu illustré expérimental doit rester explicitement indicatif tant que rendu, transport, accessibilité des fichiers et affichage réel n’ont pas été validés. En cas de repli sur le texte, montrer le résultat et demander une nouvelle relecture.
- Une image générée, retenue ou exportée ne crée aucune campagne READY. Conserver les états et les garde-fous du produit actuel. N’ajouter aucune action à Companion ou au centre de décisions dans ce premier lot.
