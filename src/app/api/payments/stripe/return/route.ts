import { NextResponse } from "next/server";
import { tenantAppUrl } from "@/server/tenant-env";
import { withTenantHandler } from "@/server/request-tenant";

/**
 * Khách quay lại từ Stripe Checkout — chỉ điều hướng UI, không tự đánh dấu paid
 * (trạng thái paid chỉ được cập nhật từ webhook đã verify `stripe-signature`).
 */
async function getHandler(req: Request) {
  const url = new URL(req.url);
  const code = (url.searchParams.get("code") || "").trim();
  const app = await tenantAppUrl();
  if (!code) return NextResponse.redirect(`${app}/thanh-toan?err=stripe`);
  return NextResponse.redirect(`${app}/dat-hang-thanh-cong?code=${encodeURIComponent(code)}`);
}

export const GET = withTenantHandler(getHandler);
