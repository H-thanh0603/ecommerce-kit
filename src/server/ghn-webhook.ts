import { GHN_STATUS_LABELS, ghnNeedsAttention, ghnSteps } from "@/lib/ghn-status";
import { safeEqual } from "@/server/crypto-util";
import { prisma } from "@/server/db";
import { alertShop } from "@/server/mail";
import { updateOrderStatus } from "@/server/order";
import { logOrderEvent } from "@/server/order-events";
import { tenantEnv } from "@/server/tenant-env";
import type { OrderStatus } from "@/types";

/**
 * Webhook trạng thái đơn GHN — https://developer.ghn.vn/en/docs/webhook/callback-order-status
 * GHN không ký payload; khai báo Custom header `X-Webhook-Token: <GHN_WEBHOOK_TOKEN>` trên Developer Portal.
 * Mã khác 2xx thì GHN gửi lại, nên chỉ trả lỗi khi gửi lại có ích.
 */
export type GhnCallback = {
  Type?: unknown;
  OrderCode?: unknown;
  Status?: unknown;
  Reason?: unknown;
  Time?: unknown;
  PartialReturnCode?: unknown;
};

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function handleGhnWebhook(token: string, body: GhnCallback): Promise<{ status: number; message: string }> {
  const secret = tenantEnv("GHN_WEBHOOK_TOKEN");
  if (!secret) return { status: 503, message: "Chưa cấu hình GHN_WEBHOOK_TOKEN" };
  if (!safeEqual(token, secret)) return { status: 401, message: "Sai token" };
  if (body.Type !== "switch_status") return { status: 200, message: "Bỏ qua: không phải đổi trạng thái" };

  const ghnCode = str(body.OrderCode, 50);
  const ghn = str(body.Status, 50);
  // Mã rỗng sẽ khớp MỌI đơn chưa có vận đơn → chặn trước khi truy vấn.
  if (!ghnCode || !ghn) return { status: 200, message: "Bỏ qua: thiếu mã vận đơn hoặc trạng thái" };
  const order = await prisma.order.findFirst({
    where: { ghnOrderCode: ghnCode },
    select: { id: true, code: true, status: true, ghnStatus: true, ghnStatusAt: true },
  });
  if (!order) return { status: 200, message: "Bỏ qua: không có đơn với vận đơn này" };

  const parsed = new Date(str(body.Time, 40));
  const at = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  if (order.ghnStatusAt && at < order.ghnStatusAt) return { status: 200, message: "Bỏ qua: tin cũ đến trễ" };

  // Giao 1 phần: tiền thu và hàng về đều khác đơn gốc, không tự hoàn tất.
  const partial = Boolean(str(body.PartialReturnCode, 50));
  // Chuyển trạng thái TRƯỚC khi ghi mốc GHN: lỗi giữa chừng thì lần gửi lại vẫn được xử lý.
  for (const next of partial ? [] : ghnSteps(order.status as OrderStatus, ghn)) {
    await updateOrderStatus(order.id, next, "ghn");
  }

  // GHN có thể gửi trùng: chỉ lần đầu ghi nhật ký và báo shop.
  const first = await prisma.order.updateMany({
    where: { id: order.id, NOT: { ghnStatus: ghn, ghnStatusAt: at } },
    data: { ghnStatus: ghn, ghnStatusAt: at },
  });
  if (first.count !== 1) return { status: 200, message: "Đã nhận trước đó" };

  const label = GHN_STATUS_LABELS[ghn] ?? ghn;
  const reason = str(body.Reason);
  const text = `GHN ${ghnCode}: ${label}${reason ? `. Lý do: ${reason}` : ""}${partial ? ". Giao 1 phần" : ""}`;
  await logOrderEvent(order.id, "shipping", text, "ghn");
  if (partial || ghnNeedsAttention(ghn)) {
    await alertShop(
      `[Cần xử lý] Đơn ${order.code}: ${partial ? "GHN chỉ giao 1 phần" : label}`,
      `${text}.\nHệ thống không tự hủy đơn hay hoàn tồn trong trường hợp này. ` +
        `Kiểm tra với GHN rồi cập nhật đơn ở trang quản trị. Nếu hủy đơn mà hàng không về, nhớ trừ lại tồn.`,
    );
  }
  return { status: 200, message: "OK" };
}
