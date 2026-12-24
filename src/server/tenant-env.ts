import { headers } from "next/headers";
import { getTenantSchema } from "@/server/tenant-context";
import { parseHost, resolveBaseUrl, resolveTenant } from "@/server/tenant";

/** Shop gốc: schema public hoặc DEFAULT_TENANT — dùng biến môi trường không hậu tố và APP_URL. */
function isRootShop(schema: string) {
  return schema === "public" || schema === process.env.DEFAULT_TENANT;
}

/** Tên biến môi trường của shop hiện tại: `VNPAY_TMN_CODE` hoặc `VNPAY_TMN_CODE__SHOPA`. */
export function tenantEnvName(name: string): string {
  const schema = getTenantSchema();
  return isRootShop(schema) ? name : `${name}__${schema.toUpperCase()}`;
}

/**
 * Khóa cổng / tài khoản nhận tiền của ĐÚNG shop đang chạy.
 * Shop tenant thiếu khóa → rỗng (cổng coi như chưa cấu hình), KHÔNG mượn khóa shop gốc:
 * mượn là tiền của khách shop A chảy vào tài khoản shop khác.
 */
export function tenantEnv(name: string): string {
  return process.env[tenantEnvName(name)] || "";
}

/** URL gốc của shop hiện tại (không "/" cuối) — dùng cho returnUrl/ipnUrl, sitemap, canonical. */
export async function tenantAppUrl(): Promise<string> {
  const schema = getTenantSchema();
  const appUrl = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  if (isRootShop(schema)) return appUrl;
  let host: string | null = null;
  try {
    host = (await headers()).get("host");
  } catch {
    /* ngoài request (cron/script) → lấy domain đã đăng ký */
  }
  // Chỉ tin Host khi nó thật sự trỏ về shop này.
  if (host && (await resolveTenant(host).catch(() => null))?.slug === schema) {
    const port = process.env.NODE_ENV === "production" ? "" : /:\d+$/.exec(host)?.[0] || "";
    return `${resolveBaseUrl(host)}${port}`;
  }
  const { platformDb } = await import("@/server/platform-db");
  const domain = await platformDb.tenantDomain.findFirst({
    where: { tenant: { slug: schema } },
    orderBy: { id: "asc" },
    select: { host: true },
  });
  return domain ? resolveBaseUrl(parseHost(domain.host)) : appUrl;
}
