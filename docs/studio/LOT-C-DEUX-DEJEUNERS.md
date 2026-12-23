# Lot C : du premier au deuxième déjeuner

> Démonstration locale. Maisons, menus, prix, contacts et dates fictifs. Aucun envoi, aucun appel
> fournisseur. Rien ici ne prouve un gain de temps chez un restaurateur ni un effet commercial.

## Rejouer

```sh
pnpm --filter @suppernote/dashboard dev
```

Ouvrir `http://localhost:3000/dashboard/studio-demo`, puis « Banc de démonstration ».

| Scénario                                           | Ce qu'il montre                                      |
| -------------------------------------------------- | ---------------------------------------------------- |
| Midi · jeudi 10 décembre                           | Première invitation, formule à 14,50 €               |
| Midi · jeudi 17 décembre                           | Deuxième semaine, formule à 16 €                     |
| Midi · jeudi 7 janvier                             | Prix non confirmé                                    |
| Midi · jeudi 17 décembre, réservation indisponible | Lien non vérifié : aucun bouton, pas de vérification |
| Soir · jeudi 17 décembre                           | Contrôle dîner                                       |
| 17 décembre, 11 h : formule passée à 17 €          | Même service, donc même brouillon                    |
| 17 décembre, 11 h : prix retiré                    | Même service, prix non confirmé                      |
| 17 décembre, 11 h : autre plat, même prix          | Même service, sauté de dinde au citron               |

Choisir un de ces scénarios ouvre La Cantine du Coin. « Maison fictive » permet ensuite de passer
chez Carmelo. « Réinitialiser la démonstration » efface brouillons et règle. « Échec de
l'enregistrement » fait aussi échouer la mémorisation de la règle.

1. Jeudi 10 : « Mettre le prix en premier », puis « Retenir pour les prochains déjeuners ».
2. Jeudi 17 : l'objet commence par 16 €. Ouvrir « Pourquoi ? », essayer « Exception cette fois »
   ou « Oublier la règle ».
3. Jeudi 7 janvier : aucun montant, la règle attend un prix confirmé.

## C.1 : une invitation que la maison signerait

![Avant et après](captures/lot-c1/avant-apres.png)

![Relecture sur téléphone](captures/lot-c1/relecture-mobile.gif)

Les captures du lot C restent dans `captures/lot-c/`.

### Origine des visuels

Chaque image de la démo est déclarée dans `creative.ts` avec sa maison et le plat représenté. Affiche,
Gravure et Assiette appartiennent à Carmelo et ne montrent que les tagliolini à la truffe blanche.
Sans correspondance, ni vignette ni image n'est montée et le fichier n'est pas demandé, même avec une
préférence ou un ancien brouillon qui désigne une image. Aucun visuel générique n'est déclaré : La
Cantine n'en a donc aucun. Les retraits de droits et le canal (SMS, WhatsApp) restent appliqués.
Quand le texte est le seul choix, le sélecteur disparaît.

### Ce que lit le client

| Élément             | Contenu                                                                                    | Source                                          |
| ------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| Objet, règle active | « 16 € la formule · Blanquette de volaille jeudi midi »                                    | prix, menu, service                             |
| Objet sans règle    | « Jeudi midi : blanquette de volaille, formule à 16 € »                                    | idem                                            |
| Titre               | La Cantine du Coin, puis le plat                                                           | maison, menu                                    |
| Quand               | « Jeudi 17 décembre · de 12 h à 14 h »                                                     | date et heures du service, fuseau du restaurant |
| Prix                | « Formule à 16 € », absent s'il n'est pas confirmé                                         | offre                                           |
| Message             | vide par défaut, « un mot de votre part » facultatif                                       | saisie libre, conservée telle quelle            |
| Bouton              | « Voir les disponibilités » si le lien est vérifié et la table de 2 réservable, sinon rien | service                                         |

La démo ne connaît aucune page de menu, donc « Voir le menu » n'est jamais proposé. Les mentions de
désinscription et STOP sont inchangées.

### Relecture

