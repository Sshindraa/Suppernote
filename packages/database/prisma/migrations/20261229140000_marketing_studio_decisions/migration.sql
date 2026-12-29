-- Additive : les choix « Garder » de la page Marketing. Aucune donnée existante n'est touchée.
CREATE TABLE "marketing_studio_decisions" (
    "campaign_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "circumstances" TEXT NOT NULL,
    "decided_by_hash" TEXT NOT NULL,
    "decided_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketing_studio_decisions_pkey" PRIMARY KEY ("campaign_id", "kind", "subject")
);

ALTER TABLE "marketing_studio_decisions" ADD CONSTRAINT "marketing_studio_decisions_campaign_id_fkey"
    FOREIGN KEY ("campaign_id") REFERENCES "marketing_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
