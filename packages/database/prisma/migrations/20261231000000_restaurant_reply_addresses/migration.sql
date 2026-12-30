-- Adresse de réponse confirmée, une ligne par établissement. Additive : aucune donnée existante touchée.
-- CreateTable
CREATE TABLE "restaurant_reply_addresses" (
    "restaurant_id" TEXT NOT NULL,
    "verified_email" TEXT,
    "verified_at" TIMESTAMP(3),
    "pending_email" TEXT,
    "pending_token_hash" TEXT,
    "pending_expires_at" TIMESTAMP(3),
    "confirmed_token_hash" TEXT,
    "sent_at" TIMESTAMP(3),
    "sent_count" INTEGER NOT NULL DEFAULT 0,
    "window_started_at" TIMESTAMP(3),

    CONSTRAINT "restaurant_reply_addresses_pkey" PRIMARY KEY ("restaurant_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "restaurant_reply_addresses_pending_token_hash_key" ON "restaurant_reply_addresses"("pending_token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "restaurant_reply_addresses_confirmed_token_hash_key" ON "restaurant_reply_addresses"("confirmed_token_hash");

-- AddForeignKey
ALTER TABLE "restaurant_reply_addresses" ADD CONSTRAINT "restaurant_reply_addresses_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

