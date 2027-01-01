-- Un abonné aux nouvelles n'a qu'une adresse e-mail. Toutes les autres saisies exigent toujours un numéro.
-- Retour arrière : impossible tant qu'une fiche sans numéro existe (l'ancien code ne sait pas la lire).
ALTER TABLE "customers" ALTER COLUMN "phone" DROP NOT NULL;

-- Une seule fiche d'abonné active par établissement et par adresse, quel que soit le code qui écrit.
CREATE UNIQUE INDEX "customers_subscriber_email_key" ON "customers"("restaurant_id", "email_normalized")
  WHERE "phone" IS NULL AND "merged_into_id" IS NULL AND "archived_at" IS NULL;
