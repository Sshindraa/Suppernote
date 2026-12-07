-- Marqueur durable des relances de renvoi d'appel (J+1 / J+3 / J+7) : un palier ne part qu'une fois
-- dans la vie du restaurant, même si `onboarding_completed_at` bouge après un PATCH d'onboarding.
-- Migration strictement additive : aucune suppression, aucune modification de colonne existante.

-- CreateTable
CREATE TABLE "forwarding_relance_sends" (
    "id" TEXT NOT NULL,
    "restaurant_id" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "anchor_at" TIMESTAMP(3) NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "forwarding_relance_sends_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "forwarding_relance_sends_restaurant_id_idx" ON "forwarding_relance_sends"("restaurant_id");

-- CreateIndex
CREATE UNIQUE INDEX "forwarding_relance_sends_restaurant_id_step_key" ON "forwarding_relance_sends"("restaurant_id", "step");

-- AddForeignKey
ALTER TABLE "forwarding_relance_sends" ADD CONSTRAINT "forwarding_relance_sends_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
