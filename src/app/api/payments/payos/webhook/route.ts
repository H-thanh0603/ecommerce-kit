import { NextResponse } from "next/server";
import { handlePayosWebhook } from "@/server/payos";
import { logOrderEventByCode } from "@/server/order-events";
import { prisma } from "@/server/db";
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
    let updatedCount = 0;
    const r = await handlePayosWebhook(body, {
      findOrder: async (code) =>
        prisma.order.findUnique({ where: { code }, select: { code: true, total: true, paymentStatus: true } }),
      markPaid: async (code, ref) => {
        const res = await prisma.order.updateMany({
          where: { code, paymentStatus: { not: "paid" } },
          data: { paymentStatus: "paid", paymentRef: ref },
        });
        updatedCount = res.count;
      },
    });
    if (r.ok && r.paid && r.orderCode && updatedCount > 0) {
      await logOrderEventByCode(r.orderCode, "payment", `PayOS webhook: ${r.message}`);
      const { dispatchWebhooks } = await import("@/server/webhooks");
      await dispatchWebhooks("order.paid", { code: r.orderCode, gateway: "payos" });
    }
    return r;
  });

  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
