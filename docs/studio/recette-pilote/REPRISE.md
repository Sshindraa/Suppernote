# Lot 2 : reprendre une annonce expirée

Simulation technique du 28 décembre 2026, fournisseur factice. Rien n'est commité, déployé ni envoyé.

```bash
bash docs/studio/recette-pilote/rejouer.sh reprise
```

| Cas, après un arrêt pour service terminé            | [Avant](comptes/reprise-avant.md)        | [Après](comptes/reprise.md)                                     |
| --------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------- |
| Texte inchangé, espace ajoutée ou phrase changée    | L'annonce « Jeudi midi » part vendredi   | Le texte s'enregistre, l'envoi et la programmation sont refusés |
| Nouveau service sans relecture, ou déjà passé       | Aucun moyen d'en choisir un              | Refusé                                                          |
| Nouveau service à venir et relu, puis programmation | Aucun moyen d'en choisir un              | Part aux 3 personnes jamais appelées, à personne d'autre        |
| Changement de segment                               | Les 3 personnes déjà appelées reviennent | Refusé                                                          |
| Campagne générale, sans service                     | Part                                     | Part, inchangée                                                 |

## Contrat, sans migration

- Le brouillon repris garde l'ancien service. Il était effacé : c'est ce qui rendait l'annonce éternelle.
- Envoyer ou programmer une annonce dont le service sera terminé répond 409 `TARGET_SERVICE_ENDED`. Aucune date écrite dans le texte n'est lue.
- `PATCH /marketing/campaigns/:id` accepte `targetService: { date, service }` avec `contentReviewed: true`. Sans relecture : 409 `CAMPAIGN_REVIEW_REQUIRED`. Un service ne peut pas être retiré.
- Chaque destinataire repris porte la campagne d'origine (`resumedFromCampaignId`, dans l'instantané existant). Sa liste ne se recalcule plus : 409 `CAMPAIGN_AUDIENCE_FROZEN`.
- Le lancement reste un geste séparé du gérant.

## États et libellés pour l'agent 2

| État                                        | Libellé proposé                                                                            | Action                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------- |
| Brouillon dont le service est passé         | « Service passé. Choisissez un nouveau service et relisez le message avant de l'envoyer. » | « Choisir un nouveau service »  |
| Nouveau service choisi                      | « J'ai relu le message pour ce service. »                                                  | Case à cocher, puis enregistrer |
| Arrêt hors créneau `CAMPAIGN_OUTSIDE_HOURS` | « L'heure d'envoi était passée. Les e-mails partent entre 8 h et 20 h. »                   | « Reprendre en brouillon »      |

Le message « ce brouillon n'a plus d'échéance » devient faux et ne s'affiche plus.

## Limites

- **L'écran n'offre pas encore le choix du nouveau service.** Sans le travail de l'agent 2, le gérant peut enregistrer son texte mais doit créer une nouvelle annonce pour envoyer.
- `contentReviewed` atteste une relecture, il ne la vérifie pas. Un gérant peut confirmer un texte resté à « Jeudi midi ».
- Les brouillons repris avant ce lot ont déjà perdu leur service : ils sont indiscernables d'une campagne générale. Avant d'ouvrir l'envoi, supprimez ou relisez ceux dont le nom finit par « (reprise) ».
