import type { MetadataRoute } from "next";
import { prisma } from "@/server/db";
import { isFeatureOn } from "@/server/settings";
import { tenantAppUrl } from "@/server/tenant-env";

/** Giới hạn của Google là 50.000 URL mỗi sitemap — chừa chỗ cho trang tĩnh, danh mục, bài viết. */
const MAX_PRODUCTS = 45_000;

/** Sitemap của ĐÚNG shop đang chạy: mọi sản phẩm đang bán, domain của shop đó. */
export async function sitemapEntries(): Promise<MetadataRoute.Sitemap> {
  const [app, blogOn, bundlesOn, products, categories, articles] = await Promise.all([
    tenantAppUrl(),
    isFeatureOn("blog"),
    isFeatureOn("bundles"),
    prisma.product.findMany({
      where: { published: true },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: MAX_PRODUCTS,
    }),
    prisma.category.findMany({ select: { slug: true } }),
    prisma.article.findMany({ select: { slug: true }, orderBy: { date: "desc" }, take: 2_000 }),
  ]);
  const page = (path: string) => ({ url: `${app}${path}` });
  return [
    page("/"),
    page("/san-pham"),
    ...(bundlesOn ? [page("/combo")] : []),
    page("/lien-he"),
    page("/chinh-sach"),
    ...categories.map((c) => page(`/san-pham?cat=${encodeURIComponent(c.slug)}`)),
    ...products.map((p) => ({ ...page(`/san-pham/${p.slug}`), lastModified: p.updatedAt })),
    ...(blogOn ? [page("/tin-tuc"), ...articles.map((a) => page(`/tin-tuc/${a.slug}`))] : []),
  ];
}
