-- Les QR déjà imprimés restent attribués à la source qr_code sans support.
ALTER TABLE "reservations" ADD COLUMN "qr_support" VARCHAR(32);
