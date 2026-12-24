import { NextResponse } from "next/server";
import { handlePayosWebhook } from "@/server/payos";
import { findPayableOrder, flagDuplicatePayment, settleOrderPaid } from "@/server/payment-settle";
import { rateLimit, clientKey } from "@/server/rate-limit";
import { resolveTenant, withDefaultTenant, wireTenantLookup } from "@/server/tenant";
import { runWithTenant } from "@/server/tenant-context";

/** PayOS gọi POST JSON về đây khi giao dịch VietQR hoàn tất. */
export async function POST(req: Request) {
  if (!(await rateLimit(clientKey(req, "ipn"), 60, 60_000)).ok) {
    return NextResponse.json({ ok: false, message: "Too many requests" }, { status: 429 });
  }
  wireTenantLookup();
  const host = req.headers.get("host") || "";
  const tenant = host ? await resolveTenant(host).catch(() => null) : null;
  const run = <T,>(fn: () => T) => (tenant ? runWithTenant(tenant.slug, fn) : withDefaultTenant(fn));

  const result = await run(async () => {
    const body = await req.json().catch(() => ({}));
    const r = await handlePayosWebhook(body, {
      findOrder: findPayableOrder,
      markPaid: async (code, ref) => {
        await settleOrderPaid(code, { gateway: "payos", ref, message: "PayOS webhook: đã nhận tiền" });
      },
    });
    if (r.alreadyPaid && r.orderCode) await flagDuplicatePayment(r.orderCode, { gateway: "payos", ref: r.ref });
    return r;
  });

  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
