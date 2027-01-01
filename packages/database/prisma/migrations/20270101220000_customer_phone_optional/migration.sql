-- Un abonné aux nouvelles n'a qu'une adresse e-mail. Toutes les autres saisies exigent toujours un numéro.
-- Retour arrière : impossible tant qu'une fiche sans numéro existe (l'ancien code ne sait pas la lire).
ALTER TABLE "customers" ALTER COLUMN "phone" DROP NOT NULL;
