ALTER TABLE "Organization"
  ADD COLUMN "currencyCode" VARCHAR(3) NOT NULL DEFAULT 'KES',
  ADD COLUMN "timeZone" TEXT NOT NULL DEFAULT 'Africa/Nairobi';
