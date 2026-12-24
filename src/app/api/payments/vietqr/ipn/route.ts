import { NextResponse } from "next/server";
import { handleVietqrIpn } from "@/server/vietqr";
import { findPayableOrder, settleOrderPaid } from "@/server/payment-settle";
import { rateLimit, clientKey } from "@/server/rate-limit";
import { resolveTenant, withDefaultTenant, wireTenantLookup } from "@/server/tenant";
import { runWithTenant } from "@/server/tenant-context";

/**
 * Webhook cổng trung gian (SePay/Casso…) gọi POST JSON về đây sau khi có tiền về.
 * Chữ ký: header `x-vietqr-signature` = HMAC-SHA256(raw body, VIETQR_WEBHOOK_SECRET).
 */
export async function POST(req: Request) {
  // Chống spam buộc server tính HMAC; gateway thật gọi rất thưa nên 60/phút/IP là dư.
  if (!(await rateLimit(clientKey(req, "ipn"), 60, 60_000)).ok) {
    return NextResponse.json({ ok: false, message: "Too many requests" }, { status: 429 });
  }
  wireTenantLookup(); // idempotent — webhook không đi qua root layout
  const host = req.headers.get("host") || "";
  const tenant = host ? await resolveTenant(host).catch(() => null) : null;
  // Webhook không tin Host tuyệt đối: không resolve được → DEFAULT_TENANT (T5).
  const run = <T,>(fn: () => T) => (tenant ? runWithTenant(tenant.slug, fn) : withDefaultTenant(fn));
  const result = await run(async () => {
    const raw = await req.text();
    return handleVietqrIpn(raw, req.headers.get("x-vietqr-signature") || "", {
      findOrder: findPayableOrder,
      markPaid: async (code, ref) => {
        await settleOrderPaid(code, { gateway: "vietqr", ref, message: "VietQR IPN: đã nhận tiền" });
      },
    });
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 401 });
}
