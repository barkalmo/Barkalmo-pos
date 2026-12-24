ALTER TABLE "Sale"
  ADD COLUMN "loyaltyDiscount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "loyaltyPointsRedeemed" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Sale"
  ADD CONSTRAINT "Sale_loyaltyDiscount_nonnegative" CHECK ("loyaltyDiscount" >= 0),
  ADD CONSTRAINT "Sale_loyaltyPointsRedeemed_nonnegative" CHECK ("loyaltyPointsRedeemed" >= 0);
