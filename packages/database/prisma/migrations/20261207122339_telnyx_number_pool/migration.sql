-- CreateTable
CREATE TABLE "telnyx_numbers" (
    "id" TEXT NOT NULL,
    "phone_number" TEXT NOT NULL,
    "telnyx_phone_number_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'FREE',
    "restaurant_id" TEXT,
    "assigned_at" TIMESTAMP(3),
    "quarantine_reason" TEXT,
    "activation_attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telnyx_numbers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "telnyx_numbers_phone_number_key" ON "telnyx_numbers"("phone_number");

-- CreateIndex
CREATE UNIQUE INDEX "telnyx_numbers_telnyx_phone_number_id_key" ON "telnyx_numbers"("telnyx_phone_number_id");

-- CreateIndex
CREATE UNIQUE INDEX "telnyx_numbers_restaurant_id_key" ON "telnyx_numbers"("restaurant_id");

-- CreateIndex
CREATE INDEX "telnyx_numbers_status_idx" ON "telnyx_numbers"("status");

-- AddForeignKey
ALTER TABLE "telnyx_numbers" ADD CONSTRAINT "telnyx_numbers_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
