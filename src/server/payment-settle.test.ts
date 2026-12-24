import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "./db";
import { updateOrderStatus } from "./order";
import { findPayableOrder, flagDuplicatePayment, markPaymentFailed, settleOrderPaid } from "./payment-settle";
import { executePendingRefund, refundedTotal, setRefundStatus } from "./refunds";

const ids: string[] = [];
let n = 0;

/** Ghi thẳng đơn không dòng hàng — file này chỉ kiểm tiền, không đụng tồn của SP nào. */
async function seed(data: { status?: string; paymentMethod?: string; total?: number } = {}) {
  const seq = (Date.now() % 1_000_000_000) + ++n;
  const total = data.total ?? 300_000;
  const o = await prisma.order.create({
    data: {
      code: `ST-T${seq}`,
      seq,
      customer: "Settle",
      email: `settle-${seq}@kit.vn`,
      phone: "0900000000",
      address: "1 Test",
      subtotal: total,
      shippingFee: 0,
      total,
      paymentMethod: data.paymentMethod ?? "vnpay",
      status: data.status ?? "pending",
    },
  });
  ids.push(o.id);
  return o;
}
const events = (orderId: string) => prisma.orderEvent.findMany({ where: { orderId } });

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  const codes = (await prisma.order.findMany({ where: { id: { in: ids } }, select: { code: true } })).map((o) => o.code);
  for (const c of codes) await prisma.mailLog.deleteMany({ where: { subject: { contains: c } } });
  await prisma.order.deleteMany({ where: { id: { in: ids } } });
});

describe("settleOrderPaid", () => {
  it("đơn đang chờ: chốt paid đúng 1 lần dù IPN + return về cùng lúc, không mở phiếu hoàn", async () => {
    const o = await seed();
    const hits = await Promise.all(
      [1, 2, 3].map(() => settleOrderPaid(o.code, { gateway: "vnpay", ref: "GD1", message: "tiền về" })),
    );
    expect(hits.filter(Boolean)).toHaveLength(1);
    expect(await findPayableOrder(o.code)).toMatchObject({ paymentStatus: "paid" });
    expect((await events(o.id)).filter((e) => e.kind === "payment")).toHaveLength(1);
    expect(await refundedTotal(o.id)).toBe(0);
  });

  it("tiền về đơn ĐÃ HỦY: ghi paid, mở phiếu hoàn đủ tiền, báo shop", async () => {
    const o = await seed({ status: "cancelled" });
    expect(await settleOrderPaid(o.code, { gateway: "vnpay", ref: "GD2", message: "tiền về" })).toBe(true);
    const refunds = await prisma.refund.findMany({ where: { orderId: o.id } });
    expect(refunds).toMatchObject([{ amount: 300_000, method: "vnpay", status: "pending" }]);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("cancelled");
    expect(await prisma.mailLog.count({ where: { subject: { contains: o.code } } })).toBe(1);
  });

  it("hủy đơn và tiền về chạy song song: luôn có đúng 1 phiếu hoàn", async () => {
    for (let i = 0; i < 5; i++) {
      const o = await seed();
      await Promise.all([
        updateOrderStatus(o.id, "cancelled", "test@kit.vn"),
        settleOrderPaid(o.code, { gateway: "vnpay", ref: `GDR${i}`, message: "tiền về" }),
      ]);
      expect(await prisma.refund.count({ where: { orderId: o.id } })).toBe(1);
    }
  });

  it("hủy đơn đã trả tiền → phiếu hoàn; hủy đơn chưa trả → không", async () => {
    const paid = await seed({ paymentMethod: "stripe" });
    await settleOrderPaid(paid.code, { gateway: "stripe", ref: "pi_1", message: "tiền về" });
    await updateOrderStatus(paid.id, "cancelled", "test@kit.vn");
    expect(await prisma.refund.findMany({ where: { orderId: paid.id } })).toMatchObject([{ method: "bank", amount: 300_000 }]);
    const unpaid = await seed();
    await updateOrderStatus(unpaid.id, "cancelled", "test@kit.vn");
    expect(await refundedTotal(unpaid.id)).toBe(0);
  });

  it("cổng báo thất bại muộn không ghi đè đơn đã trả", async () => {
    const o = await seed();
    await settleOrderPaid(o.code, { gateway: "momo", ref: "M1", message: "tiền về" });
    await markPaymentFailed(o.code);
    expect((await findPayableOrder(o.code))!.paymentStatus).toBe("paid");
  });

  it("trả trùng: cùng mã GD bỏ qua, mã khác báo đúng 1 lần", async () => {
    const o = await seed();
    await settleOrderPaid(o.code, { gateway: "momo", ref: "M1", message: "tiền về" });
    expect(await flagDuplicatePayment(o.code, { gateway: "momo", ref: "M1" })).toBe(false);
    expect(await flagDuplicatePayment(o.code, { gateway: "momo", ref: "M2" })).toBe(true);
    expect(await flagDuplicatePayment(o.code, { gateway: "momo", ref: "M2" })).toBe(false);
  });
});

