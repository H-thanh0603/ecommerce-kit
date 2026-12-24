import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { prisma } from "./db";
import { upsertProduct } from "./catalog";
import { createOrder, updateOrderStatus } from "./order";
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

  it("giá riêng + tồn từng biến thể; chỉ cộng phần chênh lệch nên đơn bán xen giữa không bị ghi đè", async () => {
    const { p } = await makeVariantProduct();
    await prisma.sku.updateMany({ where: { productId: p.id }, data: { stock: 10 } });
    // Admin mở form lúc tồn 10; trong lúc đó bán 3.
    await prisma.sku.updateMany({ where: { productId: p.id, label: "S" }, data: { stock: 7 } });
    const saved = await upsertProduct({
      ...parseProductBody({
        slug: p.slug,
        name: p.name,
        variants: p.variants,
        skus: [
          { label: "S", price: 80_000, stock: 15, stockWas: 10 },
          { label: "M", price: "", stock: 10, stockWas: 10 },
        ],
      }),
      id: p.id,
    });
    expect(saved.skus?.map((s) => [s.label, s.price, s.stock])).toEqual([["S", 80_000, 12], ["M", null, 10]]);
    const moves = await prisma.stockMovement.findMany({ where: { productId: p.id } });
    expect(moves.map((m) => [m.delta, m.reason])).toEqual([[5, "adjust"]]);
    const wh = await prisma.warehouseStock.findFirst({ where: { productId: p.id, skuKey: "S", warehouse: { isDefault: true } } });
    if (wh) expect(wh.stock).toBe(10); // dòng kho tạo lúc tồn 5, cộng đúng chênh lệch 5
  });

  it("không cho trừ quá tồn thật; nhãn lạ và lựa chọn trùng bị từ chối", async () => {
    const { p } = await makeVariantProduct();
    const save = (over: object) => upsertProduct({ ...parseProductBody({ slug: p.slug, name: p.name, ...over }), id: p.id });
    await prisma.sku.updateMany({ where: { productId: p.id, label: "S" }, data: { stock: 1 } });
    await expect(save({ skus: [{ label: "S", stock: 0, stockWas: 5 }] })).rejects.toThrow(/vừa thay đổi/);
    await expect(save({ skus: [{ label: "XXL", stock: 1 }] })).rejects.toThrow(/Không có biến thể/);
    await expect(save({ variants: [{ name: "Size", options: ["S", "S"] }] })).rejects.toThrow(/trùng/);
  });

  it("đơn lấy giá riêng của biến thể (không tin giá client); biến thể đang trong đơn chưa xong thì không xóa được", async () => {
    const { p } = await makeVariantProduct();
    await prisma.product.update({ where: { id: p.id }, data: { unit: "cai" } });
    await upsertProduct({ id: p.id, slug: p.slug, name: p.name, skus: [{ label: "M", price: 130_000 }] });
    const sku = await prisma.sku.findFirstOrThrow({ where: { productId: p.id, label: "M" } });
    const line = { productId: p.id, slug: p.slug, name: p.name, image: "", price: 1, quantity: 2, variantLabel: "M", skuId: sku.id };
    const order = await createOrder({
      customer: "Giá biến thể",
      email: `sku-${uid()}@kit.vn`,
      phone: "0900000000",
      address: "1 Test, Q1",
      paymentMethod: "cod",
      items: [line],
    });
    try {
      expect(order.subtotal).toBe(260_000);
      expect(order.items[0].price).toBe(130_000);
      const drop = () => upsertProduct({ id: p.id, slug: p.slug, name: p.name, variants: [{ id: "size", name: "Size", options: ["S"] }] });
      await expect(drop()).rejects.toThrow(order.code);
      await updateOrderStatus(order.id, "cancelled");
      expect((await drop()).skus?.map((s) => s.label)).toEqual(["S"]);
    } finally {
      await prisma.order.deleteMany({ where: { id: order.id } });
    }
  });

  it("bỏ hết phân loại → gộp tồn về sản phẩm; thêm lại phân loại → tồn theo biến thể", async () => {
    const { p } = await makeVariantProduct();
    const flat = await upsertProduct({ id: p.id, slug: p.slug, name: p.name, variants: [] });
    expect([flat.stock, flat.skus?.length]).toEqual([10, 0]);
    const more = await upsertProduct({ id: p.id, slug: p.slug, name: p.name, stock: 12, stockWas: 10 });
    expect(more.stock).toBe(12);
    const again = await upsertProduct({
      id: p.id,
      slug: p.slug,
      name: p.name,
      variants: [{ id: "v", name: "Màu", options: ["Đen"] }],
      skus: [{ label: "Đen", stock: 4, stockWas: 0 }],
    });
    expect(again.stock).toBe(4);
  });
});
