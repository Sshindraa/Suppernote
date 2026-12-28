# Reprise d’une annonce expirée : mêmes cas, avant le lot 2

Écrit par la recette. Données fictives, fournisseur simulé.

| Étape                                                          | Attendu                                                                            | Observé                                                                 | Conforme |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------- |
| Reprise, texte inchangé                                        | `{"sauvegarde":200,"programmation":"TARGET_SERVICE_ENDED","envoi":409,"appels":0}` | `{"sauvegarde":200,"programmation":"acceptée","envoi":409,"appels":3}`  | **NON**  |
| Reprise, une espace ajoutée                                    | `{"sauvegarde":200,"programmation":"TARGET_SERVICE_ENDED","envoi":409,"appels":0}` | `{"sauvegarde":200,"programmation":"acceptée","envoi":409,"appels":3}`  | **NON**  |
| Reprise, une phrase changée, « Jeudi midi » gardé              | `{"sauvegarde":200,"programmation":"TARGET_SERVICE_ENDED","envoi":409,"appels":0}` | `{"sauvegarde":200,"programmation":"acceptée","envoi":409,"appels":3}`  | **NON**  |
| Nouveau service refusé : sans relecture, puis déjà passé       | `["CAMPAIGN_REVIEW_REQUIRED","TARGET_SERVICE_ENDED"]`                              | `["Validation Error","Validation Error"]`                               | **NON**  |
| Nouveau service relu : toujours un brouillon, rien n’est parti | `{"statut":200,"etat":"DRAFT","appels":0}`                                         | `{"statut":200,"etat":"DRAFT","appels":0}`                              | oui      |
| Programmée après la fin du nouveau service                     | `TARGET_SERVICE_ENDED`                                                             | `acceptée`                                                              | **NON**  |
| Programmée avant                                               | `acceptée`                                                                         | `CAMPAIGN_NOT_READY`                                                    | **NON**  |
| Changer de segment ramènerait les personnes déjà appelées      | `{"reponse":"CAMPAIGN_AUDIENCE_FROZEN","destinataires":3,"origineConnue":true}`    | `{"reponse":"acceptée","destinataires":6,"origineConnue":false}`        | **NON**  |
| Campagne générale, « Jeudi midi » envoyé vendredi              | `{"appels":2,"messages":{"ACCEPTED":2},"campagne":"SENT","motif":null}`            | `{"appels":2,"messages":{"ACCEPTED":2},"campagne":"SENT","motif":null}` | oui      |
