# Suppernote Studio · Mission d’implémentation du lot A

Tu es responsable de livrer une première version locale de Suppernote Studio dans le projet Suppernote. Implémente le moteur de décision, le squelette fonctionnel et l’interface responsive. Va jusqu’à une démonstration que Hamza peut ouvrir et manipuler. Un audit ou un plan seul ne clôture pas la mission.

## 1. Prends connaissance du produit avant de coder

Travaille dans le dépôt Suppernote en respectant AGENTS.md, les consignes de session et les travaux concurrents. Vérifie l’état initial et préserve tout changement déjà présent. Lis les neuf documents du dossier studio-suppernote, du 00 au 08 inclus. La mission 08 et les règles de marque validées s’appliquent à l’ensemble du lot. Consulte les trois captures dans maquettes/. Lis docs/design/07-AGENT-DESIGN-RULES.md et ses références. Observe le parcours Nouvelle campagne actuel sur ordinateur et téléphone. Garde des captures avant.

Utilise les documents 00 et 01 pour les décisions, 02 et 03 pour la maison et les contenus, 04 pour les contrats, 05 pour l’interface, 06 pour la frontière technique, 07 pour les tests et 08 pour le périmètre. Vérifie les chemins, champs et capacités réels dans le code courant. Les documents décrivent aussi des capacités futures. N’invente aucun branchement existant.

Les trois images du dossier ressources-demo/ sont des études graphiques synthétiques destinées à cette démonstration locale. 01 représente un concept d’assiette, 02 une affiche et 04 une gravure. Elles ne prouvent rien sur le restaurant réel. Pour une composition dynamique, utilise une zone sans texte du visuel ou un rendu typographique de repli. Ne superpose jamais un second titre au lettrage existant. Ne reprends jamais un libellé incrusté comme preuve de provenance ou d’ingrédient. N’intègre aucune image de démonstration au produit livré en production.

## 2. Scénario de référence à réussir

Un mardi à 16 h, le gérant de Carmelo consulte le dîner de jeudi. Dans la simulation, 24 couverts sont confirmés, 2 sont en attente et les 8 relevés comparables vont de 30 à 46, avec une médiane de 38. Le gérant découvre pourquoi ce service mérite son attention. Il vérifie la disponibilité de son plat, relit une invitation destinée à 86 contacts éligibles fictifs, change le visuel, corrige une phrase et reprend son brouillon après rechargement. Si le service devient complet pendant la relecture, Suppernote conserve le travail et retire la proposition datée.

Le nombre 14 décrit un écart historique. Ne l’affiche jamais comme un nombre de places disponibles, une perte, une prévision ou une promesse de résultat. La réservation doit rester possible indépendamment du constat. Le gérant peut aussi annoncer une actualité de sa propre initiative sans disposer d’historique.

## 3. Livre trois parties reliées entre elles

### A. Intelligence explicable

- Commence par les tests métier du document 07. Fige l’horloge et utilise les objets d’essai du document 04. Simule les lectures hors du moteur avec des entrées structurées et datées. Réemploie les fonctions pures et les définitions du dépôt lorsqu’elles conviennent.
- Implémente une fonction de décision déterministe. Une entrée produit une décision, un motif, des faits vérifiables, les actions permises et l’échéance éventuelle. Distingue disponibilité inconnue, indisponibilité, erreur et absence de données. Le contrôle des droits précède la construction de tout contenu.
- Calcule les décisions à partir des entrées. Le sélecteur de scénario modifie seulement les faits de test. Il ne doit jamais pouvoir choisir directement le verdict ou le composant final. Vérifie les conflits de priorité des documents 01 et 07.
- Relie le choix au comportement de l’écran. Par exemple, confirmer le plat fait recalculer la décision. Une nouvelle indisponibilité bloque la progression. Un refus pour ce jeudi reste limité à cette occurrence. Aucun modèle génératif n’est requis.

### B. Squelette de création

- Sépare contexte métier, décision, faits de l’offre, identité de maison, contenu révisable, versions des actifs et état présenté au restaurateur. Utilise les conventions TypeScript du projet. Ne crée ni plateforme d’agents ni abstraction générique anticipée.
- Prépare localement une invitation factuelle depuis les données autorisées, avec une composition sans photo. Sépare les faits, la rédaction et la mise en page. Ne déduis aucun prix, ingrédient, témoignage, provenance ou urgence. Préserve les modifications du gérant quand il change de visuel. Si une date change, revalide les éléments dépendants avant de proposer la vérification.
- Montre une préférence appliquée à cette campagne et une préférence explicitement retenue pour la maison. Vérifie avec une deuxième maison fictive que les choix ne se propagent pas entre établissements. Conserve uniquement des données de démonstration, isolées localement, avec reprise et remise à zéro.
- Simule les états de préparation, succès, échec, résultat tardif, double clic et résultat incertain. Un résultat ancien ne remplace jamais une modification récente. L’écran ne reçoit que des états métier et des messages maîtrisés par Suppernote.

