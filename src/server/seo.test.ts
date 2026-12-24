import { afterAll, describe, expect, it } from "vitest";
import { metaDescription } from "@/lib/seo";
import { prisma } from "./db";
import { sitemapEntries } from "./seo";
import { runWithTenant } from "./tenant-context";
import { tenantAppUrl } from "./tenant-env";

const uid = `${Date.now()}`;
afterAll(() => prisma.product.deleteMany({ where: { slug: { startsWith: `seo-${uid}` } } }));

describe("seo", () => {
  it("sitemap có đủ sản phẩm đang bán (không dừng ở 48), bỏ sản phẩm ẩn", async () => {
    const category = await prisma.category.findFirstOrThrow();
    await prisma.product.createMany({
      data: Array.from({ length: 60 }, (_, i) => ({
        id: `seo-${uid}-${i}`, slug: `seo-${uid}-${i}`, name: `SEO ${i}`, description: "x", price: 1_000, stock: 0, categoryId: category.id, published: i !== 0,
      })),
    });
    const urls = (await sitemapEntries()).map((e) => e.url);
    expect(urls.filter((u) => u.includes(`/san-pham/seo-${uid}-`))).toHaveLength(59);
    expect(urls.some((u) => u.endsWith(`/seo-${uid}-0`))).toBe(false);
    const app = await tenantAppUrl();
    expect(urls.every((u) => u.startsWith(`${app}/`))).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("shop chưa có domain vẫn trả URL hợp lệ", async () => {
    const url = await runWithTenant("khong_co_shop_nay", () => tenantAppUrl());
    expect(() => new URL(url)).not.toThrow();
  });

  it("mô tả cắt ở ranh giới từ", () => {
    expect(metaDescription("  a\n b ")).toBe("a b");
    expect(metaDescription("")).toBeUndefined();
    const d = metaDescription("từ ".repeat(200))!;
    expect(d.length).toBeLessThanOrEqual(160);
    expect(d.endsWith("từ…")).toBe(true);
  });
});
