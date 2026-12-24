import { NextResponse } from "next/server";
import { tenantAppUrl } from "@/server/tenant-env";
import { withTenantHandler } from "@/server/request-tenant";

/**
 * Khách quay lại từ PayOS checkout — CHỈ điều hướng UI, KHÔNG tự đánh dấu paid
 * (chống giả mạo query URL; trạng thái paid chỉ được cập nhật bởi webhook HMAC).
 */
async function getHandler(req: Request) {
  const url = new URL(req.url);
  const code = (url.searchParams.get("code") || "").trim();
  const status = (url.searchParams.get("status") || "").toUpperCase();
  const cancel = url.searchParams.get("cancel") === "true";
  const app = await tenantAppUrl();

  if (cancel || status === "CANCELLED") {
    return NextResponse.redirect(`${app}/thanh-toan?err=payos_cancel`);
  }
  if (!code) {
    return NextResponse.redirect(`${app}/thanh-toan?err=payos`);
  }
  return NextResponse.redirect(`${app}/dat-hang-thanh-cong?code=${encodeURIComponent(code)}`);
}

export const GET = withTenantHandler(getHandler);
