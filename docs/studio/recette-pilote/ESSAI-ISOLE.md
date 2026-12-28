# Lot 1 : isoler l'essai e-mail

Simulation technique du 28 décembre 2026, fournisseur factice, bases jetables. Rien n'est commité, déployé ni envoyé.

**Verdict : un essai sur staging est possible après relecture et livraison de ce lot.** L'essai reste fermé tant que les réglages ci-dessous ne sont pas posés. La production demande une décision distincte, avec les preuves de staging.

```bash
bash docs/studio/recette-pilote/rejouer.sh essai
```

## Avant et après

Les mêmes cas ont été joués sur le code précédent ([avant](comptes/essai-avant.md) : 24 constats non conformes, 6 conformes, les suites d'un envoi parti à tort ne sont pas rejouées) et sur celui-ci ([après](comptes/essai.md) : 35 conformes).

| Cas                                                                                     | Avant                                                                | Après                                                                                       |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Liste absente, vide ou en espaces                                                       | Les 2 clients et le test du gérant sont appelés                      | 0 appel, programmation et test refusés                                                      |
| Une adresse valide et une entrée invalide, ou une virgule en trop                       | L'adresse valide est appelée                                         | 0 appel : la liste échoue en entier                                                         |
| Voisin avec la même adresse autorisée, annonce déjà en file                             | 1 e-mail envoyé, 37 destinataires annulés, annonce close             | 0 appel, 38 destinataires intacts, repris après l'essai                                     |
| Voisin interrompu en plein envoi, relancé pendant l'essai                               | 1 appel, 1 destinataire annulé, l'envoi interrompu classé à vérifier | 0 appel, rien n'est modifié sauf la mise en pause                                           |
| Budget de l'essai quand le voisin a 38 destinataires en attente                         | L'essai est refusé                                                   | L'essai passe                                                                               |
| « M'envoyer un test » chez le voisin                                                    | Envoyé                                                               | Refusé                                                                                      |
| Prévu à 19 h 50, programme relancé à 23 h 10                                            | 4 e-mails la nuit                                                    | 0 appel, annonce en pause                                                                   |
| Lot de 4 qui passe 20 h après le 2e                                                     | 4 appels                                                             | 2 appels, 2 en attente ; rien ne repart le lendemain ; la reprise n'écrit qu'aux 2 restants |
| 8 h 30 à Paris pour la Guadeloupe (3 h 30 sur place), 19 h 30 pour La Réunion (22 h 30) | Programmation acceptée                                               | Programmation refusée                                                                       |
| Fuseau changé après la programmation, ou illisible                                      | Envoyé                                                               | Retenu                                                                                      |

## Le contrat

`MARKETING_PILOT_RESTAURANT_ID` est un réglage nouveau : aucun réglage existant ne désigne un établissement.

| Réglage                           | Effet                                                                                  |
| --------------------------------- | -------------------------------------------------------------------------------------- |
| Ligne absente                     | Pas d'essai. Personne n'envoie, sauf avec `MARKETING_SENDS_ALL_RESTAURANTS=true`       |
| `MARKETING_SENDS_ALL_RESTAURANTS` | `true` ouvre à tous les établissements. Laissée avec la ligne d'essai : personne       |
| Ligne posée                       | Seul ce restaurant envoie, par e-mail, aux adresses de `MARKETING_RECIPIENT_ALLOWLIST` |
| Vide, plusieurs valeurs, inconnu  | Personne n'envoie                                                                      |
| Liste vide ou entrée illisible    | Personne n'envoie                                                                      |
| `MARKETING_SENDS_ENABLED`         | Toujours exigé à `true`, le verrou de livraison est inchangé                           |

Pour les autres restaurants, tout se passe comme si les envois étaient coupés. `GET /marketing/providers/readiness` ajoute `pilot` : `THIS_RESTAURANT`, `OTHER_RESTAURANT` ou `MISCONFIGURED`, sans jamais donner l'établissement ni les adresses.

**Heures : il faut être entre 8 h et 20 h à la fois à l'heure de l'annonce (Paris par défaut) et à celle du restaurant.** Cette règle s'applique à tous les modes, à la programmation, au départ et avant chaque destinataire. Elle ne fait que restreindre. Un envoi retenu attend le gérant.

## Ouvrir puis fermer sur staging

1. Envois coupés. Poser l'établissement et la liste, recharger l'API et le programme d'envoi.
2. Vérifier `pilot=THIS_RESTAURANT` pour l'établissement et `OTHER_RESTAURANT` pour un autre.
3. Ouvrir `MARKETING_SENDS_ENABLED`, recharger les deux programmes, essayer.
4. Couper `MARKETING_SENDS_ENABLED`, recharger, puis retirer la ligne de l'essai.

## Si la ligne d'essai disparaît

`MARKETING_SENDS_ENABLED=true` ne suffit plus. Sans essai ni ouverture à tous, rien ne part : les annonces en file sont suspendues, leurs destinataires restent intacts et le gérant les reprendra. Sans cette protection, le même scénario envoie l'annonce du restaurant voisin et annule une partie de ses destinataires (rejoué le 28 décembre, 2 cas sur 2 en échec).

**Compatibilité.** Envois coupés, comme aujourd'hui : rien ne change. Un environnement qui enverrait déjà à tous sans essai doit ajouter `MARKETING_SENDS_ALL_RESTAURANTS=true`, sinon il n'envoie plus.

## Limites

- Un appel déjà lancé à 19 h 59 min 59 s peut aboutir après 20 h. Aucun nouvel appel ne part ensuite.
- Les e-mails acceptés du jour restent comptés pour toute la plateforme, car le quota Resend est commun.
- Une campagne d'automatisation retenue pendant son envoi attend aussi une reprise par le gérant.
- Une relance VIP retenue redevient prête, mais sa page affiche « En préparation » sans bouton pour la relancer. L'API accepte la relance. L'essai n'utilise pas les relances VIP.
- L'écran ne connaît pas encore le motif `CAMPAIGN_OUTSIDE_HOURS` : il affiche « Un incident est survenu » sans bouton de reprise. Libellé proposé à l'agent 2 : « L'heure d'envoi était passée. Les e-mails partent entre 8 h et 20 h. », avec « Reprendre en brouillon ».
- Les adresses de test et les réglages réels de staging n'ont pas été lus.
