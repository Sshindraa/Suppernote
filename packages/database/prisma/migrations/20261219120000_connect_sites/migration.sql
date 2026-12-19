CREATE TABLE "connect_sites" (
  "restaurant_id" TEXT PRIMARY KEY REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "draft" JSONB,
  "published" JSONB,
  "history" JSONB NOT NULL DEFAULT '[]',
  "updated_at" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "connect_addresses" (
  "address" TEXT PRIMARY KEY,
  "restaurant_id" TEXT NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "connect_addresses_restaurant_id_idx" ON "connect_addresses" ("restaurant_id");
