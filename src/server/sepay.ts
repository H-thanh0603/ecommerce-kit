/**
 * SePay webhook — tự động gạch đơn chuyển khoản.
 * SePay POST JSON về route này, kèm header `Authorization: Apikey <SEPAY_API_KEY>`.
 * Khách ghi nội dung CK là mã đơn (VD: EK-00012) thì đơn tự chuyển paid.
 * Lưu ý: bearer bắt buộc theo docs SePay nên không thể IP-allowlist — bù bằng constant-time compare.
 */

import { tenantEnv } from "@/server/tenant-env";
import { siteConfig } from "@/config/site";
import { safeEqual } from "@/server/crypto-util";

export function sepayConfigured() {
  return Boolean(tenantEnv("SEPAY_API_KEY"));
}

export function extractOrderCode(content: string): string | null {
  const prefix = siteConfig.orders.codePrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Mã đơn: prefix + 5-12 ký tự hoa/số (cũ là 5 chữ số, mới là 8 ký tự ngẫu nhiên).
  const m = new RegExp(`${prefix}-[A-Z0-9]{5,12}(?![A-Z0-9])`, "i").exec(content || "");
  return m ? m[0].toUpperCase() : null;
}

export type SepayStore = {
  findOrder: (code: string) => Promise<{ code: string; total: number; paymentStatus: string; paymentMethod: string } | null>;
  markPaid: (code: string, ref?: string) => Promise<void>;
};

export async function handleSepayWebhook(
  headers: { authorization?: string },
  body: { content?: string; transferAmount?: number; code?: string; referenceCode?: string },
  store: SepayStore,
): Promise<{ ok: boolean; message: string }> {
  if (!sepayConfigured()) return { ok: false, message: "Chưa cấu hình SEPAY_API_KEY" };
  const auth = headers.authorization || "";
  const key = tenantEnv("SEPAY_API_KEY");
  if (!safeEqual(auth, `Apikey ${key}`) && !safeEqual(auth, `Bearer ${key}`)) {
    return { ok: false, message: "Sai API key" };
  }
  const code = extractOrderCode(`${body.content || ""} ${body.code || ""}`);
  if (!code) return { ok: true, message: "Bỏ qua: không thấy mã đơn" };
  const order = await store.findOrder(code).catch(() => null);
  if (!order) return { ok: true, message: "Bỏ qua: không thấy đơn" };
  if (order.paymentStatus === "paid") return { ok: true, message: "Đơn đã paid" };
  if (Number(body.transferAmount || 0) < order.total) {
    return { ok: true, message: `Bỏ qua: CK ${body.transferAmount} < tổng ${order.total}` };
  }
  await store.markPaid(code, String(body.referenceCode || ""));
  return { ok: true, message: `Đã gạch đơn ${code}` };
}
