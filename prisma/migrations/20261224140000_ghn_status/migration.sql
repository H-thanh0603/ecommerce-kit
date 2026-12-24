-- Trạng thái vận đơn GHN gần nhất (webhook) + mốc thời gian của GHN để bỏ callback đến trễ.
ALTER TABLE "Order" ADD COLUMN "ghnStatus" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Order" ADD COLUMN "ghnStatusAt" TIMESTAMP(3);
CREATE INDEX "Order_ghnOrderCode_idx" ON "Order"("ghnOrderCode");
