# Lot B.2 : ce que l'on sait du restaurant

> Maisons, relevés et résultats fictifs. Rien ici ne prouve un effet commercial.

## La réponse

Sans questionnaire, Studio peut apprendre trois choses, chacune à une condition.

| Ce que Studio apprend                    | Condition                                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Si un soir est sous son rythme           | Huit relevés mesurés. Le passé reconstitué depuis le carnet reste descriptif et ne déclenche rien |
| Si des clients réservent tard sur le web | Le canal est établi, et la période observée précède le délai                                      |
| Qui vient ce soir-là                     | L'équipe clôt ses tables                                                                          |

Il n'apprend ni une préférence, ni une intention derrière un réglage. Sur les données fictives de départ, les deux dernières conditions ne sont remplies nulle part.

## Deux confusions corrigées

- **Canal inconnu.** La Cantine n'affiche plus « autres canaux 8 ». Elle dit : 8 services sur 8 ont une réservation tardive sans canal établi (51 réservations). Un `PHONE` sans appel rattaché ne prouve rien, car c'est la valeur par défaut. Un assistant ou la liste d'attente ne prouvent pas l'usage d'un lien web.
- **Réservation et visite.** Une présence compte seulement si l'équipe l'a saisie avant la décision. Une table confirmée pour mercredi n'est plus une visite. Si seuls les contacts protégés ont un historique, on attend qu'ils se libèrent quand il reste du temps.

Un troisième écart a été corrigé en chemin : le contrôle des habitudes pouvait compter des réservations postérieures à la décision. Le ciblage de production n'a pas changé.

## Comparaison avec le lot B.1

- 36 situations : aucun avis changé, un motif précisé (cas 23).
- 28 contre-exemples : deux motifs précisés, avis inchangés. L'un d'eux, « au téléphone », n'avait pas d'appel rattaché.
- Les présences des contre-exemples ont reçu la date que la nouvelle règle exige.
- Les réservations passées du rejeu sont passées de « honorées » à « confirmées », car l'étude ne dit rien des présences.

## Les 20 abstentions initiales

| Cause principale                       | Nombre |
| -------------------------------------- | ------ |
| Moins de quatre relevés                | 7      |
| Quatre à sept relevés                  | 10     |
| Présence non établie                   | 2      |
| Canal des réservations tardives absent | 1      |

17 relèvent du recul, 3 de données absentes. Les 17 n'ont pas non plus de présence établie : le temps réglera le rythme, pas la question de savoir à qui écrire.

## Variantes

Tableau complet dans `VARIANTES.md`.

- **Carmelo :** historique non rattaché, silence. Réservations seules, silence. Présences sur deux jeudis, invitation pour sept contacts, en observation.
- **La Cantine sans demande :** canal inconnu, silence. Téléphone attesté, silence. Web attesté, une question sur le délai.
- **La Cantine avec demande :** la même question sur le délai dans les trois cas.
- **La Table :** objectif seul, attente. Suspension, silence. La cadence de 30 jours ne laisse aucun contact libre dans les deux cas.

## À savoir avant d'aller plus loin

- La route interne `POST /reservations` écrit `PHONE` si le client ne coche pas WhatsApp. Je n'ai trouvé aucun appelant dans le dépôt, et je ne l'ai pas modifiée. Détail dans `SOURCES.md`.
- « Aucune habitude web observée » peut venir du délai lui-même. La décision le dit.
- Le seuil de 4 services sur 8 reste posé à la main.

## Vérification

| Série                                                 | Avant correction     | Après      |
| ----------------------------------------------------- | -------------------- | ---------- |
| `regression-b2.test.ts` et ajouts à `readers.test.ts` | 19 échecs            | réussis    |
| Note sur le délai                                     | 1 échec              | réussi     |
| Module entier                                         | 66 réussis (lot B.1) | 86 réussis |

`tsc --noEmit`, `eslint` et `prettier` ne signalent rien sur le module, sur une copie cloud et non sur votre Mac.

```sh
pnpm --filter @suppernote/api exec vitest run src/modules/marketing-arbiter
ARBITER_REPORT=1 pnpm --filter @suppernote/api exec vitest run src/modules/marketing-arbiter
```

Portraits : `PORTRAITS.md`. Écarts ligne à ligne : `CHANGEMENTS-LOT-B2.md`. Référence : `REFERENCE-LOT-B1.md`. Les rapports des lots précédents restent dans `CHANGEMENTS-LOT-B1.md` et `REFERENCE-LOT-B.md`.
