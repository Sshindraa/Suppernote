# Retenir « Garder ce prix » et « Garder les dates » (proposition, rien d'appliqué)

Aujourd'hui ces deux choix vivent dans l'onglet : ils sont oubliés au rechargement et invisibles sur un
autre appareil. La page le dit à l'écran. Les retenir demande une migration : elle attend un accord.

## Règle

Un choix reste acquis tant que ce qui l'a motivé est identique. Dès que cela change, la question revient.

| Choix            | Ce qui est retenu (empreinte)                                             | La question revient si                                |
| ---------------- | ------------------------------------------------------------------------- | ----------------------------------------------------- |
| Garder ce prix   | plat, prix de la carte, montants écrits dans l'annonce                    | la carte change (19 € puis 22 €) ou le message change |
| Garder les dates | les deux annonces, leurs deux dates d'envoi, le nombre de clients communs | une date ou le public commun change                   |

## Migration proposée (ajout seul, aucune donnée modifiée)

```sql
CREATE TABLE "marketing_studio_decisions" (
  "campaign_id"     TEXT NOT NULL,
  "kind"            TEXT NOT NULL,
  "circumstances"   TEXT NOT NULL,
  "decided_by_hash" TEXT NOT NULL,
  "decided_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "marketing_studio_decisions_pkey" PRIMARY KEY ("campaign_id", "kind"),
  CONSTRAINT "marketing_studio_decisions_campaign_id_fkey" FOREIGN KEY ("campaign_id")
    REFERENCES "marketing_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
```

Une table à part, et non une colonne sur la campagne : écrire sur la campagne change `updatedAt`, que le
worker et la correction de prix comparent avant d'agir, et qui date aussi les brouillons oubliés.

## Fonctionnement

- `POST /marketing/studio/decisions` avec l'annonce, le choix et l'empreinte affichée. Le serveur la
  recalcule et refuse (409) si elle a changé entre-temps.
- La lecture Studio ne masque une question que si l'empreinte enregistrée est égale à l'empreinte du moment.
- Deux questions seulement peuvent être masquées : l'écart de prix (« à relire ») et le public commun.

## Ce qu'un choix retenu ne fait jamais

Il ne masque aucun obstacle, ne change ni le consentement, ni les désinscriptions, ni les exclusions, ni
la règle des sept jours. Le worker ne lit pas cette table.

## Retour arrière

Désactiver la nouvelle page laisse les lignes inutilisées. La table peut être supprimée sans toucher aux
annonces.
