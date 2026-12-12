# P7 — CRM groupe multi-site : preuve staging (10/12/2026)

Décision de Hamza (10/12/2026) : la fonction est finie et allumée pour tous les comptes Multi-site, sans
drapeau. L'isolation des rôles est couverte par les tests automatiques ; un test à deux sessions Clerk
reste impossible en staging tant que le mode démo force la session propriétaire.

## Ce qui a été livré

- #858 : l'effacement RGPD détache les fiches de leurs groupes et supprime un groupe vide ; l'export liste
  les groupes de chaque fiche.
- #859 : résumé sur 12 mois de tous les sites du groupe ; suggestions de doublons par téléphone, jamais de
  rattachement automatique.
- #861 : écran « Clients du groupe » (`/dashboard/customers/crm/groups`).

## Parcours vérifié en staging

Compte de test à deux restaurants (Chez Suppernote, Sokar Lyon Test) passés en Multi-site, deux fiches
`[TEST]` avec un numéro fictif de la plage Arcep (+33 6 39 98 xx xx), aucun SMS ni e-mail.

| #   | Vérification                                           | Résultat                                     |
| --- | ------------------------------------------------------ | -------------------------------------------- |
| 1   | La suggestion réunit les deux fiches, téléphone masqué | OK                                           |
| 2   | Création du groupe avec l'accord du client             | OK (201)                                     |
| 3   | Paris rattache sa fiche                                | OK (201)                                     |
| 4   | Paris ne peut pas rattacher la fiche de Lyon           | OK (404 `CUSTOMER_GROUP_CUSTOMER_NOT_FOUND`) |
| 5   | Lyon rattache sa fiche                                 | OK (201)                                     |
| 6   | Détail : 2 sites, 2 fiches, résumé calculé             | OK                                           |
| 7   | La suggestion disparaît une fois les fiches réunies    | OK                                           |
| 8   | Export RGPD : le groupe figure sur les deux fiches     | OK                                           |
| 9   | Effacement RGPD : 2 rattachements retirés              | OK                                           |
| 10  | Le groupe vide est supprimé                            | OK                                           |
| 11  | Plus aucun rattachement pour ces fiches                | OK                                           |

Export et effacement appelés par le service sur le serveur de staging : les routes publiques exigent un
code de vérification envoyé au client, impossible avec un numéro fictif.

## Couvert par les tests automatiques

Rôle Owner/Manager exigé, consentement réservé au propriétaire, formule Multi-site exigée, fiches d'un
autre site refusées (`customer-group.routes.test.ts`, `customer-group.service.test.ts`).

## Hors périmètre

Aucune campagne consolidée inter-sites n'existe ; aucun rapprochement automatique.
