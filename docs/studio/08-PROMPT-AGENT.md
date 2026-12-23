# Mission à transmettre · Lot A, intelligence et parcours sur données fictives

Tu interviens dans le dépôt Suppernote. Lis AGENTS.md et applique la procédure du dépôt, puis lis les documents 00 à 07 du présent dossier. Les choix sont des hypothèses produit à éprouver. Respecte les travaux concurrents. Aucun déploiement, achat, transfert de média, envoi client, migration ou modification de flag pour ce lot.

## Objectif

Faire essayer à un restaurateur le parcours complet d’une proposition de campagne datée depuis l’explication de son opportunité jusqu’à un brouillon simulé. Le restaurateur ne doit ni écrire un prompt, ni choisir un modèle, ni parcourir un nouvel espace. Préserver la création texte actuelle. Higgsfield est le fournisseur envisagé pour le lot de production ultérieur.

## Décision validée par Hamza · Expérience exclusivement Suppernote

Applique cette règle dès les fixtures. Dans le parcours du restaurateur, Suppernote reste l’unique interlocuteur, y compris pendant une attente ou une erreur. Ne montre aucun nom de fournisseur, compte externe, modèle, prompt, crédit technique, lien de console, identifiant de tâche ou message d’erreur brut. Préserve l’identité du restaurant dans l’invitation client. Les faits qui justifient le conseil, l’origine du visuel, les autorisations, les coûts pour le client et les conséquences de ses actions restent compréhensibles.

Utilise le contrat de présentation du document 04 et les exemples du document 05. Vérifie les scénarios W à AA du document 07 avec des fournisseurs simulés. Joins au rapport une preuve de l’état d’attente et de l’état d’échec avec récupération. Aucun branchement réel au premier lot.

## Avant d’implémenter

1. Vérifie le code courant et observe la page actuelle dans le navigateur avec le parcours réel de démonstration. Respecte la lecture et les questions de docs/design/07-AGENT-DESIGN-RULES.md. Conserve une capture avant, y compris sur téléphone.
2. Localise les sources réelles pour date, disponibilité, audience, pression commerciale, consentements, droits sur les médias et rendu du message. Distingue dans une courte matrice « vérifié », « absent », « à qualifier ». N’active jamais la collecte de mémoire. Vérifie en particulier si l’e-mail sortant accepte effectivement un média et si l’aperçu correspond au transport.
3. Choisis le mécanisme de démonstration locale déjà disponible le plus simple. À défaut, utilise une page de prévisualisation hors des routes livrées ou un banc de composants isolé. Aucun faux contenu ou accès de test en production.

## Ce que tu dois réaliser dans ce premier lot

- Une politique explicable, pure, sans LLM, alimentée par les fixtures du document 04. Écris d’abord les cas du document 07 relatifs à la décision. Horloge injectable, contrôles d’accès et données manquantes explicites. Aucune logique commerciale de production dupliquée.
- Une démo interactive locale qui réemploie le langage de Nouvelle campagne et concentre la nouveauté sur Message puis Vérification. Reprendre le vrai composant si cela reste isolé. Trois scénarios indispensables, offre confirmée, confirmation du plat manquante et service devenu complet. Ajouter le cas sans mémoire et l’absence de photo.
- Une composition locale sans génération, une version sans image et un aperçu client lisible avec et sans images. Garder les corrections quand le visuel change. Ne jamais présenter les images d’étude comme des plats réellement servis. Utiliser des exemples autorisés exclusivement en local.
- Tester la transition « Vérifier la campagne » puis « Enregistrer le brouillon » dans le périmètre de démonstration avec un statut explicite et une reprise locale. Aucun CTA factice de publication. Les interactions de simulation restent en dehors de l’interface destinée au restaurateur.
- Utiliser uniquement des doubles de test pour les décisions coûteuses ou réseau. Ne pas intégrer le SDK Higgsfield, créer une nouvelle file de tâches, imposer une base de données ou ajouter des dépendances pour ce lot. Ne pas modifier Pilotage, Connect, les envois ni les composants globaux.

## Preuves attendues

Vérifier 1440 × 900, 1280 × 800, 820 × 1180, 390 × 844 et 375 × 812, clair et sombre, clavier, focus, textes longs et retour après erreur. Montrer le parcours normal et les trois principaux contre-exemples. Exécuter les vérifications ciblées et celles exigées par le dépôt, distinguer les défauts préexistants. Prouver qu’aucun appel fournisseur ni envoi n’a eu lieu. Documenter les limites et les fichiers touchés.

Rends un rapport concis avec les captures avant/après, les cas passés et non testés, les risques liés au transport e-mail, les décisions restant à prendre et le plus petit lot B qui permettrait une lecture réelle. Arrête-toi à la démonstration locale. Ne considère jamais ce lot comme une autorisation de génération réelle ou de mise en production.
