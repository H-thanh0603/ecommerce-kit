import { summarizeProfit, type ProfitOrder } from "@/lib/profit";
import { prisma } from "@/server/db";
import { discountFromPoints } from "@/server/membership";
import { parseJson } from "@/server/map";
import type { ReturnItem } from "@/server/returns";
import { vnMidnightUtc } from "@/server/shop-stats";
import type { AdminProduct, Product } from "@/types";

const DAY = 86_400_000;

/** Gắn giá vốn cho màn admin. `toProduct` cố ý KHÔNG có giá vốn vì nó đi ra API công khai. */
export async function withCosts(products: Product[]): Promise<AdminProduct[]> {
  const rows = await prisma.product.findMany({
    where: { id: { in: products.map((p) => p.id) } },
    select: { id: true, costPrice: true, skus: { select: { label: true, costPrice: true } } },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return products.map((p) => {
    const row = byId.get(p.id);
    return {
      ...p,
      costPrice: row?.costPrice ?? null,
      skuCosts: Object.fromEntries((row?.skus ?? []).map((s) => [s.label, s.costPrice])),
    };
  });
}

/** Đơn hoàn tất đặt trong [from, to) → dữ liệu tính lãi. */
async function loadOrders(from: Date, to: Date): Promise<ProfitOrder[]> {
  const rows = await prisma.order.findMany({
    where: { status: "completed", createdAt: { gte: from, lt: to } },
    select: {
      subtotal: true,
      discount: true,
      pointsUsed: true,
      refunds: { where: { status: "completed" }, select: { amount: true } },
      returns: { where: { status: "completed" }, select: { itemsJson: true } },
      items: {
        select: {
          productId: true,
          skuId: true,
          name: true,
          price: true,
          quantity: true,
          unit: true,
          costPrice: true,
          product: { select: { costPrice: true } },
          sku: { select: { costPrice: true } },
        },
      },
    },
  });
  return rows.map((o) => {
    const returned = new Map<string, number>();
    for (const r of o.returns) {
      for (const it of parseJson<ReturnItem[]>(r.itemsJson, [])) {
        const key = `${it.productId}|${it.skuId || ""}`;
        returned.set(key, (returned.get(key) ?? 0) + it.quantity);
      }
    }
    return {
      subtotal: o.subtotal,
      discount: o.discount + discountFromPoints(o.pointsUsed),
      refunded: o.refunds.reduce((s, r) => s + r.amount, 0),
      lines: o.items.map((i) => ({
        productId: i.productId,
        name: i.name,
        price: i.price,
        quantity: i.quantity,
        unit: i.unit,
        // Đơn cũ chưa chụp giá vốn → tạm dùng giá vốn hiện tại.
        cost: i.costPrice ?? i.sku?.costPrice ?? i.product.costPrice,
        returned: returned.get(`${i.productId}|${i.skuId || ""}`) ?? 0,
      })),
    };
  });
}

/** Lãi gộp N ngày gần nhất (tính cả hôm nay, giờ VN) kèm kỳ liền trước để so sánh. */
export async function profitReport(days: number, now = new Date()) {
  const to = new Date(vnMidnightUtc(now).getTime() + DAY);
  const from = new Date(to.getTime() - days * DAY);
  const prevFrom = new Date(from.getTime() - days * DAY);
  const [cur, prev] = await Promise.all([loadOrders(from, to), loadOrders(prevFrom, from)]);
  return { orders: cur.length, current: summarizeProfit(cur), previous: summarizeProfit(prev) };
}
