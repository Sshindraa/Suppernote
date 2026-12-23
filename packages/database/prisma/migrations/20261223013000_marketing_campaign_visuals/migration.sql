-- Additive : habillage facultatif d'une campagne e-mail (photo, identité de la maison).
CREATE TABLE "marketing_campaign_visuals" (
    "campaign_id" TEXT NOT NULL,
    "photo_data_url" TEXT,
    "house" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketing_campaign_visuals_pkey" PRIMARY KEY ("campaign_id")
);

ALTER TABLE "marketing_campaign_visuals" ADD CONSTRAINT "marketing_campaign_visuals_campaign_id_fkey"
    FOREIGN KEY ("campaign_id") REFERENCES "marketing_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
