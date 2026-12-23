# 00 — Synthèse : l'expertise photographique de Studio

Lot E, 22 décembre 2026. Étude et prototypes locaux. Aucune application modifiée, aucune image générée, aucune dépense.

## Décision de Hamza (lot E.8)

V1 : photos réelles, corrections classiques réversibles, prise de vue guidée, composition typographique quand la photo n'aide pas. La création graphique libre reste possible ; Higgsfield reste à évaluer pour de futures illustrations. Parcours à essayer : [13](13-MOBILE-PHOTOGRAPHER.md).

**V1 validée par Hamza, sans génération d'images (22/12).** Une seconde entrée, la photo d'abord, est prototypée et comparée dans [15](15-UX-AND-INTERACTIONS.md) : proposition non validée.

## En une phrase

La valeur de Studio n'est pas de fabriquer des images : c'est de **choisir, obtenir, corriger et parfois refuser** les vraies photos d'une maison.

## Les cinq questions

### 1. Peut-on obtenir une direction comparable à celle d'une bonne agence ?

**Pas pour produire les images.** Une agence vient, éclaire, style, déplace l'assiette. Aucune correction ne remplace cela, et la génération ne le remplace pas sans inventer. **Peut-être pour tenir la direction dans la durée** : choisir la bonne photo, garder la cohérence, recadrer, refuser, demander au bon moment. C'est plausible, **pas démontré**. Une demi-journée de photographe une ou deux fois par an reste le meilleur complément.

### 2. Que sait-on faire aujourd'hui avec des photos ordinaires ?

Exposition, dominante, niveaux, netteté légère, recadrage par format, choix de la plus nette, détection du flou et des zones brûlées : en quelques dizaines de millisecondes, sur l'appareil, sans inventer un pixel. Le gain est **réel mais modeste** (net sur certaines images, nul sur d'autres, nuisible sur une ambiance avant réglage). On ne rattrape ni le flou, ni le flash, ni une lumière plate, ni un fond encombré. La différence se joue **à la prise de vue**.

### 3. Quand faut-il vraiment générer ?

**Jamais pour montrer le plat, la salle, l'équipe ou les clients.** Plus tard, peut-être, pour une illustration visiblement dessinée, ou pour prolonger un fond sans toucher au plat. La Commission européenne cite en exemple d'hypertrucage l'image publicitaire générée qui montre un produit plus appétissant qu'il n'est. La reconstruction d'un plat n'entre pas en V1.

### 4. Quel coût par restaurant ?

Modèle, pas mesure ([17](17-COST-MODEL.md)) : **moins de 1 $ de coût variable par mois** jusqu'à trois créations par semaine, sans génération. Avec génération sur une création sur cinq, environ 7 fois plus, surtout à cause de la relecture humaine (environ 2,40 $ par image générée exploitable). Aux petits volumes, le vrai coût est le développement.

### 5. Quelle première version ?

1. Une **bibliothèque d'images** avec droits par support, origine et version du plat.
2. Le **photographe de poche** : une demande courte, l'appareil du téléphone, contrôle et correction sur place.
3. La **décision** : garder, corriger, recadrer, demander, montrer la maison, ou écrire sans image.
4. **Aucune génération, aucun fournisseur d'images.**

Simple, peu coûteuse, sans risque de fausse promesse. « Excellente » reste à prouver avec de vrais restaurateurs.

## Higgsfield

Non justifié pour la V1. Son API entraîne par défaut sur les entrées et sorties (refus possible), ne documente pas de masque d'édition, et ses conditions ne traitent pas du RGPD sur la page lue. Candidat à comparer plus tard, derrière une interface remplaçable ([06](06-HIGGSFIELD-RESEARCH.md), [07](07-PROVIDER-COMPARISON.md)).

## À voir en premier

|                             |                                                                                |
| --------------------------- | ------------------------------------------------------------------------------ |
| Juger soi-même, à l'aveugle | [`experiments/galerie/index.html`](experiments/galerie/index.html)             |
| Essayer la prise de vue     | [`prototypes/photographe-de-poche.html`](prototypes/photographe-de-poche.html) |
| Les écrans dans Studio      | [`prototypes/studio-proposition.html`](prototypes/studio-proposition.html)     |

## Ce que cette étude ne prouve pas

Ni préférence des clients, ni effet sur les réservations, ni qualité d'un modèle d'image, ni fonctionnement sur un vrai téléphone ([20](20-EVIDENCE-AND-LIMITATIONS.md)).

## Carte des documents

[01](01-PHOTOGRAPHIC-RESEARCH.md) recherche · [02](02-CULINARY-PHOTOGRAPHY-PRINCIPLES.md) doctrine · [03](03-PHOTOGRAPHIC-INTELLIGENCE.md) capacités · [04](04-IMAGE-DECISION-ENGINE.md) décision · [05](05-HOUSE-PHOTOGRAPHY-DIRECTION.md) maisons · [06](06-HIGGSFIELD-RESEARCH.md) Higgsfield · [07](07-PROVIDER-COMPARISON.md) fournisseurs · [08](08-PROMPT-ARCHITECTURE.md) consignes · [09](09-IMAGE-FIDELITY.md) fidélité et droit · [10](10-ANTI-AI-SLOP.md) artifices · [11](11-QUALITY-CONTROL.md) contrôle · [12](12-PHOTOGRAPHIC-MEMORY.md) mémoire · [13](13-MOBILE-PHOTOGRAPHER.md) mobile · [14](14-ASSET-RIGHTS-AND-TRANSPARENCY.md) droits · [15](15-UX-AND-INTERACTIONS.md) expérience · [16](16-EXPERIMENTAL-PROTOCOL.md) protocole · [17](17-COST-MODEL.md) coûts · [18](18-TECHNICAL-ARCHITECTURE.md) architecture · [19](19-IMPLEMENTATION-ROADMAP.md) feuille de route · [20](20-EVIDENCE-AND-LIMITATIONS.md) preuves · [PROGRESS](PROGRESS.md)
