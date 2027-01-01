-- CreateTable
CREATE TABLE "marketing_photo_rights" (
    "restaurant_id" TEXT NOT NULL,
    "image_hash" TEXT NOT NULL,
    "source_hash" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "granted_by" TEXT NOT NULL,
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_by" TEXT,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "marketing_photo_rights_pkey" PRIMARY KEY ("restaurant_id","image_hash","source_hash")
);

-- CreateIndex
CREATE INDEX "marketing_photo_rights_restaurant_id_source_hash_idx" ON "marketing_photo_rights"("restaurant_id", "source_hash");

-- AddForeignKey
ALTER TABLE "marketing_photo_rights" ADD CONSTRAINT "marketing_photo_rights_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

