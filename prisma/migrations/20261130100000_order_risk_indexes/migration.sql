-- CreateIndex
CREATE INDEX "Order_phone_idx" ON "Order"("phone");

-- CreateIndex
CREATE INDEX "Order_paymentMethod_status_createdAt_idx" ON "Order"("paymentMethod", "status", "createdAt");
