import { NextResponse } from "next/server";
import { handleMomoIpn } from "@/server/momo";
import { findPayableOrder, flagDuplicatePayment, markPaymentFailed, settleOrderPaid } from "@/server/payment-settle";
import { rateLimit, clientKey } from "@/server/rate-limit";
import { resolveTenant, withDefaultTenant, wireTenantLookup } from "@/server/tenant";
import { runWithTenant } from "@/server/tenant-context";

/** MoMo gọi POST JSON về đây sau khi khách trả. */
export async function POST(req: Request) {
  if (!(await rateLimit(clientKey(req, "ipn"), 60, 60_000)).ok) {
    return NextResponse.json({ ok: false, message: "Too many requests" }, { status: 429 });
  }
  wireTenantLookup(); // idempotent — IPN không đi qua root layout
  const host = req.headers.get("host") || "";
  const tenant = host ? await resolveTenant(host).catch(() => null) : null;
  // IPN không tin Host tuyệt đối: không resolve được → DEFAULT_TENANT (T5).
  const run = <T,>(fn: () => T) => (tenant ? runWithTenant(tenant.slug, fn) : withDefaultTenant(fn));
  const result = await run(async () => {
    const data = await req.json().catch(() => ({}));
    const r = await handleMomoIpn(data, {
      findOrder: findPayableOrder,
      markPaid: async (code, transId) => {
        await settleOrderPaid(code, { gateway: "momo", ref: transId, message: "MoMo IPN: đã nhận tiền" });
      },
      markFailed: markPaymentFailed,
    });
    if (r.alreadyPaid && r.orderCode && Number(data.resultCode) === 0) {
      await flagDuplicatePayment(r.orderCode, { gateway: "momo", ref: String(data.transId || "") });
    }
    return r;
  });
  return NextResponse.json(result);
}
