-- Fermetures exceptionnelles par date : colonne additive, valeur par défaut vide, aucune suppression.
ALTER TABLE "restaurants" ADD COLUMN "closures" JSONB NOT NULL DEFAULT '[]';
