# Décisions

## Ce que l'écran montre

- Une seule chose à décider en avant. Ordre : réservation en panne, puis ce qui a été validé et doit être revu, puis ce qui expire le plus tôt.
- Le reste tient en lignes : « Peut attendre » et « Pris en charge ».
- « Pris en charge » ne liste que ce qui est programmé, envoyé, préparé ou retenu. Les silences de Studio vont au banc.
- Une retenue devenue inutile (complet, fermé, passé, rythme retrouvé) tient en une ligne, avec son détail.
- Deux entrées (« Photographier », « Préparer une annonce »), une seule relecture.

## Ce qui n'est jamais fait seul

- Aucune invitation créée parce qu'une photo a été prise.
- Aucun texte écrit à la main n'est modifié : on signale ce qui ne correspond plus.
- Un plat reconnu reste « à vérifier » tant que la personne n'a pas répondu ou coché la case.
- Une validation ne part pas si un fait dont elle dépend a changé (voir plus bas).

## Garder

- « Garder la photo sans répondre » garde l'image, sans message.
- « Plus tard » garde le message (texte, format, photo).
- Modifier enregistre le brouillon. « Abandonner » le supprime, la phrase retenue reste.
- Un refus vaut pour ce jour seulement, et n'apprend rien d'autre.

## Revenir en arrière

Les gestes sont datés à l'heure simulée. Revenir à mardi matin masque ce qui a été fait après.
Décider à nouveau sur la même occasion remplace les décisions prises ensuite pour elle.
Les autres occasions ne bougent pas. Le banc liste tout et permet d'annuler chaque geste.

## Programmer : deux buts

| But               | D'où il vient                       | Ce qui peut retenir l'envoi                                                                  |
| ----------------- | ----------------------------------- | -------------------------------------------------------------------------------------------- |
| Combler un retard | Une proposition de Studio, acceptée | Le retard n'est plus établi à l'heure d'envoi, ou la comparaison manque, et tout ce qui suit |
| Annonce demandée  | « Préparer une annonce »            | Prix, plat, droit photo, lien, fermeture, complet, destinataires                             |

- Prendre une photo ne dit rien du but. Si Studio propose alors une invitation, c'est à cause du retard, et la condition est écrite avant de programmer.
- Le but et le motif sont gardés avec l'envoi.
- Retard : la règle de l'arbitre, avec un relevé pris à l'heure d'envoi (valable 5 minutes) et 8 références à la même échéance. Une hausse ne suffit pas.
- Un envoi retenu le reste. Rien ne repart seul, même si le lien revient ou le prix redescend.
- Une liste validée part entière ou pas du tout.

## Deux modes, réglés au banc

- **Pilote** (par défaut) : les propositions spontanées sont notées pour l'expérimentateur. Rien à l'accueil, dans « Peut attendre » ni après une photo.
- **Expérimental** : le restaurateur les voit et peut les refuser.
- Dans les deux : annonces demandées, fermetures, alertes et programmations.

## Hypothèses de la démonstration, pas des règles réelles

- **L'échéance « veille à l'heure d'envoi »** n'existe pas dans le produit, qui mesure à J−2 16 h, J−1 16 h et H−2. Les relevés et références de 10 h et 17 h sont inventés.
- Les relevés à l'heure d'envoi sont fictifs et datés (`noyau/semaine.mjs`).

## Écarts avec l'existant

1. Le mode expérimental montre des invitations que l'arbitre marque « observation ».
2. Un brouillon mis de côté reste dans « Peut attendre », au lieu de repasser devant.
3. L'e-mail de fermeture va à tous les contacts autorisés, hors plafond de 168 h. À valider.
4. Une annonce demandée s'ouvre même sans retard. Les blocages restent.
