# 07 — Comparaison des fournisseurs

Prix publics lus le 22/12/2026, en dollars, hors taxes et hors remises de volume. **Aucune qualité comparée : rien n'a été généré.**

| Voie                                                           | Prix par image                                                                           | Pour quoi                                                         | Ce qui reste inconnu ou gênant                                     |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| **Traitement sur l'appareil** (notre prototype)                | 0 (calcul du téléphone)                                                                  | mesure, correction, recadrage                                     | ne sait pas détourer ni compléter                                  |
| [Photoroom](https://www.photoroom.com/api/pricing)             | détourage 0,02 ; édition 0,10                                                            | détourage propre                                                  | spécialisé ; conditions de données non lues                        |
| [Black Forest Labs](https://bfl.ai/pricing)                    | FLUX 3.1 1K 0,011 à 0,023 (promotion jusqu'au 31/12) ; extension 0,045 ; effacement 0,03 | édition et extension à l'unité, entreprise européenne (Allemagne) | conditions de données non lues                                     |
| [Google Gemini](https://ai.google.dev/gemini-api/docs/pricing) | 3.1 Flash Image 0,045 à 0,151 ; 3 Pro 0,134 à 0,24 ; Imagen 4 0,02 à 0,06 ; lot à −50 %  | génération et édition                                             | marque de provenance et conditions à vérifier pour l'usage visé    |
| [OpenAI](https://developers.openai.com/api/docs/pricing)       | gpt-image-2.6 au jeton (image 8 $ entrée, 30 $ sortie par million)                       | génération et édition                                             | prix par image non publié sur la page                              |
| Higgsfield ([06](06-HIGGSFIELD-RESEARCH.md))                   | 0,003 à 0,72                                                                             | un seul compte pour plusieurs modèles                             | intermédiaire de plus, entraînement par défaut, RGPD non documenté |

## Critères de choix, par ordre

1. **Le plat ne change pas** quand on ne demande pas qu'il change (édition avec masque, ou composition du plat original par-dessus le résultat).
2. Données : pas d'entraînement, effacement, accord de sous-traitance, lieu.
3. Marques de provenance conformes à l'article 50 de l'AI Act.
4. Coût **par image exploitable**, rejets compris.
5. Latence compatible avec un restaurateur sur son téléphone.
6. Remplaçable en une semaine.

## Position

- Garder une interface interne (`ImageProvider.transform(shotSpec)`, [08](08-PROMPT-ARCHITECTURE.md)) et ne brancher personne en V1.
- Pour un premier essai payant, comparer **trois** voies sur les mêmes 30 photos : un appel direct à un éditeur avec masque, le même besoin par Higgsfield, et la correction locale seule.
- Si Higgsfield n'apporte que le prix d'un modèle disponible en direct, préférer le direct : un sous-traitant de moins.

Le critère 1 peut être garanti **sans confiance dans le modèle** : détourer le plat, ne laisser le modèle produire que le fond, recoller les pixels d'origine. Les raccords, les ombres et la lumière deviennent alors les points à contrôler.
