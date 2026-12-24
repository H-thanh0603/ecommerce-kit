import { NextResponse } from "next/server";
import { handleGhnWebhook } from "@/server/ghn-webhook";
import { rateLimit, clientKey } from "@/server/rate-limit";
import { resolveTenant, withDefaultTenant, wireTenantLookup } from "@/server/tenant";
import { runWithTenant } from "@/server/tenant-context";

/** GHN gọi khi vận đơn đổi trạng thái. Header `X-Webhook-Token` phải khớp GHN_WEBHOOK_TOKEN của shop. */
export async function POST(req: Request) {
  // Mọi shop dùng chung dải IP của GHN → ngưỡng cao hơn webhook thanh toán.
  if (!(await rateLimit(clientKey(req, "ghn-webhook"), 600, 60_000)).ok) {
    return NextResponse.json({ message: "Too many requests" }, { status: 429 });
  }
  wireTenantLookup(); // idempotent — webhook không đi qua root layout
  const host = req.headers.get("host") || "";
  const tenant = host ? await resolveTenant(host).catch(() => null) : null;
  const run = <T,>(fn: () => T) => (tenant ? runWithTenant(tenant.slug, fn) : withDefaultTenant(fn));
  try {
    const result = await run(async () => {
      const body = await req.json().catch(() => null);
      return handleGhnWebhook(req.headers.get("x-webhook-token") || "", body && typeof body === "object" ? body : {});
    });
    return NextResponse.json({ message: result.message }, { status: result.status });
  } catch (e) {
    // 500 → GHN gửi lại (vd đơn vừa bị admin đổi trạng thái cùng lúc).
    console.error("[ghn-webhook]", e instanceof Error ? e.message : e);
    return NextResponse.json({ message: "Lỗi xử lý" }, { status: 500 });
  }
}
