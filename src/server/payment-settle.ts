import type { Prisma } from "@prisma/client";
import { money } from "@/lib/format";
import { prisma } from "@/server/db";
import { logOrderEvent } from "@/server/order-events";
import { sendMail } from "@/server/mail";
import { openRefundTx } from "@/server/refunds";
import { shopAlertEmail } from "@/server/shop-stats";
import { dispatchWebhooks } from "@/server/webhooks";

/**
 * Điểm DUY NHẤT chốt "đơn đã nhận tiền" cho mọi cổng (IPN, webhook, return URL, dò tay).
 * Đơn chỉ chuyển sang paid 1 lần; tiền về đơn đã hủy → mở phiếu hoàn + báo shop.
 */
export type SettleInput = {
  gateway: string;
  /** Mã giao dịch phía cổng. */
  ref?: string;
  /** Mã giao dịch shop gửi cổng (VNPay cần lại khi hoàn). */
  txnRef?: string;
  message: string;
};

async function alertShop(subject: string, body: string) {
  try {
    await sendMail(await shopAlertEmail(), subject, body);
  } catch {
    /* mail không được làm vỡ IPN — phiếu hoàn + nhật ký đơn đã ghi */
  }
}

/** true = lần đầu ghi nhận; false = đơn đã paid từ trước (hoặc không có đơn). */
export async function settleOrderPaid(code: string, input: SettleInput): Promise<boolean> {
  const done = await prisma.$transaction(async (tx) => {
    // updateMany khóa dòng đơn: hủy đơn song song phải chờ → luôn 1 trong 2 bên thấy "đã hủy + đã trả".
    const hit = await tx.order.updateMany({
      where: { code, paymentStatus: { not: "paid" } },
      data: { paymentStatus: "paid", ...(input.ref ? { paymentRef: input.ref } : {}), ...(input.txnRef ? { paymentTxnRef: input.txnRef } : {}) },
    });
    if (hit.count !== 1) return null;
    const order = await tx.order.findUniqueOrThrow({
      where: { code },
      select: { id: true, code: true, total: true, status: true, paymentMethod: true },
    });
    const refund =
      order.status === "cancelled"
        ? await openRefundTx(tx, order, `Tiền về sau khi đơn đã hủy (${input.gateway} ${input.ref || ""})`.trim())
        : null;
    return { order, refund };
  });
  if (!done) return false;
  const { order, refund } = done;
  await logOrderEvent(order.id, "payment", input.message);
  if (order.status === "cancelled") {
    await logOrderEvent(order.id, "payment", `Tiền về đơn ĐÃ HỦY — cần hoàn ${money(refund?.amount ?? order.total)}`);
    await alertShop(
      `[Cần hoàn tiền] Đơn đã hủy ${order.code} vừa nhận ${money(order.total)}`,
      `Khách trả qua ${input.gateway} (mã GD ${input.ref || "không có"}) sau khi đơn đã hủy. ` +
        `Đã mở phiếu hoàn ở trang quản trị → Hoàn tiền.`,
    );
  }
  await dispatchWebhooks("order.paid", { code: order.code, gateway: input.gateway });
  return true;
}

/** Cổng báo thất bại — không bao giờ ghi đè đơn đã nhận tiền. */
export async function markPaymentFailed(code: string) {
  await prisma.order.updateMany({
    where: { code, paymentStatus: { not: "paid" } },
    data: { paymentStatus: "failed" },
  });
}

/**
 * Đơn đã paid mà cổng báo thêm giao dịch THÀNH CÔNG khác mã (khách mở 2 tab, trả 2 lần).
 * IPN gửi lại cùng mã giao dịch là bình thường → bỏ qua. Báo đúng 1 lần cho mỗi mã.
 */
export async function flagDuplicatePayment(code: string, input: { gateway: string; ref?: string }) {
  if (!input.ref) return false;
  const order = await prisma.order.findUnique({
    where: { code },
    select: { id: true, code: true, paymentRef: true, paymentStatus: true },
  });
  if (!order || order.paymentStatus !== "paid" || !order.paymentRef || order.paymentRef === input.ref) return false;
  const message = `Khách trả TRÙNG qua ${input.gateway}, mã GD ${input.ref} — cần hoàn giao dịch này`;
  const seen = await prisma.orderEvent.findFirst({ where: { orderId: order.id, kind: "payment", message } });
  if (seen) return false;
  await logOrderEvent(order.id, "payment", message);
  await alertShop(`[Cần hoàn tiền] Đơn ${order.code} được trả 2 lần`, message);
  return true;
}

export type PayableOrder = Prisma.OrderGetPayload<{ select: typeof payableSelect }>;
export const payableSelect = { code: true, total: true, paymentStatus: true, paymentMethod: true } as const;

/** Tra đơn cho các hàm xử lý IPN thuần (`findOrder` trong store). */
export function findPayableOrder(code: string) {
  return prisma.order.findUnique({ where: { code }, select: payableSelect });
}
