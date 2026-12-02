/**
 * Dự báo nhập hàng — pure, client-safe.
 *
 * Cầu shop nhỏ thường "lác đác" (nhiều ngày 0 đơn) → trung bình động / SES đánh giá sai.
 * Dùng Croston + hiệu chỉnh Syntetos–Boylan (SBA), chuẩn cho intermittent demand:
 *   z = SES(cỡ đơn khác 0), p = SES(khoảng cách giữa 2 ngày có bán), rate = (1 − α/2)·z/p
 * Tồn an toàn: SS = Z(service)·σ_ngày·√L ; điểm đặt hàng ROP = rate·L + SS
 * Lượng gợi ý (order-up-to): ceil(rate·(L + R) + SS − tồn), R = chu kỳ xem lại.
 *
 * Giới hạn (ghi rõ): ngày hết hàng làm cầu bị "kiểm duyệt" (không bán vì không có hàng)
 * → rate có thể thấp hơn thực; chưa tách mùa vụ/khuyến mãi; dự báo theo sản phẩm, chưa theo SKU.
 */

export type RestockStatus = "out" | "urgent" | "reorder" | "ok" | "overstock" | "dead" | "idle";

export type RestockParams = {
  /** Thời gian chờ hàng về (ngày). */
  leadDays: number;
  /** Chu kỳ xem lại / đặt hàng (ngày). */
  reviewDays: number;
  /** Z của mức phục vụ (1.65 ≈ 95%). */
  serviceZ: number;
  alpha: number;
};

export const DEFAULT_RESTOCK: RestockParams = { leadDays: 7, reviewDays: 14, serviceZ: 1.65, alpha: 0.15 };

export type RestockPlan = {
  /** Cầu ước tính / ngày. */
  rate: number;
  /** Số ngày tồn hiện tại đủ bán (Infinity nếu không có cầu). */
  coverDays: number;
  safetyStock: number;
  reorderPoint: number;
  suggestQty: number;
  status: RestockStatus;
  /** Tổng bán trong cửa sổ quan sát. */
  soldInWindow: number;
};

/** Croston-SBA trên chuỗi cầu theo ngày (cũ → mới). Trả rate / ngày. */
export function crostonSba(series: number[], alpha = DEFAULT_RESTOCK.alpha): number {
  let z = 0;
  let p = 0;
  let gap = 1;
  let init = false;
  for (const d of series) {
    if (d > 0) {
      if (!init) {
        z = d;
        p = gap;
        init = true;
      } else {
        z = z + alpha * (d - z);
        p = p + alpha * (gap - p);
      }
      gap = 1;
    } else {
      gap += 1;
    }
  }
  if (!init) return 0;
  // Khoảng lặng hiện tại dài hơn p → cầu đã chậm lại; cập nhật p như thể ngày mai có bán.
  const pNow = gap > p ? p + alpha * (gap - p) : p;
  return Math.max(0, (1 - alpha / 2) * (z / pNow));
}

function stdev(xs: number[]) {
  if (xs.length < 2) return 0;
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

export function planRestock(series: number[], stock: number, params: Partial<RestockParams> = {}): RestockPlan {
  const P = { ...DEFAULT_RESTOCK, ...params };
  const L = Math.max(1, P.leadDays);
  const soldInWindow = series.reduce((s, x) => s + x, 0);
  const rate = crostonSba(series, P.alpha);
  const sigma = stdev(series.slice(-28));
  const safetyStock = Math.ceil(P.serviceZ * sigma * Math.sqrt(L));
  const reorderPoint = Math.ceil(rate * L + safetyStock);
  const coverDays = rate > 0 ? stock / rate : Number.POSITIVE_INFINITY;
  const target = rate * (L + Math.max(0, P.reviewDays)) + safetyStock;
  const suggestQty = rate > 0 ? Math.max(0, Math.ceil(target - stock)) : 0;

  let status: RestockStatus;
  if (soldInWindow === 0) status = stock > 0 ? "dead" : "idle";
  else if (stock <= 0) status = "out";
  else if (coverDays < L) status = "urgent";
  else if (stock <= reorderPoint) status = "reorder";
  else if (coverDays > 120) status = "overstock";
  else status = "ok";

  return {
    rate: Math.round(rate * 100) / 100,
    coverDays: Number.isFinite(coverDays) ? Math.round(coverDays * 10) / 10 : coverDays,
    safetyStock,
    reorderPoint,
    suggestQty: status === "out" || status === "urgent" || status === "reorder" ? suggestQty : 0,
    status,
    soldInWindow,
  };
}

export const RESTOCK_LABELS: Record<RestockStatus, string> = {
  out: "Hết hàng",
  urgent: "Nhập gấp",
  reorder: "Đến lúc đặt",
  ok: "Đủ hàng",
  overstock: "Tồn nhiều",
  dead: "Không bán được",
  idle: "Chưa có dữ liệu",
};

/** Thứ tự ưu tiên hiển thị (nhỏ = cần làm trước). */
export const RESTOCK_PRIORITY: Record<RestockStatus, number> = {
  out: 0,
  urgent: 1,
  reorder: 2,
  dead: 3,
  overstock: 4,
  ok: 5,
  idle: 6,
};