describe("executePendingRefund", () => {
  it("VNPay: gửi đúng mã + giờ của lần trả thành công, hoàn trọn = loại 02", async () => {
    process.env.VNPAY_TMN_CODE = "T";
    process.env.VNPAY_HASH_SECRET = "S";
    const o = await seed({ status: "cancelled" });
    const txnRef = `${o.code}_20261224101500`;
    await settleOrderPaid(o.code, { gateway: "vnpay", ref: "14000001", txnRef, message: "tiền về" });
    let body: Record<string, string> = {};
    vi.spyOn(globalThis, "fetch").mockImplementation((async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return { status: 200, json: async () => ({ vnp_ResponseCode: "00" }) };
    }) as unknown as typeof fetch);
    const refund = await prisma.refund.findFirstOrThrow({ where: { orderId: o.id } });
    expect((await executePendingRefund(refund.id, "a@kit.vn")).ok).toBe(true);
    expect(body).toMatchObject({
      vnp_TxnRef: txnRef,
      vnp_TransactionDate: "20261224101500",
      vnp_TransactionNo: "14000001",
      vnp_TransactionType: "02",
    });
  });

  async function momoRefund(reply: () => Promise<unknown>) {
    process.env.MOMO_PARTNER_CODE = "PM";
    process.env.MOMO_ACCESS_KEY = "AK";
    process.env.MOMO_SECRET_KEY = "SK";
    const call = vi.spyOn(globalThis, "fetch").mockImplementation(reply as typeof fetch);
    const o = await seed({ status: "cancelled", paymentMethod: "momo" });
    await settleOrderPaid(o.code, { gateway: "momo", ref: "TRANS9", message: "tiền về" });
    const refund = await prisma.refund.findFirstOrThrow({ where: { orderId: o.id } });
    return { refund, call, status: async () => (await prisma.refund.findUniqueOrThrow({ where: { id: refund.id } })).status };
  }

  it("bấm 2 lần cùng lúc chỉ gọi cổng 1 lần", async () => {
    const t = await momoRefund(async () => ({ status: 200, json: async () => ({ resultCode: 0 }) }));
    const out = await Promise.allSettled([1, 2].map(() => executePendingRefund(t.refund.id, "a@kit.vn")));
    expect(out.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(t.call.mock.calls.filter(([u]) => String(u).includes("refund"))).toHaveLength(1);
    expect(await t.status()).toBe("completed");
  });

  it("cổng từ chối → về chờ; hết giờ chờ → giữ để đối chiếu, không cho gọi lại", async () => {
    const no = await momoRefund(async () => ({ status: 200, json: async () => ({ resultCode: 99, message: "no" }) }));
    expect((await executePendingRefund(no.refund.id, "a@kit.vn")).ok).toBe(false);
    expect(await no.status()).toBe("pending");
    vi.restoreAllMocks();
    const lost = await momoRefund(async () => {
      throw new DOMException("hết giờ", "TimeoutError");
    });
    expect((await executePendingRefund(lost.refund.id, "a@kit.vn")).unknown).toBe(true);
    expect(await lost.status()).toBe("processing");
    await expect(executePendingRefund(lost.refund.id, "a@kit.vn")).rejects.toThrow();
    expect((await setRefundStatus(lost.refund.id, "completed")).status).toBe("completed");
  });
});
