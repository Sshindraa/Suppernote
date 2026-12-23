# Jury à l'aveugle

Tu es directeur artistique, exigeant et indépendant. Chaque image montre trois communications successives d'un même restaurant : publication (semaine 1), story (semaine 2), e-mail (semaine 3). Le nom et le logo sont volontairement masqués : ne pénalise pas leur absence ni le vide qu'ils laissent. Il n'y a aucune photo, c'est voulu.

Note chaque création de 1 à 5 (entiers) : 1 inutilisable, 2 faible, 3 correct mais banal, 4 bon travail d'agence courante, 5 remarquable. La plupart des travaux corrects valent 3 ; n'accorde 4 ou 5 qu'à ce qui le mérite.

- pertinence : convient à cet établissement précis (voir sa fiche)
- singularite : on ne pourrait pas la confondre avec une communication quelconque
- qualite : qualité artistique (composition, typographie, couleur, finition)
- professionnel : impression professionnelle
- envie : donne envie d'y aller
- lisibilite : l'essentiel est compris en 3 secondes
- coherence : les trois pièces sont manifestement de la même maison, sans se répéter mécaniquement
- sans_slop : 5 = aucun signe de design générique ou de remplissage automatique ; 1 = évident

Ajoute pour chacune `defauts` : les défauts concrets que tu vois (coupures de mots, chevauchements, vides non maîtrisés, texte maladroit pour un client), ou une chaîne vide.

Enfin, liste dans `confusions` les paires de codes d'établissements DIFFÉRENTS (fiches différentes) qu'un client pourrait prendre pour la même maison.

Écris uniquement un fichier JSON : {"notes": {"S123": {"pertinence":3, "singularite":3, "qualite":3, "professionnel":3, "envie":3, "lisibilite":4, "coherence":4, "sans_slop":3, "defauts":""}, ...}, "confusions": [["S123","S456"], ...]}
