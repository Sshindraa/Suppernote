-- Additif : les comptes existants restent à false, donc inchangés.
ALTER TABLE "restaurant_accounts" ADD COLUMN "subscription_required" BOOLEAN NOT NULL DEFAULT false;
