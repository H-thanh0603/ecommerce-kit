import type { MetadataRoute } from "next";
import { enterTenant, resolveRequestTenant } from "@/server/request-tenant";
import { tenantAppUrl } from "@/server/tenant-env";

export default async function robots(): Promise<MetadataRoute.Robots> {
  enterTenant(await resolveRequestTenant());
  return {
    // Trang riêng tư (giỏ, thanh toán, tài khoản…) dùng thẻ noindex: chặn ở đây thì bot không đọc được thẻ đó.
    rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/api/", "/platform"] }],
    sitemap: `${await tenantAppUrl()}/sitemap.xml`,
  };
}
