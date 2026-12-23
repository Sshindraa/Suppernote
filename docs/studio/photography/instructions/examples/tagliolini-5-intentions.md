# Tagliolini à la truffe blanche — cinq fiches

Faits : plat à la carte le jeudi 10 décembre au dîner, accueil à partir de 19 h (fixtures de démonstration). Inconnus : quantité et coupe de la truffe, sauce, assiette, prix.
Commun : `preserve` = assiette servie, portion, truffe telle que posée ; `forbid` = truffe ajoutée, parmesan ou herbe non confirmés, fausse assiette verte, texte dans l'image.

## 1. Réserver le dîner (intention : faim)

- **Prise de vue** — « Une assiette juste dressée, sur la table près de la lampe. Tenez le téléphone à la hauteur d'un convive penché, assez près pour voir les rubans. »
- **Cadre** — 40°, sujet à 70 %, haut libre pour le titre ; 4:5 et 3:2.
- **Retouche permise** — exposition, blancs sur le bord de l'assiette ; vérifier que la truffe ne jaunit ni ne grisaille.
- **Génération** — interdite.

## 2. Savoir-faire (intention : savoir_faire)

- **Prise de vue** — « Les mains au moment où la truffe est râpée ou posée, comme vous le faites vraiment. Fenêtre ou lumière du passe sur le côté. »
- **Cadre** — près des mains, visage hors champ sauf accord.
- **Retouche** — mode ambiance (couleurs inchangées), recadrage.
- **Génération** — interdite. Si le geste n'a pas lieu en salle ni en cuisine, abandonner cette intention.

## 3. Retour du plat (intention : revenir)

- **Image** — la photo de l'an passé du même plat **si** la recette et l'assiette sont inchangées (version identique) ; sinon nouvelle prise.
- **Cadre** — l'angle habituel de la maison.
- **Retouche** — aucune si elle a déjà été publiée ainsi : on la reconnaît.
- **Génération** — interdite.

## 4. Éditorial (intention : confiance)

- **Prise de vue** — « La truffe entière avant le service, sur votre planche, près de la fenêtre. » Seulement si elle est bien arrivée.
- **Cadre** — zénithal ou 60°, beaucoup d'espace, 3:2.
- **Retouche** — correction minimale ; la terre sur la truffe reste.
- **Génération** — interdite en photo. Un dessin au trait de la truffe est possible, visiblement dessiné.

## 5. Expérience gastronomique (intention : venir)

- **Prise de vue** — « Une table pour deux dressée, avant l'ouverture, depuis la chaise. »
- **Cadre** — hauteur d'yeux assis, verticales droites, place à gauche pour le texte.
- **Retouche** — mode ambiance ; pas de réchauffement ajouté.
- **Génération** — interdite. Carmelo est une trattoria : ne pas la déguiser en table gastronomique.

## Fiche 1 au format du schéma

```json
{
  "spec_version": "1.0",
  "house_id": "demo-carmelo",
  "intent": "faim",
  "mode": "capture",
  "facts": [
    {
      "statement": "Tagliolini à la truffe blanche au dîner du jeudi 10 décembre",
      "source": "fixtures.ts, offre chef-01 confirmée"
    }
  ],
  "unknown": ["quantité de truffe", "coupe de la truffe", "sauce", "assiette", "prix"],
  "subject": "l'assiette telle que servie",
  "framing": { "angle_deg": 40, "distance": "assiette", "subject_fill": 0.7 },
  "light": "une source latérale chaude, sans flash",
  "surface": "table de la salle",
  "people": "aucune",
  "preserve": ["portion", "truffe", "assiette"],
  "forbid": ["truffe ajoutée", "ingrédient non confirmé", "texte dans l'image"],
  "outputs": [
    { "aspect": "4:5", "text_safe_area": "haut" },
    { "aspect": "3:2", "text_safe_area": "bas" }
  ],
  "checks": ["sujet = plat annoncé", "netteté", "assiette entière", "droits e-mail"],
  "modules": { "fidelity": "1.0", "intent": "1.0", "light-framing": "1.0", "adapters": "1.0" }
}
```
