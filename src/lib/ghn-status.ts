import { ORDER_TRANSITIONS, type OrderStatus } from "@/types";

/** Trạng thái vận đơn GHN — https://developer.ghn.vn/en/docs/master-data/order-status */
export const GHN_STATUS_LABELS: Record<string, string> = {
  ready_to_pick: "Chờ lấy hàng",
  picking: "Đang đi lấy hàng",
  money_collect_picking: "Đang thu tiền người gửi",
  picked: "Đã lấy hàng",
  storing: "Đang ở kho GHN",
  sorting: "Đang phân loại",
  transporting: "Đang luân chuyển",
  delivering: "Đang giao cho khách",
  money_collect_delivering: "Đang thu tiền khách",
  delivered: "Đã giao",
  delivery_fail: "Giao không thành công",
  waiting_to_return: "Chờ trả hàng về shop",
  return: "Trả hàng về shop",
  return_transporting: "Đang luân chuyển về shop",
  return_sorting: "Đang phân loại để trả",
  returning: "Đang trả về shop",
  return_fail: "Trả hàng không thành công",
  returned: "Đã trả về shop",
  cancel: "GHN đã hủy vận đơn",
  exception: "Sự cố, cần xử lý tay",
  lost: "GHN làm mất hàng",
  damage: "Hàng bị hư hỏng",
  scrap: "Hàng bị tiêu hủy",
};

const TARGET: Record<string, OrderStatus> = {
  picked: "shipping",
  transporting: "shipping",
  delivering: "shipping",
  money_collect_delivering: "shipping",
  delivered: "completed",
  waiting_to_return: "returning",
  return: "returning",
  return_transporting: "returning",
  return_sorting: "returning",
  returning: "returning",
  return_fail: "returning",
  returned: "returned",
};

/** Hàng không về kho hoặc GHN dừng giữa chừng: hệ thống không tự đoán, báo người xử lý. */
const NEEDS_HUMAN = new Set(["return_fail", "cancel", "exception", "lost", "damage", "scrap"]);

export function ghnNeedsAttention(status: string) {
  return NEEDS_HUMAN.has(status);
}

/**
 * Các bước chuyển trạng thái đơn khi GHN báo `ghn`. Rỗng = không đổi gì.
 * GHN có thể bỏ sót callback (vd chưa báo "picked" đã báo "delivered") → đi qua `shipping` cho đúng state machine.
 */
export function ghnSteps(current: OrderStatus, ghn: string): OrderStatus[] {
  const target = TARGET[ghn];
  if (!target || target === current) return [];
  const next = ORDER_TRANSITIONS[current];
  // Đơn đang trên đường về: chỉ "đang giao" mới là giao lại, luân chuyển / đã lấy là tin cũ.
  if (current === "returning" && target === "shipping" && ghn !== "delivering" && ghn !== "money_collect_delivering") return [];
  if (next.includes(target)) return [target];
  if (next.includes("shipping") && ORDER_TRANSITIONS.shipping.includes(target)) return ["shipping", target];
  return [];
}
