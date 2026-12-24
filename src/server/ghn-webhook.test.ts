import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { ghnSteps } from "@/lib/ghn-status";
import { POST } from "@/app/api/shipping/ghn/webhook/route";
import { upsertProduct } from "./catalog";
import { assessCodRiskForOrders } from "./cod-risk";
import { prisma } from "./db";
import { handleGhnWebhook } from "./ghn-webhook";
import { createOrder, updateOrderStatus } from "./order";
import { requestReturn } from "./returns";
import { createGhnOrder } from "./shipping";

const uid = `${Date.now()}`;
const phone = `096${uid.slice(-7)}`;
const TOKEN = "ghn-webhook-secret";
let productId = "";
const orders: string[] = [];
let n = 0;

beforeAll(async () => {
  const category = await prisma.category.findFirstOrThrow();
  const p = await upsertProduct({ slug: `ghn-${uid}`, name: "SP GHN", description: "x", price: 100_000, stock: 50, categorySlug: category.slug });
  productId = p.id;
});
beforeEach(() => {
  process.env.GHN_WEBHOOK_TOKEN = TOKEN;
});
afterEach(() => {
  delete process.env.GHN_WEBHOOK_TOKEN;
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await prisma.order.deleteMany({ where: { id: { in: orders } } });
  await prisma.warehouseStock.deleteMany({ where: { productId } });
  await prisma.product.deleteMany({ where: { id: productId } });
});

