import { lineAmount } from "@/types";

/** Lãi gộp — tính thuần, không đụng DB. Mọi số là tiền nguyên (đồng). */

export type ProfitOrder = {
  subtotal: number;
  /** Giảm giá mã + combo + điểm. KHÔNG gồm thẻ quà tặng (đó là tiền đã thu trước). */
  discount: number;
  /** Tiền đã hoàn cho khách. */
  refunded: number;
  lines: { productId: string; name: string; price: number; quantity: number; unit: string; cost: number | null; returned: number }[];
};

export type ProductProfit = {
  productId: string;
  name: string;
  revenue: number;
  /** null = có dòng bán chưa có giá vốn → không kết luận lãi cho sản phẩm này. */
  cost: number | null;
};

export type ProfitSummary = {
  revenue: number;
  /** Doanh thu của các dòng ĐÃ có giá vốn — lãi và biên chỉ tính trên phần này. */
  coveredRevenue: number;
  cost: number;
  profit: number;
  margin: number | null;
  products: ProductProfit[];
};

/** Chia `total` theo tỉ lệ `weights`, tổng các phần luôn đúng bằng `total` (không rơi mất đồng lẻ). */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  let seen = 0;
  let given = 0;
  return weights.map((w) => {
    seen += w;
    const upto = Math.round((total * seen) / sum);
    const part = upto - given;
    given = upto;
    return part;
  });
}

export function summarizeProfit(orders: ProfitOrder[]): ProfitSummary {
  const byProduct = new Map<string, ProductProfit>();
  let revenue = 0;
  let coveredRevenue = 0;
  let cost = 0;
  for (const o of orders) {
    const net = Math.max(0, o.subtotal - o.discount - o.refunded);
    const shares = allocate(net, o.lines.map((l) => lineAmount(l.price, l.quantity, l.unit)));
    o.lines.forEach((l, i) => {
      // Hàng khách trả đã nhập lại kho → không tính vào giá vốn hàng bán.
      const sold = Math.max(0, l.quantity - l.returned);
      const lineCost = l.cost == null ? null : lineAmount(l.cost, sold, l.unit);
      revenue += shares[i];
      if (lineCost != null) {
        coveredRevenue += shares[i];
        cost += lineCost;
      }
      const p = byProduct.get(l.productId) ?? { productId: l.productId, name: l.name, revenue: 0, cost: 0 };
      p.revenue += shares[i];
      p.cost = p.cost == null || lineCost == null ? null : p.cost + lineCost;
      byProduct.set(l.productId, p);
    });
  }
  const profit = coveredRevenue - cost;
  return {
    revenue,
    coveredRevenue,
    cost,
    profit,
    margin: coveredRevenue > 0 ? profit / coveredRevenue : null,
    products: [...byProduct.values()],
  };
}
