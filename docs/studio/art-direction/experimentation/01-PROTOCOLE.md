# Protocole expérimental : trois architectures créatives

Version 1, figée le 22 décembre 2026 **avant toute génération**. Toute modification ultérieure est notée en bas de page.

Expérience sur **dossiers fictifs**. Ce n'est pas un essai auprès de restaurateurs.

## Les trois approches

|               | Qui fixe l'art                               | Ce que le modèle produit                                           | Rendu                  |
| ------------- | -------------------------------------------- | ------------------------------------------------------------------ | ---------------------- |
| A, prédéfinie | principes et mises en page écrits à l'avance | des choix (principe, couleurs, caractères) et des phrases, en JSON | programme, sans modèle |
| B, générative | personne                                     | identité et mises en page libres (HTML)                            | le HTML produit        |
| C, hybride    | des fondamentaux et des exigences de qualité | identité originale et mises en page dans ce cadre                  | le HTML produit        |

Règles métier, faits, droits et contrôles techniques : identiques et déterministes.

## Matériel

- 12 dossiers fictifs. D01 à D03 : mêmes faits, même contenu, mêmes horaires, aucune photo ; seuls le nom et la rue changent. D04 et D05 : deux bistrots du soir très proches. D06, D07 : identité forte et logo fourni. D08 : seulement une carte. D09 : presque rien. D10 à D12 : table gastronomique, grande brasserie, bar à vins.
- Trois communications successives : C1 (semaine 1, publication 1080×1350), C2 (semaine 2, story 1080×1920, fermeture ou changement), C3 (semaine 3, e-mail, date nouvelle, **prix non confirmé** alors qu'un prix ancien est connu).
- Même jeu de 19 familles de caractères libres. Aucune photo, aucune image générée, aucun accès réseau.

## Isolation

- Un agent neuf par maison et par approche, sans accès à l'historique de ce fil, avec pour consigne de ne lire que son dossier. L'isolation tient à la consigne et au contexte séparé, pas à un bac à sable.
- C3 est produite plus tard par un autre agent neuf qui ne reçoit que la mémoire conservée (identité, C1, C2) et les nouveaux faits. En A, C3 vient du programme et du JSON de départ.
- Même modèle et même effort pour les trois approches.

## Déroulé

1. Passe 1 : premier résultat, conservé tel quel et mesuré.
2. Contrôles automatiques.
3. Une seule reprise pour les pièces en échec, avec les messages des contrôles et **aucun avis artistique**.
4. Ce qui échoue encore compte comme « intervention humaine nécessaire ».

Personne ne retouche une création à la main.

## Critères

| #   | Critère                           | Mesure                                                                  | Qui             |
| --- | --------------------------------- | ----------------------------------------------------------------------- | --------------- |
| 1   | Pertinence                        | note 1 à 5                                                              | jury modèle     |
| 2   | Singularité                       | note 1 à 5                                                              | jury modèle     |
| 3   | Qualité artistique                | note 1 à 5                                                              | jury modèle     |
| 4   | Impression professionnelle        | note 1 à 5                                                              | jury modèle     |
| 5   | Donne envie                       | note 1 à 5                                                              | jury modèle     |
| 6   | Lisibilité, efficacité            | contrôles + note « compris en 3 secondes »                              | programme, jury |
| 7   | Cohérence sur trois semaines      | note 1 à 5 ; caractères et couleurs communs                             | jury, programme |
| 8   | Indépendance vis-à-vis des photos | aucune image matricielle ; la pièce tient-elle seule                    | programme, jury |
| 9   | Ressemblance entre maisons        | distance couleurs et caractères ; regroupement à l'aveugle de D01 à D03 | programme, jury |
| 10  | AI slop (5 = aucun signe)         | note + marques repérables (dégradés, ombres, émojis, formules creuses)  | jury, programme |
| 11  | Coût, reprises comprises          | jetons mesurés, tarifs publics                                          | programme       |
| 12  | Travail humain                    | pièces encore en échec après reprise × 15 minutes (hypothèse)           | programme       |
| 13  | Fiabilité commerciale             | prix, dates, heures, affirmations, bouton non permis                    | programme       |

Échelle du jury : 1 inutilisable, 2 faible, 3 correct mais banal, 4 bon travail d'agence courante, 5 remarquable.

## Jury

Trois juges-modèles isolés, qui voient des images nommées par code, sans savoir quelle approche les a produites. Le nom et le logo sont masqués. **C'est un jugement de modèle, pas un test auprès de restaurateurs.** Le seul jugement humain possible ici est celui de Hamza, dans la galerie à l'aveugle.

## Règle de décision, fixée d'avance

1. Une approche n'est retenable que si, après reprise, elle affiche **zéro erreur commerciale**.
2. Classement par moyenne pondérée des notes : pertinence 20, singularité 15, qualité 20, professionnel 10, envie 10, lisibilité 10, cohérence 10, absence de slop 5.
3. Un écart de moins de 0,3 point est tenu pour non concluant.
4. Ressemblance, coût et travail humain sont rapportés à part.

## Biais connus d'avance

- La même personne (moi) écrit les principes de A, la charte de C et l'analyse. J'ai aussi fait Carmelo et La Cantine.
- Les juges sont de la même famille de modèles que les créateurs.
- Douze maisons, une passe : les écarts faibles ne prouvent rien.
- Pas de photographie, donc la direction photographique n'est pas testée en image.

---

## Écarts et ajouts notés après la génération

1. La semaine 3 de B et C a d'abord été écrite par le créateur (gabarit), puis refaite par un agent neuf qui ne recevait que l'identité, C1, C2 et les nouveaux faits. C'est cette seconde version qui est jugée.
2. Deux fausses alertes du contrôle corrigées après la passe 1 : un numéro de rue lu comme des minutes, et « pas besoin de réserver » lu comme un bouton de réservation. La passe 1 a été mesurée à nouveau.
3. En A, la reprise de D12 permettait de changer le choix (couleurs, caractères), seul levier de cette approche.
4. Ajout hors protocole et non noté : deuxième et troisième cantines refaites avec la liste des idées déjà prises par les voisines (B et C).
5. Le seuil « maisons confondables » du programme (écart de couleur inférieur à 12 et au moins un caractère commun) a été fixé après avoir vu les rendus.
6. Le masquage du nom a laissé des virgules orphelines devant certaines adresses. Des juges les ont relevées à tort.
7. Un agent de l'essai mémoire (B, D05) a listé le dossier des polices, sans lire autre chose.
