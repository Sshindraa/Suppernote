-- Mémoire artistique d'une maison, une ligne par établissement. Additive : aucune donnée existante touchée.
CREATE TABLE "house_profiles" (
    "restaurant_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "data" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "house_profiles_pkey" PRIMARY KEY ("restaurant_id")
);

ALTER TABLE "house_profiles" ADD CONSTRAINT "house_profiles_restaurant_id_fkey"
    FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
