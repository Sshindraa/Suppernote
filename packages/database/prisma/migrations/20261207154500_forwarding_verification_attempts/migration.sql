-- CreateTable
CREATE TABLE "forwarding_verification_attempts" (
    "id" TEXT NOT NULL,
    "restaurant_id" TEXT NOT NULL,
    "from_number" TEXT NOT NULL,
    "dialed_number" TEXT NOT NULL,
    "outbound_call_control_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "verified_at" TIMESTAMP(3),
    "inbound_call_leg_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "forwarding_verification_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "forwarding_verification_attempts_outbound_call_control_id_key" ON "forwarding_verification_attempts"("outbound_call_control_id");

-- CreateIndex
CREATE INDEX "fwd_verification_restaurant_created_idx" ON "forwarding_verification_attempts"("restaurant_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "fwd_verification_status_expires_idx" ON "forwarding_verification_attempts"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "forwarding_verification_attempts" ADD CONSTRAINT "forwarding_verification_attempts_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
