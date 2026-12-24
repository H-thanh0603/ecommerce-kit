/** Giờ Việt Nam dạng yyyyMMddHHmmss — cổng VN đòi GMT+7 dù server chạy UTC. */
export function vnTimestamp(at: Date = new Date()): string {
  return new Date(at.getTime() + 7 * 3_600_000).toISOString().replace(/\D/g, "").slice(0, 14);
}

/**
 * Mã giao dịch gửi cổng: `<mã đơn>_<giờ VN>`. Cổng cấm trùng mã giữa các lần trả của cùng 1 đơn,
 * nên mỗi lần bấm trả lại phải là mã mới. Mã đơn không bao giờ chứa "_".
 */
export function paymentAttemptRef(orderCode: string, at: Date = new Date()): string {
  return `${orderCode}_${vnTimestamp(at)}`;
}

/** Ngược lại: mã giao dịch → mã đơn (chấp nhận cả mã cũ không có hậu tố). */
export function orderCodeFromRef(ref: string): string {
  return String(ref || "").trim().replace(/_\d{14}$/, "");
}

/** Giờ tạo giao dịch nằm trong mã — rỗng nếu là mã kiểu cũ. */
export function attemptTimestamp(ref: string): string {
  return /_(\d{14})$/.exec(String(ref || ""))?.[1] || "";
}
