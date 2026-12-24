# Prompts du harnais d'eval contenu

`baseline.md` et `variant-cta.md` ne sont pas publiés dans ce dépôt : ce sont des copies d'un
outil de rédaction tiers. Pour lancer le harnais, placez votre propre prompt ici et passez-le avec
`--prompt`.

## `baseline.md` — ce qui est mesuré

Copie **verbatim** du skill growth `copywriting`, sans retouche :

- source : `~/.hermes/profiles/suppernote-growth/skills/copywriting/SKILL.md`
- version : v2.3.6, 15 238 octets
- sha256 : `86dc0466…9d01`
- copié le 2026-12-06

Toute modification de ce fichier change ce que mesure la baseline : mettre à jour cette fiche
dans le même commit, avec le nouveau sha256.

### Limite connue (à lire avant d'interpréter les scores)

Ce skill est écrit en anglais et cible la **copie de pages web** (homepage, landing, pricing).
Il renvoie explicitement ailleurs pour les e-mails (« For emails, see emails »), et le profil
`suppernote-growth` n'a **pas** de skill d'e-mails de cycle de vie. Or les 25 cas du harnais sont
des e-mails/SMS transactionnels Suppernote : la baseline mesure donc « le skill copywriting actuel,
appliqué à une tâche qu'il délègue », ce qui est exactement l'écart à documenter, pas un bug.
Si le score de la baseline est bas, la première conclusion à en tirer est qu'il manque un skill
d'e-mails, pas que le modèle écrit mal.

## `variant-cta.md` — la variante testée

Le même skill, **plus** un contrat de sortie de 4 règles (un seul CTA, plafond de caractères,
aucun fait non fourni, aucun commentaire méta). Une seule variable change par rapport à la
baseline : c'est la règle du guide (« un changement à la fois »).
