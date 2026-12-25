CREATE TABLE "_ProductToPromotion" (
  "A" TEXT NOT NULL,
  "B" TEXT NOT NULL
);

CREATE UNIQUE INDEX "_ProductToPromotion_AB_unique"
  ON "_ProductToPromotion"("A", "B");

CREATE INDEX "_ProductToPromotion_B_index"
  ON "_ProductToPromotion"("B");

ALTER TABLE "_ProductToPromotion"
  ADD CONSTRAINT "_ProductToPromotion_A_fkey"
  FOREIGN KEY ("A") REFERENCES "Product"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "_ProductToPromotion"
  ADD CONSTRAINT "_ProductToPromotion_B_fkey"
  FOREIGN KEY ("B") REFERENCES "Promotion"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
