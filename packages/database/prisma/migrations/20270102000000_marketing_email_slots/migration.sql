-- Plafond quotidien des e-mails marketing. Additive : aucune donnée existante touchée.
-- CreateTable
CREATE TABLE "marketing_email_slots" (
    "key" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketing_email_slots_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "marketing_email_slots_day_idx" ON "marketing_email_slots"("day");

-- Les e-mails marketing déjà partis le jour de la livraison gardent leur place.
INSERT INTO "marketing_email_slots" ("key", "day")
SELECT "id", "accepted_at"::date FROM "campaign_messages"
WHERE "channel" = 'EMAIL' AND "accepted_at" >= date_trunc('day', now() AT TIME ZONE 'utc')
UNION ALL
SELECT "source_id", "occurred_at"::date FROM "usage_events"
WHERE "source_type" IN ('marketing_campaign_test', 'reply_address_verification')
  AND "occurred_at" >= date_trunc('day', now() AT TIME ZONE 'utc')
ON CONFLICT DO NOTHING;
