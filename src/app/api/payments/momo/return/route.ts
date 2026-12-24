import { NextResponse } from "next/server";
import { verifyMomoIpn } from "@/server/momo";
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
  if (!verifyMomoIpn(query)) return fail("momo");
  const code = orderCodeFromRef(query.orderId);
  const order = code ? await prisma.order.findUnique({ where: { code } }) : null;
  if (!order) return fail("notfound");
  if (Number(query.amount) !== order.total) return fail("amount");
  const ok = query.resultCode === "0";
  if (!ok) {
    await markPaymentFailed(code);
    return fail("failed");
  }
  await settleOrderPaid(code, { gateway: "momo", ref: query.transId, message: "MoMo: khách quay lại, đã nhận tiền" });
  return NextResponse.redirect(`${app}/dat-hang-thanh-cong?code=${code}`);
}

export const GET = withTenantHandler(getHandler);
