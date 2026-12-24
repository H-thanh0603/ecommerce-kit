import { NextResponse } from "next/server";
import { handleSepayWebhook } from "@/server/sepay";
import { findPayableOrder, settleOrderPaid } from "@/server/payment-settle";
import { rateLimit, clientKey } from "@/server/rate-limit";
import { resolveTenant, withDefaultTenant, wireTenantLookup } from "@/server/tenant";
import { runWithTenant } from "@/server/tenant-context";

export async function POST(req: Request) {
  if (!(await rateLimit(clientKey(req, "ipn"), 60, 60_000)).ok) {
    return NextResponse.json({ ok: false, message: "Too many requests" }, { status: 429 });
  }
  wireTenantLookup(); // idempotent — webhook không đi qua root layout
  const host = req.headers.get("host") || "";
  const tenant = host ? await resolveTenant(host).catch(() => null) : null;
  // Webhook không tin Host tuyệt đối: không resolve được → DEFAULT_TENANT (T5).
  const run = <T,>(fn: () => T) => (tenant ? runWithTenant(tenant.slug, fn) : withDefaultTenant(fn));
  const result = await run(async () => {
    const body = await req.json().catch(() => ({}));
    return handleSepayWebhook({ authorization: req.headers.get("authorization") || "" }, body, {
      findOrder: findPayableOrder,
      markPaid: async (code, ref) => {
        await settleOrderPaid(code, { gateway: "sepay", ref, message: `SePay: đã gạch đơn ${code}` });
      },
    });
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 401 });
}
