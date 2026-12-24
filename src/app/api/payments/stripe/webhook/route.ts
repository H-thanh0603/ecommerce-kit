import { NextResponse } from "next/server";
import { handleStripeWebhook } from "@/server/stripe";
import { findPayableOrder, flagDuplicatePayment, markPaymentFailed, settleOrderPaid } from "@/server/payment-settle";
import { rateLimit, clientKey } from "@/server/rate-limit";
import { resolveTenant, withDefaultTenant, wireTenantLookup } from "@/server/tenant";
import { runWithTenant } from "@/server/tenant-context";

/** Stripe gọi POST raw JSON kèm header `stripe-signature` về đây. */
export async function POST(req: Request) {
  if (!(await rateLimit(clientKey(req, "ipn"), 60, 60_000)).ok) {
    return NextResponse.json({ ok: false, message: "Too many requests" }, { status: 429 });
  }
  wireTenantLookup();
  const host = req.headers.get("host") || "";
  const tenant = host ? await resolveTenant(host).catch(() => null) : null;
  const run = <T,>(fn: () => T) => (tenant ? runWithTenant(tenant.slug, fn) : withDefaultTenant(fn));

  const rawBody = await req.text();
  const sig = req.headers.get("stripe-signature");

  const result = await run(async () => {
    const r = await handleStripeWebhook(rawBody, sig, {
      findOrder: findPayableOrder,
      markPaid: async (code, ref) => {
        await settleOrderPaid(code, { gateway: "stripe", ref, message: "Stripe webhook: đã nhận tiền" });
      },
      markFailed: markPaymentFailed,
    });
    if (r.alreadyPaid && r.orderCode) await flagDuplicatePayment(r.orderCode, { gateway: "stripe", ref: r.ref });
    return r;
  });

  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
