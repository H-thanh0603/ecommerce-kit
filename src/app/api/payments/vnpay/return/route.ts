import { NextResponse } from "next/server";
import { verifyVnpay } from "@/server/vnpay";
import { orderCodeFromRef } from "@/lib/payment-ref";
import { tenantAppUrl } from "@/server/tenant-env";
import { prisma } from "@/server/db";
import { markPaymentFailed, settleOrderPaid } from "@/server/payment-settle";
import { withTenantHandler } from "@/server/request-tenant";

async function getHandler(req: Request) {
  const url = new URL(req.url);
  const query: Record<string, string> = {};
  url.searchParams.forEach((v, k) => {
    query[k] = v;
  });
  const app = await tenantAppUrl();
  const fail = (err: string) => NextResponse.redirect(`${app}/thanh-toan?err=${err}`);
  if (!verifyVnpay(query)) return fail("vnpay");
  const code = orderCodeFromRef(query.vnp_TxnRef);
  const order = code ? await prisma.order.findUnique({ where: { code } }) : null;
  if (!order) return fail("notfound");
  const amount = Math.floor(Number(query.vnp_Amount || "0") / 100);
  if (amount !== order.total) return fail("amount");
  const ok = query.vnp_ResponseCode === "00";
  if (!ok) {
    await markPaymentFailed(code);
    return fail("failed");
  }
  await settleOrderPaid(code, {
    gateway: "vnpay",
    ref: query.vnp_TransactionNo,
    txnRef: query.vnp_TxnRef,
    message: "VNPay: khách quay lại, đã nhận tiền",
  });
  return NextResponse.redirect(`${app}/dat-hang-thanh-cong?code=${code}`);
}

export const GET = withTenantHandler(getHandler);
