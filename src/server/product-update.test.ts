import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { prisma } from "./db";
import { upsertProduct } from "./catalog";
import { parseProductBody } from "./product-input";

const created: string[] = [];
afterEach(async () => {
  for (const id of created.splice(0)) {
    await prisma.warehouseStock.deleteMany({ where: { productId: id } });
    await prisma.product.deleteMany({ where: { id } });
  }
});

const uid = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function makeVariantProduct() {
  const category = await prisma.category.findFirstOrThrow();
  const ends = new Date(Date.now() + 86_400_000);
  const p = await upsertProduct({
    slug: `pu-${uid()}`,
    name: "Áo test",
    description: "mô tả",
    price: 100_000,
    compareAtPrice: 150_000,
    images: ["/a.jpg"],
    imageAlts: ["mặt trước"],
    tags: ["ao", "test"],
    categorySlug: category.slug,
    stock: 10,
    featured: true,
    flashSale: true,
    flashSaleEndsAt: ends,
    unit: "kg",
    weightGrams: 900,
    attrs: { "Chất liệu": "linen" },
    variants: [{ id: "size", name: "Size", options: ["S", "M"] }],
  });
  created.push(p.id);
  return { p, ends };
}

const raw = (id: string) =>
  prisma.product.findUniqueOrThrow({ where: { id }, include: { skus: { orderBy: { label: "asc" } }, images: true } });

describe("sửa sản phẩm không làm mất dữ liệu", () => {
  it("chỉ gửi tên + slug → mọi trường khác giữ nguyên", async () => {
    const { p, ends } = await makeVariantProduct();
    await upsertProduct({ ...parseProductBody({ slug: p.slug, name: "Tên mới" }), id: p.id });
    const row = await raw(p.id);
    expect(row).toMatchObject({
      name: "Tên mới",
      price: 100_000,
      compareAtPrice: 150_000,
      unit: "kg",
      weightGrams: 900,
      tags: "ao,test",
      featured: true,
      flashSale: true,
      description: "mô tả",
    });
    expect(row.flashSaleEndsAt?.getTime()).toBe(ends.getTime());
    expect(JSON.parse(row.optionsJson)).toHaveLength(1);
    expect(JSON.parse(row.attrsJson)).toEqual({ "Chất liệu": "linen" });
    expect(row.images.map((i) => [i.url, i.alt])).toEqual([["/a.jpg", "mặt trước"]]);
  });

  it("sửa SP có biến thể giữ tồn thật của từng SKU; SKU mới bắt đầu từ 0", async () => {
    const { p } = await makeVariantProduct();
    await prisma.sku.updateMany({ where: { productId: p.id, label: "S" }, data: { stock: 0 } });
    await prisma.sku.updateMany({ where: { productId: p.id, label: "M" }, data: { stock: 7 } });
    await upsertProduct({
      id: p.id,
      slug: p.slug,
      name: p.name,
      stock: 7,
      variants: [{ id: "size", name: "Size", options: ["S", "M", "L"] }],
    });
    const row = await raw(p.id);
    expect(row.skus.map((s) => [s.label, s.stock])).toEqual([["L", 0], ["M", 7], ["S", 0]]);
  });

  it("gửi null / mảng rỗng tường minh thì mới xóa", async () => {
    const { p } = await makeVariantProduct();
    await upsertProduct({
      ...parseProductBody({ slug: p.slug, name: p.name, compareAtPrice: "", flashSaleEndsAt: null, images: [], tags: "" }),
      id: p.id,
    });
    const row = await raw(p.id);
    expect(row.compareAtPrice).toBeNull();
    expect(row.flashSaleEndsAt).toBeNull();
    expect(row.images).toHaveLength(0);
    expect(row.tags).toBe("");
  });

  it("từ chối giá âm / không phải số và sản phẩm không tồn tại", async () => {
    expect(() => parseProductBody({ slug: "a", name: "A", price: -1 })).toThrow(/không âm/);
    expect(() => parseProductBody({ slug: "a", name: "A", price: "abc" })).toThrow(/Giá/);
    await expect(upsertProduct({ id: "khong-co", slug: "x", name: "X" })).rejects.toThrow(/Không tìm thấy/);
    await expect(upsertProduct({ slug: "x", name: "X" })).rejects.toThrow(/Thiếu giá/);
  });
});
