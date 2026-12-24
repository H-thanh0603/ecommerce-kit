import { describe, expect, it, vi, afterEach } from "vitest";
import { testSite } from "@/server/test-site";
import { prisma } from "./db";
import { createOrder, getProductById } from "./commerce";
import { defaultWarehouse, setWarehouseStock } from "./warehouse";

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.VNPAY_TMN_CODE;
  delete process.env.VNPAY_HASH_SECRET;
});

async function restock(pickStock = 5, whStock = 5) {
  const before = await getProductById("p1");
  // Lấy SKU đầu theo id — getProductById không orderBy skus, dùng sort label để ổn định.
  const sku = [...(before!.skus || [])].sort((a, b) => a.label.localeCompare(b.label))[0];
  const wh = await defaultWarehouse();
  if (wh) await setWarehouseStock(wh.id, "p1", sku.label, whStock);
  // Đặt SKU pick sau setWarehouseStock — hàm đó updateMany sku.stock theo label (đồng bộ 2 chiều).
  await prisma.sku.update({ where: { id: sku.id }, data: { stock: pickStock } });
  return { before: before!, sku, wh };
}

// Cổng online mặc định tắt trong site.ts — bật riêng trong file test này.
testSite.payments.vnpay.enabled = true;

describe("createOrder", () => {
  it("trừ tồn SKU, không tin giá client, mã EK- tuần tự", async () => {
    // Nạp lại tồn (SKU + kho) để test chạy lặp, không phụ thuộc số lần chạy trước.
    const { before, sku } = await restock(5, 5);
    const stockBefore = 5;

    const order = await createOrder({
      customer: "Tester",
      email: `t${Date.now()}@kit.vn`,
      phone: "0900000000",
      address: "1 Test, Q1",
      paymentMethod: "cod",
      items: [
        {
          productId: "p1",
          slug: before!.slug,
          name: before!.name,
          image: before!.images[0] || "",
          price: 1,
          quantity: 1,
          skuId: sku!.id,
          variantLabel: sku!.label,
        },
      ],
    });

    expect(order.code).toMatch(/^EK-[A-Z0-9]{8}$/);
    expect(order.items[0].price).toBe(before!.price);
    expect(order.total).toBeGreaterThan(0);

    const after = await getProductById("p1");
    const skuAfter = after!.skus?.find((s) => s.id === sku!.id);
    expect(skuAfter!.stock).toBe(stockBefore - 1);
  });

  it("không bán quá tồn: hết hàng thì đơn sau bị từ chối, tồn không âm", async () => {
    const { before, sku } = await restock(1, 10);
    const item = (price: number) => ({
      productId: "p1",
      slug: before!.slug,
      name: before!.name,
      image: before!.images[0] || "",
      price,
      quantity: 1,
      skuId: sku!.id,
      variantLabel: sku!.label,
    });
    const ok = await createOrder({
      customer: "Mua 1",
      email: `s1-${Date.now()}@kit.vn`,
      phone: "0900000000",
      address: "1 Test, Q1",
      paymentMethod: "cod",
      items: [item(before!.price)],
    });
    expect(ok.code).toMatch(/^EK-[A-Z0-9]{8}$/);
    await expect(
      createOrder({
        customer: "Mua 2",
        email: `s2-${Date.now()}@kit.vn`,
        phone: "0900000000",
        address: "1 Test, Q1",
        paymentMethod: "cod",
        items: [item(before!.price)],
      }),
    ).rejects.toThrow(/Không đủ tồn/);
    const after = await getProductById("p1");
    expect(after!.skus?.find((s) => s.id === sku!.id)!.stock).toBe(0);
  });

  it("trừ tồn kho mặc định theo đơn; kho hết thì chặn dù tồn chung còn", async () => {
    const { defaultWarehouse, setWarehouseStock } = await import("./warehouse");
    const before = await getProductById("p1");
    const sku = before!.skus?.find((s) => s.stock > 0) ?? before!.skus?.[0];
    const wh = await defaultWarehouse();
    expect(wh).toBeTruthy();
    await prisma.sku.update({ where: { id: sku!.id }, data: { stock: 10 } });
    await setWarehouseStock(wh!.id, "p1", sku!.label, 1);
    const item = {
      productId: "p1",
      slug: before!.slug,
      name: before!.name,
      image: before!.images[0] || "",
      price: before!.price,
      quantity: 1,
      skuId: sku!.id,
      variantLabel: sku!.label,
    };
    const base = {
      customer: "Kho",
      phone: "0900000000",
      address: "1 Test, Q1",
      paymentMethod: "cod",
    };
    await createOrder({ ...base, email: `w1-${Date.now()}@kit.vn`, items: [item] });
    await expect(
      createOrder({ ...base, email: `w2-${Date.now()}@kit.vn`, items: [item] }),
    ).rejects.toThrow(/kho/);
    const left = await prisma.warehouseStock.findUnique({
      where: { warehouseId_productId_skuKey: { warehouseId: wh!.id, productId: "p1", skuKey: sku!.label } },
    });
    expect(left!.stock).toBe(0);
  });

  it("pay-url fail giữ đơn pending + needsRetry thay vì throw sau commit", async () => {
    const { before, sku } = await restock(5, 5);
    // Vượt kiểm tra cấu hình sớm để tới nhánh build URL sau commit.
    process.env.VNPAY_TMN_CODE = "TESTCODE";
    process.env.VNPAY_HASH_SECRET = "TESTSECRET";
    // Mock buildVnpayUrl throw — mô phỏng cổng sập sau khi đơn đã commit.
    const vnpay = await import("./vnpay");
    vi.spyOn(vnpay, "buildVnpayUrl").mockImplementation(() => {
      throw new Error("gateway down");
    });
    const order = await createOrder({
      customer: "PayFail",
      email: `pf-${Date.now()}@kit.vn`,
      phone: "0900000000",
      address: "1 Test, Q1",
      paymentMethod: "vnpay",
      items: [
        {
          productId: "p1",
          slug: before!.slug,
          name: before!.name,
          image: before!.images[0] || "",
          price: before!.price,
          quantity: 1,
          skuId: sku!.id,
          variantLabel: sku!.label,
        },
      ],
    });
    expect(order).toMatchObject({ status: "pending", needsRetry: true });
    expect(order.payUrl).toBeUndefined();
    // Giữ đơn → tồn vẫn trừ, không hoàn.
    const after = await getProductById("p1");
    expect(after!.skus?.find((s) => s.id === sku!.id)!.stock).toBe(4);
    await prisma.order.deleteMany({ where: { id: order.id } });
  });

  it("zalopay/unknown bị từ chối TRƯỚC transaction — không trừ tồn, không tạo đơn", async () => {
    // Semantics đã chọn: whitelist method trước tx (chỉ cod/bankTransfer/vnpay/momo).
    // Method lạ throw trước khi trừ tồn; nhánh else sau commit không bao giờ
    // throw nữa (mọi pay-fail đều trả pending + needsRetry).
    const { before, sku } = await restock(5, 5);
    const item = {
      productId: "p1",
      slug: before!.slug,
      name: before!.name,
      image: before!.images[0] || "",
      price: before!.price,
      quantity: 1,
      skuId: sku!.id,
      variantLabel: sku!.label,
    };
    const base = {
      customer: "Method La",
      phone: "0900000000",
      address: "1 Test, Q1",
      items: [item],
    };
    const emailZ = `zx-${Date.now()}@kit.vn`;
    await expect(
      createOrder({ ...base, email: emailZ, paymentMethod: "zalopay" }),
    ).rejects.toThrow(/không hỗ trợ/);
    await expect(
      createOrder({ ...base, email: `ux-${Date.now()}@kit.vn`, paymentMethod: "unknown-xyz" }),
    ).rejects.toThrow(/không hỗ trợ/);
    // Không trừ tồn, không tạo đơn nào.
    const after = await getProductById("p1");
    expect(after!.skus?.find((s) => s.id === sku!.id)!.stock).toBe(5);
    expect(await prisma.order.count({ where: { email: emailZ } })).toBe(0);
  });
});
