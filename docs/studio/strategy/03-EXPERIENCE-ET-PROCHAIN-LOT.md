# Expérience visible et prochain lot

## 1. Trois invitations, à lire sans nom, logo ni couleur

Seuls des faits confirmés dans la simulation sont utilisés. Les variables `{{...}}` sont remplies par le serveur.

### A (semaine 11, dîner)

**Objet :** Jeudi soir, les tagliolini à la truffe blanche

> Bonjour {{customer.firstName}},
>
> Jeudi soir, les tagliolini à la truffe blanche sont à la carte.
> Si l'envie vous prend d'y goûter, votre table se réserve ici : {{reservationLink}}
>
> À jeudi, peut-être.

Vertical : **Jeudi soir.** / Tagliolini à la truffe blanche. / Réserver votre table

### B (semaine 3, déjeuner)

**Objet :** Ce midi : velouté, tarte, 14,50 €

> Bonjour {{customer.firstName}},
>
> Ce midi : velouté de potimarron, tarte aux poireaux.
> Formule à 14,50 €.
> Réserver : {{reservationLink}}

Vertical : Ce midi / Velouté de potimarron / Tarte aux poireaux / **14,50 €** / Réserver

### C (semaine 3, menu)

**Objet :** Cet automne, le menu en cinq temps

> Bonjour {{customer.firstName}},
>
> Cet automne, notre menu en cinq temps passe par la courge, le chevreuil et le coing.
> Nous le servons au dîner, en semaine comme le samedi.
> Lorsqu'une date vous conviendra, vous pourrez réserver ici : {{reservationLink}}
>
> La direction et le chef

Vertical : Courge. / Chevreuil. / Coing. / Le menu en cinq temps, au dîner / Réserver

Chaque envoi garde le lien de désinscription obligatoire.

**Ce qui les distingue encore.** A tient sur un seul plat et un seul soir, sans prix. B est une ardoise : plats, prix, envoyée le matin pour le midi. C déroule une saison, ne presse pas et ne donne pas de date. Échanger les textes entre les maisons produirait une erreur visible. Limite honnête : sans le nom du plat, A ressemblerait à beaucoup d'annonces. Sa singularité vient du fait confirmé, pas du style.

## 2. Les interactions, sur téléphone

Tout vit dans Campagnes. Le premier écran montre au plus **une** carte, puis la liste existante et le bouton « Nouvelle campagne ». Le détail s'ouvre sur demande.

### Première utilisation

> **Vos campagnes**
> Dites-nous ce que vous voulez faire connaître. Nous préparons le message, vous le relisez avant tout envoi.
> [Nouvelle campagne]

Aucun questionnaire. Une phrase facultative sous le bouton : « Une règle à respecter ? Écrivez-la, nous la retiendrons. »

### Semaine normale avec proposition

> **Jeudi soir, moins de réservations que d'habitude**
> 19 couverts confirmés. D'ordinaire à ce moment : entre 24 et 46.
> Une invitation autour des tagliolini à la truffe blanche.
> [Préparer une invitation] Pas pour ce jeudi
> Pourquoi ce jeudi ?

Sur demande : les huit jeudis comparés, le rattrapage habituel, le nombre de personnes concernées, celles déjà visées par une autre campagne. Après enregistrement : « Brouillon enregistré. Aucun message envoyé. »

### Parcours à corriger

> **Vos clients ne peuvent pas réserver pour le jour même**
> Depuis jeudi dernier, la réservation en ligne demande 24 heures d'avance. Est-ce voulu ?
> [Non, revenir à 30 minutes] [Oui, c'est voulu]

Le changement de réglage n'a lieu qu'après ce choix.

### Correction retenue

> Vous avez retiré la photo de l'ardoise. Voulez-vous envoyer le texte seul les prochaines fois ?
> [Retenir pour les prochaines] Seulement cette fois

Puis : « C'est noté : texte seul. » avec « Modifier ». Si le gérant le dit lui-même (« plus de photo »), la question n'est pas posée.

### Proposition retirée

> **Annonce de jeudi annulée**
> Vous avez indiqué que le parmentier de canard ne sera pas servi. Rien n'a été envoyé.
> [Voir le texte]

### Semaine où rien ne mérite d'être affiché

Aucune carte, aucun « tout va bien », aucune notification. Campagnes affiche la liste et « Nouvelle campagne ». Un lien discret « Voir le jeudi » reste accessible à qui le cherche :

> Jeudi soir : 34 couverts confirmés. Rien à vous proposer.

### Ce que Suppernote retient, sur demande

Une liste courte et datée, avec « Modifier » et « Effacer » sur chaque ligne. Ce n'est ni un réglage technique ni un tableau de bord.

Le convive voit le nom et la voix de la maison. Suppernote ne signe pas les messages.

## 3. Le plus petit lot : l'arbitre du mardi, en lecture seule

**But.** Savoir si Suppernote décide mieux que la liste actuelle des créneaux à remplir, avant d'écrire la moindre interface pour le restaurateur.

**Ce qu'il fait**, pour un établissement et un service choisis, sans rien écrire ni envoyer :

1. rejouer la disponibilité comme un client, avec le délai en ligne (`getAvailability` avec `minLeadTimeMinutes`) ;
2. lire les campagnes programmées ou en brouillon et calculer le chevauchement des audiences ;
3. comparer le relevé aux services équivalents, reconstitués depuis les réservations, avec leur limite affichée ;
4. sortir une seule décision, ses faits, la meilleure option écartée et ce qu'il ignore.

La sortie est un rapport interne. Il n'y a ni nouvelle table, ni fournisseur, ni modèle créatif, ni activation de collecte. Objectifs et consignes de maison sont saisis à la main dans un fichier d'essai.

**Essai proposé.** Trois établissements volontaires, six mardis, soit 18 décisions. Chaque mardi, le gérant ou vous jugez la décision avant de connaître le résultat, en deux minutes au plus. La liste actuelle est notée à côté.

| Critère                                                         | Réussite                                                  | Abandon ou refonte                  |
| --------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------- |
| Décisions jugées justes                                         | Au moins 14 sur 18                                        | 12 ou moins                         |
| Invitation proposée avec réservation cassée ou public déjà visé | Zéro                                                      | Un seul cas non corrigé             |
| Différence utile avec la liste actuelle                         | Au moins 4 décisions différentes et jugées meilleures     | Aucune                              |
| Fausses alertes sur la réservation                              | Une au plus                                               | Plus d'une                          |
| Temps du gérant                                                 | 2 minutes au plus, question moins d'une semaine sur trois | Une question presque chaque semaine |

Entre les deux seuils, on corrige les règles et on recommence sur six semaines. Ces seuils sont des choix de départ, pas des mesures. L'essai juge la qualité de la décision. Il ne mesure aucun effet commercial.

**Hors lot.** Studio visuel, envoi automatique, mémoire persistante, nouvel écran.
