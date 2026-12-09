-- Secours « le gérant appelle », diagnostics à trois causes et audit de coût :
-- uniquement des colonnes additives sur la table créée en 20261207154500. Aucun DROP, aucune
-- donnée existante modifiée. L'empreinte du numéro attendu (ligne de vérification Suppernote ou
-- mobile du gérant) remplace tout numéro en clair : la table ne stocke aucun numéro complet.

-- AlterTable
ALTER TABLE "forwarding_verification_attempts"
    ADD COLUMN "origin" TEXT NOT NULL DEFAULT 'suppernote',
    ADD COLUMN "expected_caller_hash" TEXT,
    ADD COLUMN "outbound_answered_at" TIMESTAMP(3),
    ADD COLUMN "outbound_hangup_cause" TEXT,
    ADD COLUMN "carrier_rejected" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "duration_seconds" INTEGER,
    ADD COLUMN "estimated_cost_eur" DECIMAL(18,6);

-- CreateIndex
CREATE INDEX "fwd_verification_origin_status_idx" ON "forwarding_verification_attempts"("origin", "status");
