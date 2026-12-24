import { NextResponse } from "next/server";
import { orderCodeFromRef } from "@/lib/payment-ref";
import { handleVnpayIpn } from "@/server/vnpay";
import { findPayableOrder, flagDuplicatePayment, markPaymentFailed, settleOrderPaid } from "@/server/payment-settle";
import { resolveTenant, withDefaultTenant, wireTenantLookup } from "@/server/tenant";
import { runWithTenant } from "@/server/tenant-context";

export async function GET(req: Request) {
  wireTenantLookup(); // idempotent — IPN không đi qua root layout
  const host = req.headers.get("host") || "";
  const tenant = host ? await resolveTenant(host).catch(() => null) : null;
  // IPN không tin Host tuyệt đối: không resolve được → DEFAULT_TENANT (T5).
  const run = <T,>(fn: () => T) => (tenant ? runWithTenant(tenant.slug, fn) : withDefaultTenant(fn));
  const result = await run(async () => {
    const url = new URL(req.url);
    const query: Record<string, string> = {};
    url.searchParams.forEach((v, k) => {
      query[k] = v;
    });
    const ref = query.vnp_TransactionNo || "";
    const r = await handleVnpayIpn(query, {
      findOrder: findPayableOrder,
      markPaid: (code) => settleOrderPaid(code, { gateway: "vnpay", ref, txnRef: query.vnp_TxnRef, message: "VNPay IPN: đã nhận tiền" }),
      markFailed: markPaymentFailed,
    });
    if (r.RspCode === "02" && query.vnp_ResponseCode === "00") {
      await flagDuplicatePayment(orderCodeFromRef(query.vnp_TxnRef), { gateway: "vnpay", ref });
    }
    return r;
  });
  return NextResponse.json(result);
}
