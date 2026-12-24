-- Giá vốn. NULL = chưa nhập (báo cáo lãi tách riêng, không coi là 0).
ALTER TABLE "Product" ADD COLUMN "costPrice" INTEGER;
ALTER TABLE "Sku" ADD COLUMN "costPrice" INTEGER;
-- Chụp giá vốn + đơn vị lúc bán: đổi giá nhập sau này không làm sai lãi đơn cũ.
ALTER TABLE "OrderItem" ADD COLUMN "costPrice" INTEGER;
ALTER TABLE "OrderItem" ADD COLUMN "unit" TEXT NOT NULL DEFAULT 'cai';
UPDATE "OrderItem" i SET "unit" = p."unit" FROM "Product" p WHERE p."id" = i."productId" AND p."unit" <> 'cai';