L'étape 4 montre le récapitulatif, l'aperçu et une seule action, « Enregistrer le brouillon ».
L'éditeur n'est plus monté. « Modifier » ouvre le champ concerné et « Vérifier la campagne » ramène à
la relecture. Sur téléphone, l'aperçu vient en premier.

### Contrôles

83 tests Studio, typage et lint réussis. Chromium à 375, 390, 820 et 1440 px, en clair et en sombre,
sans débordement horizontal. Clavier : ordre de tabulation et retour au champ vérifiés. Sur une
session neuve, aucune image ajoutée à la page et aucune requête d'image après le passage à La
Cantine. La page d'ouverture, chez Carmelo, charge sa propre photo.

## C.2 : le menu change après la préparation

Constat avant correction : un brouillon enregistré à 16 € puis repris à 17 € gardait « 16 € » dans
l'objet, sous une invitation qui disait « Formule à 17 € », sans aucun signal.

![Avant et après](captures/lot-c2/avant-apres-17.png)

![Reprise sur téléphone](captures/lot-c2/reprise-telephone.png)

![Reprise sur ordinateur](captures/lot-c2/reprise-bureau.png)

![Droits par support sur téléphone](captures/lot-c2/supports-telephone.png)

![Droits par support sur ordinateur](captures/lot-c2/supports-bureau.png)

### Reprendre un brouillon

| Situation à la reprise                               | Ce que fait Studio                                                                                  |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Faits inchangés                                      | Rien de plus, aucun geste                                                                           |
| Texte composé par Studio, fait changé                | Version actuelle affichée, changement signalé, brouillon enregistré intact jusqu'à l'enregistrement |
| Texte écrit à la main qui cite l'ancien prix ou plat | Texte conservé, seule la valeur citée est signalée, enregistrement possible                         |
| Brouillon sans provenance, contredit                 | Texte conservé, « Reprendre la version actuelle » avec l'annonce du résultat et « Annuler »         |
| Prix retiré                                          | Aucun montant dans les parties composées, la règle attend la prochaine offre tarifée                |

La règle de maison reste dans ses préférences. Le brouillon garde en plus, pour chaque texte, son
origine (composé, à la main, inconnue) déterminée par les gestes, la date, le plat et le prix à
l'enregistrement, et les anciennes valeurs que le texte cite encore. Un brouillon dont l'objet
commence par le prix garde cet ordre, même si la règle est oubliée ensuite.

Pour un brouillon sans provenance, les montants contredits se lisent dans le texte enregistré. Le
retoucher sans corriger le montant ne fait pas disparaître l'alerte, ni à l'enregistrement ni à la
réouverture. Un montant écrit comme celui de la formule (« 16 € la formule », « formule à 16 € »)
écarte les prix annexes. La proposition « Reprendre la version actuelle » ne vise que les textes non
retouchés.

### Photo et supports

Chaque ressource déclare sa maison, son plat et un droit par support (`creative.ts`). Seul « autorisé »
monte l'image. Refus, retrait ou droit non établi donnent une invitation typographique sur ce support,
sans vignette. Le choix du gérant est gardé et revérifié à chaque affichage. L'entrée en vérification
et la confirmation montrent l'e-mail, même après un aperçu de l'affiche. L'écran du Studio n'est rendu
que dans le navigateur, pour qu'aucune image ne parte avant la lecture des droits.

### Ce qui est simulé, stocké et essayé

- **Simulé** : menus, prix, heure de 11 h et droits de la photo (banc, « Droits de la photo »). Aucun
  droit réel n'est lu.
- **Stocké dans ce navigateur** : brouillons, préférences de maison et réglage des droits simulés
  (`studio-demo:v1:*`). « Réinitialiser la démonstration » efface tout.
- **Essayé** : 109 tests Studio, typage et lint. Chromium à 375, 390, 820 et 1440 px, clair et sombre,
  sans débordement ; « Reprendre le brouillon » et « Reprendre la version actuelle » reçoivent bien le
  toucher malgré la barre flottante. À froid, droit e-mail refusé, retiré ou non établi : aucune image
  ni requête. Affiche interdite après un e-mail autorisé : aucune image sur l'affiche et aucune
  nouvelle requête, le fichier déjà chargé par l'e-mail restant dans le navigateur.

