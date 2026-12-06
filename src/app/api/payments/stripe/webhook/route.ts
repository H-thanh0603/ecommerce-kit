import { NextResponse } from "next/server";
import { handleStripeWebhook } from "@/server/stripe";
import { logOrderEventByCode } from "@/server/order-events";
import { prisma } from "@/server/db";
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
    let updatedCount = 0;
    const r = await handleStripeWebhook(rawBody, sig, {
      findOrder: async (code) =>
        prisma.order.findUnique({ where: { code }, select: { code: true, total: true, paymentStatus: true } }),
      markPaid: async (code, ref) => {
        const res = await prisma.order.updateMany({
          where: { code, paymentStatus: { not: "paid" } },
          data: { paymentStatus: "paid", paymentRef: ref },
        });
        updatedCount = res.count;
      },
      markFailed: async (code) => {
        await prisma.order.updateMany({
          where: { code, paymentStatus: { not: "paid" } },
          data: { paymentStatus: "failed" },
        });
      },
    });
    if (r.ok && r.paid && r.orderCode && updatedCount > 0) {
      await logOrderEventByCode(r.orderCode, "payment", `Stripe webhook: ${r.message}`);
      const { dispatchWebhooks } = await import("@/server/webhooks");
      await dispatchWebhooks("order.paid", { code: r.orderCode, gateway: "stripe" });
    }
    return r;
  });

  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
