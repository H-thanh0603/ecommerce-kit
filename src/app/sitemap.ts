import type { MetadataRoute } from "next";
import { enterTenant, resolveRequestTenant } from "@/server/request-tenant";
import { sitemapEntries } from "@/server/seo";

// Đọc Host qua resolveRequestTenant → dựng theo từng request, không cache chung giữa các shop.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  enterTenant(await resolveRequestTenant());
  return sitemapEntries();
}