### C. Expérience intégrée à Campagnes

- Conserve Objectif → Clients → Message → Vérification. Préserve la campagne texte et les canaux existants. Une proposition de travail au maximum. Aucun nouvel onglet Studio, aucune navigation supplémentaire, aucun chat obligatoire.
- Réutilise les véritables composants du parcours lorsqu’ils peuvent être isolés. Utilise un environnement local de démonstration ou un banc de composants hors des routes de production. Aucun changement de comportement des campagnes réelles. Garde les commandes de simulation hors du parcours du restaurateur.
- À l’étape Message, montre la date, la raison dépliable, le choix créatif et un aperçu client que les corrections mettent immédiatement à jour. Présente une direction recommandée, deux alternatives réellement distinctes si disponibles et un repli texte. E-mail et affiche sont deux aperçus du même contenu. Aucun bouton d’export ou d’envoi factice.
- Sur ordinateur, garde édition et aperçu côte à côte. Sur mobile, maintiens la date, l’aperçu et l’action suivante faciles à retrouver. Sur tablette, choisis la disposition selon la largeur utile. Respecte les tokens et composants Suppernote, les modes clair et sombre, le vouvoiement et les cibles tactiles. Une action principale à chaque étape.
- Parcours complet à vérifier au clavier et au toucher. « Vérifier la campagne » ouvre la relecture, « Enregistrer le brouillon » sauvegarde la version de démonstration et « Reprendre le brouillon » restitue la bonne version. Ne jamais laisser entendre qu’un message est parti.

## 4. Règle de marque et sécurité du lot

Le restaurateur travaille uniquement avec Suppernote. Le convive voit l’identité de sa maison. Aucun nom de fournisseur, prompt, modèle, coût interne, compte tiers, identifiant technique ou erreur brute dans le parcours, même en cas d’incident. Présente les raisons métier, l’origine des visuels, les autorisations nécessaires, tout supplément client éventuel et les conséquences de chaque action. Ne promets pas la fidélité de l’e-mail illustré avant vérification du transport.

Higgsfield reste une cible future. Pour ce lot, zéro requête de génération, aucun SDK fournisseur, aucune clé, aucun transfert de média, aucun envoi ou achat. Aucun accès aux données clients réelles, changement de flag, migration, nouvelle dépendance ou mise en production. Laisse intacts Pilotage, Connect, les composants globaux et les traitements de diffusion. Aucun commit, push ou déploiement.

## 5. Recette et restitution

1. Couvre les 27 cas A à AA du document 07 au niveau approprié. Distingue les tests automatisés, les contrôles visuels, les simulations de contrat et les fonctions futures. Pour une surface absente, contrôle le contrat simulé et indique clairement ce qui reste non vérifié. Ne crée pas une fonction externe pour satisfaire un cas.
2. Vérifie les cinq tailles du document 08 en clair et sombre. Inspecte les captures et corrige les défauts. Teste le clavier, les libellés longs, une sauvegarde échouée, le retour arrière, le rechargement, la récupération après erreur et l’absence de fuite entre maisons. Vérifie que le parcours classique reste utilisable et que la démo ne déclenche aucune requête de production.
3. Lance les vérifications ciblées et les contrôles requis par le dépôt. Décris les échecs et sépare les régressions démontrées des problèmes déjà présents. Documente la réalisation selon les conventions du projet.
4. Donne en premier l’URL locale vérifiée et la commande pour la rouvrir. Si tu as démarré un serveur de démonstration local, laisse-le accessible pour la revue et indique comment l’arrêter. Ajoute trois parcours courts à essayer, les captures avant/après, la matrice des 27 cas, les fichiers modifiés et les limites réelles. Termine par le plus petit lot B à proposer, sans le lancer.

Avance de manière autonome sur toutes les étapes réversibles de ce lot. En cas de blocage sur un service local, poursuis sur le banc isolé et indique précisément les écarts. Ne t’arrête pas à la première passe visuelle.
