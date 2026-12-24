import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { prisma } from "./db";
import { getProductBySlug, upsertProduct } from "./catalog";
import { createOrder, updateOrderStatus } from "./order";
import { profitReport, withCosts } from "./profit";

const uid = `${Date.now()}`;
let productId = "";
let orderId = "";
afterAll(async () => {
  await prisma.order.deleteMany({ where: { id: orderId } });
  await prisma.warehouseStock.deleteMany({ where: { productId } });
  await prisma.product.deleteMany({ where: { id: productId } });
});

describe("giá vốn", () => {
  it("chụp giá vốn lúc bán, đổi giá nhập sau không đổi lãi đơn cũ; giá vốn không lộ ra dữ liệu công khai", async () => {
    const category = await prisma.category.findFirstOrThrow();
    const p = await upsertProduct({
      slug: `pf-${uid}`, name: "SP lãi", description: "x", price: 200_000, costPrice: 120_000, stock: 10, categorySlug: category.slug,
      variants: [{ id: "s", name: "Size", options: ["S", "M"] }],
      skus: [{ label: "M", costPrice: 150_000 }],
    });
    productId = p.id;
    const sku = p.skus!.find((s) => s.label === "M")!;
    const order = await createOrder({
      customer: "Lãi", email: `pf-${uid}@kit.vn`, phone: "0900000000", address: "1 Test, Q1", paymentMethod: "cod",
      items: [{ productId, slug: p.slug, name: p.name, image: "", price: 1, quantity: 2, skuId: sku.id, variantLabel: "M" }],
    });
    orderId = order.id;
    const mine = async () => (await profitReport(7)).current.products.find((x) => x.productId === productId);
    expect(await mine()).toBeUndefined(); // đơn chưa hoàn tất chưa tính
    await updateOrderStatus(orderId, "shipping");
    await updateOrderStatus(orderId, "completed");
    expect(await mine()).toMatchObject({ revenue: 400_000, cost: 300_000 });
    await upsertProduct({ id: productId, slug: p.slug, name: p.name, skus: [{ label: "M", costPrice: 190_000 }] });
    expect(await mine()).toMatchObject({ cost: 300_000 });

    const pub = (await getProductBySlug(p.slug))!.product;
    expect(JSON.stringify([p, pub, order])).not.toMatch(/cost/i);
    expect((await withCosts([pub]))[0]).toMatchObject({ costPrice: 120_000, skuCosts: { S: null, M: 190_000 } });
  });
});