async function shipped() {
  const ghn = `G${uid}${++n}`;
  const order = await createOrder({
    customer: "Khách GHN", email: `ghn-${uid}@kit.vn`, phone, address: "1 Test, Q1", paymentMethod: "cod",
    items: [{ productId, slug: "x", name: "x", image: "", price: 1, quantity: 2 }],
  });
  orders.push(order.id);
  await prisma.order.update({ where: { id: order.id }, data: { ghnOrderCode: ghn } });
  const send = (Status: string, minute: number, extra: object = {}) =>
    handleGhnWebhook(TOKEN, { Type: "switch_status", OrderCode: ghn, Status, Time: new Date(Date.UTC(2026, 11, 24, 0, minute)).toISOString(), ...extra });
  const state = async () => (await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status;
  return { order, ghn, send, state };
}
const stock = async () => (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stock;

describe("ghnSteps", () => {
  it("đi đúng state machine kể cả khi GHN bỏ sót callback", () => {
    expect(ghnSteps("pending", "ready_to_pick")).toEqual([]);
    expect(ghnSteps("pending", "delivered")).toEqual(["shipping", "completed"]);
    expect(ghnSteps("shipping", "delivery_fail")).toEqual([]);
    expect(ghnSteps("shipping", "waiting_to_return")).toEqual(["returning"]);
    expect(ghnSteps("returning", "delivering")).toEqual(["shipping"]);
    expect(ghnSteps("returning", "transporting")).toEqual([]);
    for (const end of ["completed", "cancelled", "returned"] as const) expect(ghnSteps(end, "delivering")).toEqual([]);
    expect(ghnSteps("shipping", "lost")).toEqual([]);
  });
});

describe("webhook GHN", () => {
  it("chưa cấu hình / sai token bị chặn; mã rỗng không khớp nhầm đơn chưa có vận đơn", async () => {
    const { order, state } = await shipped();
    await prisma.order.update({ where: { id: order.id }, data: { ghnOrderCode: "" } });
    const body = { Type: "switch_status", OrderCode: "", Status: "delivered" };
    expect((await handleGhnWebhook("sai", body)).status).toBe(401);
    expect((await handleGhnWebhook(TOKEN, body)).status).toBe(200);
    delete process.env.GHN_WEBHOOK_TOKEN;
    expect((await handleGhnWebhook("", body)).status).toBe(503);
    expect(await state()).toBe("pending");
  });

  it("giao thất bại → đang hoàn (chưa cộng tồn) → về kho mới cộng tồn, đúng 1 lần; tính là từ chối nhận", async () => {
    const before = await stock();
    const { order, send, state } = await shipped();
    await send("delivering", 1);
    await send("delivery_fail", 2, { Reason: "Khách không nghe máy" });
    expect(await state()).toBe("shipping");
    await send("waiting_to_return", 3);
    expect(await state()).toBe("returning");
    expect(await stock()).toBe(before - 2);
    await expect(requestReturn(order.code, order.email, [{ productId, quantity: 1 }], "x")).rejects.toThrow(/hoàn hàng/);
    await Promise.allSettled([send("returned", 4), send("returned", 4)]);
    await send("returned", 4);
    expect(await state()).toBe("returned");
    expect(await stock()).toBe(before);
    // Tin cũ đến trễ không kéo đơn lùi lại
    expect((await send("delivering", 1)).message).toMatch(/trễ/);
    expect(await state()).toBe("returned");
    const events = await prisma.orderEvent.findMany({ where: { orderId: order.id, kind: "shipping" } });
    expect(events.filter((e) => e.message.includes("Đã trả về shop"))).toHaveLength(1);
    expect(events.some((e) => e.message.includes("Khách không nghe máy"))).toBe(true);
    // Đơn sau của cùng SĐT thấy 1 lần từ chối
    const next = await shipped();
    const risk = (await assessCodRiskForOrders([next.order.id]))[next.order.id];
    expect(JSON.stringify(risk.reasons)).toMatch(/từ chối|không nhận|bom/i);
  });

  it("đơn đã trả tiền mà hàng về kho → mở phiếu hoàn", async () => {
    const { order, send } = await shipped();
    await prisma.order.update({ where: { id: order.id }, data: { paymentStatus: "paid" } });
    await send("returned", 1);
    const refunds = await prisma.refund.findMany({ where: { orderId: order.id } });
    expect(refunds.map((r) => [r.amount, r.status])).toEqual([[order.total, "pending"]]);
  });

  it("mất hàng / giao 1 phần: không tự đổi đơn hay cộng tồn, báo shop", async () => {
    const lost = await shipped();
    await lost.send("delivering", 1);
    const before = await stock();
    await lost.send("lost", 2);
    const partial = await shipped();
    await partial.send("delivering", 1);
    await partial.send("delivered", 2, { PartialReturnCode: "PR1" });
    expect([await lost.state(), await partial.state()]).toEqual(["shipping", "shipping"]);
    expect(await stock()).toBe(before - 2);
    const mails = await prisma.mailLog.findMany({ where: { subject: { startsWith: "[Cần xử lý]" } } });
    for (const o of [lost, partial]) expect(mails.filter((m) => m.subject.includes(o.order.code))).toHaveLength(1);
  });

  it("route thật: header đúng → đơn hoàn tất; admin không hủy được đơn đã hoàn tất", async () => {
    const { order, ghn, state } = await shipped();
    const call = (token: string) =>
      POST(new Request("http://localhost/api/shipping/ghn/webhook", {
        method: "POST",
        headers: { "x-webhook-token": token },
        body: JSON.stringify({ Type: "switch_status", OrderCode: ghn, Status: "delivered", Time: "2026-12-24T01:00:00Z" }),
      }));
    expect((await call("sai")).status).toBe(401);
    expect((await call(TOKEN)).status).toBe(200);
    expect(await state()).toBe("completed");
    await expect(updateOrderStatus(order.id, "returned")).rejects.toThrow('từ "Hoàn tất" sang "Đã hoàn hàng"');
  });

  it("vận đơn: shop trả phí ship cho GHN (phí đã nằm trong COD)", async () => {
    process.env.GHN_TOKEN = "t";
    process.env.GHN_SHOP_ID = "1";
    const fetchMock = vi.fn(async (url: string, init: { body: string }) => (void url, void init, Response.json({ code: 200, data: { order_code: "X1" } })));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const r = await createGhnOrder({ toName: "A", toPhone: phone, toAddress: "1", toWardCode: "1", toDistrictId: 1, codAmount: 130_000, items: [{ name: "x", quantity: 1 }] });
      expect(r.orderCode).toBe("X1");
      const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(sent).toMatchObject({ payment_type_id: 1, cod_amount: 130_000 });
    } finally {
      delete process.env.GHN_TOKEN;
      delete process.env.GHN_SHOP_ID;
    }
  });
});
