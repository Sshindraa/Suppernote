# Lot 3 : revenu du rapport et e-mail de test

Simulation technique du 28 décembre 2026, fournisseur factice. Rien n'est commité, déployé ni envoyé.

```bash
bash docs/studio/recette-pilote/rejouer.sh rapport
```

Comptes : [avant](comptes/rapport-avant.md), [après](comptes/rapport.md).

## D'où vient le zéro

1. Le client réserve par le lien. La réservation web est créée **sans montant** : `estimatedRevenue` et `confirmedRevenue` restent vides.
2. `estimatedRevenue` n'est écrit qu'à un endroit, pour les réservations prises par téléphone (35 € par couvert). `confirmedRevenue` n'est écrit par **aucun** code du produit.
3. La Salle marque la visite honorée. Aucun montant n'est demandé.
4. Le rapport additionnait ces cases vides comme des zéros. Il ignorait aussi les tickets de caisse rapprochés, seule source réelle.

## Couverture ajoutée

`attribution.revenueCoverage`, à côté des champs existants, qui gardent leur valeur et leur sens. L'export CSV reçoit trois lignes à la fin.

| `status`       | Sens                                | `amount`               |
| -------------- | ----------------------------------- | ---------------------- |
| `NO_VISIT`     | Aucune visite honorée               | `null`                 |
| `NOT_REPORTED` | Des visites, aucune chiffrée        | `null`                 |
| `PARTIAL`      | Une partie des visites est chiffrée | Somme connue, minimale |
| `COMPLETE`     | Toutes les visites sont chiffrées   | Somme, zéro réel admis |

`visits` et `pricedVisits` donnent le nombre de visites et de visites chiffrées.

- Un ticket compte s'il est rapproché (`MATCHED`), fermé et en euros, net des remboursements. C'est la règle déjà utilisée pour les réservations web.
- Un ticket partagé par deux visites chiffre les deux et compte une fois. Une conversion répétée aussi.
- Le ticket prime sur un montant saisi. L'estimation, le prix annoncé et le nombre de couverts n'entrent jamais dans ce calcul.

## E-mail de test

| Point              | Avant                     | Après                                             |
| ------------------ | ------------------------- | ------------------------------------------------- |
| Composition        | Texte simple              | La même fonction que l'envoi réel                 |
| Logo et photo      | Absents                   | Présents, mêmes pièces jointes                    |
| Client sans prénom | « Bonjour client, »       | « Bonjour, », au test comme à l'envoi             |
| Liens              | Liens d'aperçu sans effet | Inchangé : aucun jeton, aucun message, aucun clic |

« Client », nom posé par un appel où personne ne s'est nommé, est traité comme un nom absent. Cela vaut pour toutes les campagnes, SMS compris.

Les mêmes cas passent avec le rendu de l'agent 2 (`130c2f3d`), essayé puis retiré. Sa fonction garde la même signature : aucun changement n'est nécessaire de part et d'autre.

## Pour l'agent 2

L'écran affiche encore « CA confirmé 0 € ». Proposition selon `status` : « Aucune visite », « Non renseigné », « 50,50 € sur 2 des 3 visites », « 50,50 € ».

## Limites

- Sans caisse reliée, le revenu d'une réservation web restera « non renseigné ». C'est exact, pas une panne.
- Les tickets de la recette sont écrits en base : ni la caisse ni son rapprochement ne sont rejoués ici.
- Un ticket partagé avec une réservation hors campagne est compté en entier. Rien dans les données ne permet de le partager.
- L'affichage dans de vraies messageries n'est pas vérifié.

## Ce que chaque montant veut dire

Ces montants décrivent une **association** entre une invitation et une visite. Ils ne prouvent jamais que la campagne a provoqué la vente.

| Terme                    | Champ                                | Définition                                                                                 |
| ------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------ |
| Attribué à une campagne  | `revenueCoverage.amount` du rapport  | Visites honorées associées à cette campagne ; chaque ticket une fois dans la campagne      |
| Unique, toutes campagnes | `amount` de `GET /marketing/revenue` | Même calcul sur l'union des campagnes : chaque réservation et chaque ticket une seule fois |
| Encaissé                 | `collectedAmount`                    | Tickets de caisse rapprochés, fermés, en euros, nets des remboursements                    |
| Estimé                   | `estimatedRevenue`                   | Couverts multipliés par un panier moyen. Ce n'est pas un revenu                            |
| Inconnu                  | `amount: null`                       | Aucune visite chiffrée. Ce n'est pas 0 €                                                   |

Ne jamais additionner les rapports de campagne : un ticket partagé y figure en entier à chaque fois. Un ticket partagé avec une table qu'aucune invitation n'a touchée est compté en entier. Les réservations d'essai sont exclues de la couverture.