## Gestes sur l'objet

| Parcours          | Jeudi 10                          | Jeudi 17 et suivants |
| ----------------- | --------------------------------- | -------------------- |
| Sans mémorisation | 1 (« Mettre le prix en premier ») | 1 à chaque fois      |
| Avec mémorisation | 2 (le même, puis « Retenir »)     | 0                    |

La vérification et l'enregistrement restent identiques. Le geste supplémentaire du premier jour est
remboursé le 17 et le gain commence au troisième déjeuner. Sans la commande, il fallait réécrire
l'objet à la main.

## Faits fournis par les fixtures

| Date  | Service | La Cantine du Coin                     | Carmelo (contrôle)                 |
| ----- | ------- | -------------------------------------- | ---------------------------------- |
| 10/12 | midi    | Parmentier de canard, 14,50 €          | Gnocchi à la sauge, 19 €           |
| 17/12 | midi    | Blanquette de volaille, 16 €           | Rigatoni alla norma, 19 €          |
| 07/01 | midi    | Lentilles et saucisse fumée, sans prix | Risotto aux champignons, sans prix |
| 17/12 | soir    | Soupe à l'oignon, 22 €                 | Ossobuco, 32 €                     |

Service de midi : 12 h à 14 h. Contacts autorisés : 42 et 86, aucun sélectionné. Lien de réservation
déclaré vérifié et table de 2 réservable. Aucun historique, aucun avis du lot B.2 simulé.

## Ce qui est retenu

Dans `localStorage`, clé `studio-demo:v1:preferences:demo-cantine` :

```json
{ "lunchSubjectOrder": "PRICE_FIRST", "lunchSubjectSince": "2026-12-08" }
```

Ni prix, ni menu, ni texte libre. La règle vaut pour les déjeuners de cette maison, pas pour ses
dîners ni pour Carmelo. Une modification libre de l'objet n'apprend rien. Le choix visuel déjà
existant garde sa portée (toutes les campagnes de la maison).

Les brouillons des semaines ont une clé par date et service. Les brouillons antérieurs gardent leur
clé par maison.

## Limites

- La correspondance entre image et plat se fait sur le titre exact, déclaré à la main. Une variante du
  nom retire l'image.
- Une valeur citée est reconnue si elle s'écrit en chiffres avec « € » ou « euros », ou par le nom du
  plat ou son premier mot. « Seize euros » ou une périphrase passent inaperçus.
- Un brouillon sans provenance ne révèle pas un changement de plat : seuls ses montants sont comparés.
- Sans provenance, si aucun montant n'est écrit à côté de « formule » ou « menu », tous les montants
  différents du tarif sont à relire, prix annexes compris.
- Deux brouillons d'un même service se remplacent (une clé par maison et service), sans gestion de
  version concurrente entre deux appareils.
- Un nouveau choix fait sur un support sans droit remplace le choix gardé.
- La proposition de référence chez Carmelo (dîner) reste un texte écrit dans les fixtures, qui répète
  le plat et la date. Seules les invitations de menu sont composées à partir des faits.
- Un brouillon enregistré avant C.2 garde son texte, comme toute saisie.
  « Réinitialiser la démonstration » repart de zéro.
- Quand le lien n'est pas vérifié, l'écran du message montre l'aperçu mais aucun champ (comportement
  du lot A pour les états bloquants).
- Aucune destination réelle n'est appelée : « lien vérifié » est un fait simulé.
- Vérifié sur une copie cloud avec Chromium, pas sur Safari ni sur un vrai téléphone. Pas de lecteur
  d'écran ni de zoom 200 %.

## À valider avec un restaurateur

- « Prix en premier » est-il bien la correction qu'il demande, et avec quelle formulation d'objet ?
- Comprend-il la différence entre « cette invitation » et « les prochains déjeuners » ?
- La règle doit-elle aussi couvrir le texte du message, ou seulement l'objet ?
- Retrouve-t-il « Oublier la règle » le jour où il n'en veut plus ?
