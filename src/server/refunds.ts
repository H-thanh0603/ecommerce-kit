import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";

export const REFUND_METHODS = ["bank", "vnpay", "momo", "cash"] as const;

/** Phiếu đang giữ tiền: chờ, đang gọi cổng, đã hoàn (phiếu "failed" nhả lại hạn mức). */
const REFUND_HOLDING = ["pending", "processing", "completed"];

/** Sổ hoàn tiền — tổng đã hoàn 1 đơn không vượt tổng đơn. */
export async function refundedTotal(orderId: string) {
  const agg = await prisma.refund.aggregate({
    where: { orderId, status: { in: REFUND_HOLDING } },
    _sum: { amount: true },
  });
  return agg._sum.amount || 0;
}

/**
 * Mở phiếu hoàn chờ xử lý cho phần tiền chưa hoàn (đơn đã trả tiền bị hủy, hoặc tiền về đơn đã hủy).
 * Gọi trong transaction đang giữ khóa dòng đơn. Đã có phiếu đủ tiền → không mở thêm.
 */
export async function openRefundTx(
  tx: Prisma.TransactionClient,
  order: { id: string; total: number; paymentMethod: string },
  note: string,
) {
  const agg = await tx.refund.aggregate({
    where: { orderId: order.id, status: { in: REFUND_HOLDING } },
    _sum: { amount: true },
  });
  const amount = order.total - (agg._sum.amount || 0);
  if (amount <= 0) return null;
  const method = order.paymentMethod === "vnpay" || order.paymentMethod === "momo" ? order.paymentMethod : "bank";
  return tx.refund.create({ data: { orderId: order.id, amount, method, note: note.slice(0, 300) } });
}

export async function createRefund(orderCode: string, amount: number, method = "bank", note = "") {
  const order = await prisma.order.findUnique({ where: { code: orderCode.trim() } });
  if (!order) throw new Error("Không thấy đơn");
  const value = Math.round(amount);
  if (value <= 0) throw new Error("Số tiền hoàn phải > 0");
  if (!REFUND_METHODS.includes(method as (typeof REFUND_METHODS)[number])) {
    throw new Error("Phương thức hoàn không hỗ trợ");
  }
  // Check + ghi trong CÙNG transaction; re-check sau insert để chặn đua song song.
  return prisma.$transaction(async (tx) => {
    const before = await tx.refund.aggregate({
      where: { orderId: order.id, status: { in: REFUND_HOLDING } },
      _sum: { amount: true },
    });
    if ((before._sum.amount || 0) + value > order.total) {
      throw new Error(`Vượt tổng đơn (đã hoàn ${before._sum.amount || 0}/${order.total})`);
    }
    const created = await tx.refund.create({
      data: { orderId: order.id, amount: value, method, note: note.slice(0, 300) },
    });
    const after = await tx.refund.aggregate({
      where: { orderId: order.id, status: { in: REFUND_HOLDING } },
      _sum: { amount: true },
    });
    if ((after._sum.amount || 0) > order.total) {
      throw new Error(`Vượt tổng đơn (đã hoàn ${after._sum.amount || 0}/${order.total})`);
    }
    return created;
  });
}

export async function listRefunds(status?: string) {
  return prisma.refund.findMany({
    where: status ? { status } : undefined,
    orderBy: { createdAt: "desc" },
    include: { order: { select: { code: true, customer: true, paymentMethod: true, paymentRef: true } } },
  });
}

/**
 * Gọi cổng hoàn tiền thật (VNPay / MoMo) — cần Order.paymentRef đã lưu
 * vnp_TransactionNo / transId lúc IPN thành công.
 */
export async function executeGatewayRefund(
  order: {
    code: string;
    total: number;
    paymentRef: string;
    createdAt: Date;
  },
  amount: number,
  method: "vnpay" | "momo",
  createdBy: string,
): Promise<{ ok: boolean; message: string; unknown?: boolean }> {
  try {
    if (method === "momo") {
      if (!order.paymentRef) {
        return { ok: false, message: "Đơn thiếu transId (paymentRef) của MoMo" };
      }
      const { refundMomo } = await import("@/server/momo");
      return await refundMomo({ orderId: order.code, amount, transId: order.paymentRef });
    }
    if (!order.paymentRef) {
      return { ok: false, message: "Đơn thiếu vnp_TransactionNo (paymentRef) của VNPay" };
    }
    const { refundVnpay } = await import("@/server/vnpay");
    const d = order.createdAt;
    const pad = (n: number) => String(n).padStart(2, "0");
    const transactionDate =
      `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
      `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    // full = hoàn trọn giao dịch gốc trong 1 lần; mọi trường hợp khác là hoàn một phần.
    const full = amount === order.total;
    return await refundVnpay({
      txnRef: order.code,
      amount,
      transactionNo: order.paymentRef,
      transactionDate,
      createdBy,
      full,
    });
  } catch (e) {
    // Mất mạng / hết giờ chờ: cổng có thể ĐÃ hoàn → không được coi là thất bại rồi cho hoàn lại.
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError" || e instanceof TypeError)) {
      return { ok: false, unknown: true, message: "Chưa rõ kết quả từ cổng — kiểm tra trên trang quản lý của cổng rồi chốt phiếu" };
    }
    return { ok: false, message: e instanceof Error ? e.message : "Lỗi gọi cổng hoàn tiền" };
  }
}

export async function setRefundStatus(id: string, status: "completed" | "failed") {
  const refund = await prisma.refund.findUnique({ where: { id } });
  if (!refund || !["pending", "processing"].includes(refund.status)) throw new Error("Hoàn tiền không ở trạng thái chờ");
  return prisma.refund.update({ where: { id }, data: { status } });
}

/**
 * Gọi cổng cho phiếu đang chờ: thành công → completed; cổng từ chối → về pending để thử lại / hoàn tay;
 * chưa rõ kết quả → giữ processing, admin tự đối chiếu rồi chốt.
 */
export async function executePendingRefund(id: string, createdBy: string) {
  const refund = await prisma.refund.findUnique({ where: { id }, include: { order: true } });
  if (!refund || refund.status !== "pending") throw new Error("Hoàn tiền không ở trạng thái chờ");
  if (refund.method !== "vnpay" && refund.method !== "momo") throw new Error("Phiếu này hoàn tay, không gọi cổng");
  // Claim trước khi gọi cổng — bấm 2 lần không hoàn 2 lần.
  const claimed = await prisma.refund.updateMany({ where: { id, status: "pending" }, data: { status: "processing" } });
  if (claimed.count !== 1) throw new Error("Phiếu đang được xử lý");
  const exec = await executeGatewayRefund(refund.order, refund.amount, refund.method, createdBy);
  if (!exec.unknown) {
    await prisma.refund.update({ where: { id }, data: { status: exec.ok ? "completed" : "pending" } });
  }
  return exec;
}
