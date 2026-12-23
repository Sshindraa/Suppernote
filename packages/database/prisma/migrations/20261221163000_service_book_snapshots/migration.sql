-- Agrégats immuables du carnet par service et échéance (Mémoire 01).
-- Migration additive : aucune donnée existante modifiée, aucune reprise historique.

CREATE TYPE "ServiceBookDeadline" AS ENUM ('J_MINUS_2', 'J_MINUS_1', 'H_MINUS_2');

CREATE TABLE "service_book_snapshots" (
    "id" TEXT NOT NULL,
    "restaurant_id" TEXT NOT NULL,
    "operating_date" VARCHAR(10) NOT NULL,
    "service_id" VARCHAR(64) NOT NULL,
    "deadline" "ServiceBookDeadline" NOT NULL,
    "definition_version" INTEGER NOT NULL DEFAULT 1,
    "comparison_fingerprint" VARCHAR(64) NOT NULL,
    "comparison_params" JSONB NOT NULL,
    "planned_at" TIMESTAMP(3) NOT NULL,
    "measured_at" TIMESTAMP(3) NOT NULL,
    "delay_seconds" INTEGER NOT NULL,
    "confirmed_reservations" INTEGER NOT NULL,
    "confirmed_covers" INTEGER NOT NULL,
    "pending_reservations" INTEGER NOT NULL,
    "pending_covers" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "service_book_snapshots_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "service_book_snapshots_non_negative_check" CHECK (
        "delay_seconds" >= 0
        AND "confirmed_reservations" >= 0
        AND "confirmed_covers" >= 0
        AND "pending_reservations" >= 0
        AND "pending_covers" >= 0
    ),
    CONSTRAINT "service_book_snapshots_definition_version_check" CHECK ("definition_version" >= 1)
);

CREATE UNIQUE INDEX "service_book_snapshots_restaurant_service_deadline_key"
    ON "service_book_snapshots"("restaurant_id", "service_id", "deadline");

CREATE INDEX "service_book_snapshots_comparison_idx"
    ON "service_book_snapshots"("restaurant_id", "comparison_fingerprint", "deadline", "operating_date" DESC);

CREATE INDEX "service_book_snapshots_operating_date_idx"
    ON "service_book_snapshots"("restaurant_id", "operating_date");

ALTER TABLE "service_book_snapshots"
    ADD CONSTRAINT "service_book_snapshots_restaurant_id_fkey"
    FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Le premier relevé valide est immuable : UPDATE interdit au niveau base.
-- DELETE reste possible pour la purge de rétention future (24 mois à arbitrer).
CREATE OR REPLACE FUNCTION "service_book_snapshots_immutable"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'service_book_snapshots is immutable (UPDATE forbidden)';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "service_book_snapshots_immutable_trigger"
    BEFORE UPDATE ON "service_book_snapshots"
    FOR EACH ROW EXECUTE FUNCTION "service_book_snapshots_immutable"();
