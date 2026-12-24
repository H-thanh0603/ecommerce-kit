import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { vnMidnightUtc } from "@/server/shop-stats";
import { skuPrice } from "@/lib/variants";
import { lineAmount } from "@/types";
import { planRestock, RESTOCK_PRIORITY, type RestockParams, type RestockPlan } from "@/lib/forecast";

/** Dự báo nhập hàng theo sản phẩm — chỉ đọc, 2 query cố định cho cả catalog. */

const DAY = 86_400_000;
export const RESTOCK_WINDOW_DAYS = 56;

export type RestockRow = RestockPlan & {
  id: string;
  name: string;
  slug: string;
  stock: number;
  price: number;
  /** Tiền nằm trong tồn: theo giá vốn, biến thể / SP chưa nhập giá vốn thì tạm theo giá bán. */
  stockValue: number;
  /** Đã đủ giá vốn → stockValue là vốn thật. */
  costed: boolean;
};

/** Pure — dựng chuỗi cầu theo ngày (cũ → mới) cho từng sản phẩm. */
export function dailySeries(
  items: { productId: string; quantity: number; createdAt: Date }[],
  start: Date,
  days: number,
): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const it of items) {
    const idx = Math.floor((it.createdAt.getTime() - start.getTime()) / DAY);
    if (idx < 0 || idx >= days) continue;
    let s = out.get(it.productId);
    if (!s) {
      s = new Array<number>(days).fill(0);
      out.set(it.productId, s);
    }
    s[idx] += it.quantity;
  }
  return out;
}

/** Cửa sổ kết thúc hết ngày hôm nay (giờ VN) — ngày hiện tại là phần tử cuối chuỗi. */
export function restockWindowStart(now = new Date()) {
  return new Date(vnMidnightUtc(now).getTime() - (RESTOCK_WINDOW_DAYS - 1) * DAY);
}

export async function restockPlans(params: Partial<RestockParams> = {}, now = new Date()) {
  const days = RESTOCK_WINDOW_DAYS;
  const start = restockWindowStart(now);
  const [products, items] = await Promise.all([
    prisma.product.findMany({
      where: { published: true },
      select: {
        id: true, name: true, slug: true, price: true, costPrice: true, unit: true, stock: true,
        skus: { select: { stock: true, price: true, costPrice: true } },
      },
    }),
    // 1 JOIN thay vì findMany lồng relation (Prisma tách 2 query + IN hàng chục nghìn id).
    // Cột createdAt là timestamp không múi giờ (UTC) — so với chuỗi ISO ép ::timestamp và đọc epoch
    // để KHÔNG phụ thuộc TimeZone của session Postgres (DB dev đặt Asia/Ho_Chi_Minh).
    prisma.$queryRaw<{ productId: string; quantity: number; ms: number }[]>(Prisma.sql`
      SELECT i."productId", i."quantity", (EXTRACT(EPOCH FROM o."createdAt") * 1000)::float8 AS ms
      FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
      WHERE o."createdAt" >= ${start.toISOString()}::timestamp AND o."status" NOT IN ('cancelled', 'returned')`),
  ]);
  const series = dailySeries(
    items.map((i) => ({ productId: i.productId, quantity: Number(i.quantity), createdAt: new Date(Number(i.ms)) })),
    start,
    days,
  );
  const empty = new Array<number>(days).fill(0);
  const rows: RestockRow[] = products.map((p) => {
    const stock = p.skus.length ? p.skus.reduce((s, k) => s + k.stock, 0) : p.stock;
    const held = p.skus.length ? p.skus : [{ stock: p.stock, price: null, costPrice: null }];
    const costed = held.every((k) => (k.costPrice ?? p.costPrice) != null);
    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      stock,
      price: p.price,
      stockValue: held.reduce(
        (s, k) => s + lineAmount(k.costPrice ?? p.costPrice ?? skuPrice(p, k), Math.max(0, k.stock), p.unit),
        0,
      ),
      costed,
      ...planRestock(series.get(p.id) ?? empty, stock, params),
    };
  });
  rows.sort(
    (a, b) =>
      RESTOCK_PRIORITY[a.status] - RESTOCK_PRIORITY[b.status] ||
      a.coverDays - b.coverDays ||
      b.stockValue - a.stockValue,
  );
  const count = (s: RestockRow["status"]) => rows.filter((r) => r.status === s).length;
  return {
    rows,
    windowDays: days,
    summary: {
      needAction: rows.filter((r) => r.suggestQty > 0).length,
      out: count("out"),
      urgent: count("urgent"),
      reorder: count("reorder"),
      dead: count("dead"),
      overstock: count("overstock"),
      /** Vốn nằm ở hàng không bán được / tồn quá nhiều. */
      idleValue: rows.filter((r) => r.status === "dead" || r.status === "overstock").reduce((s, r) => s + r.stockValue, 0),
      idleUncosted: rows.filter((r) => (r.status === "dead" || r.status === "overstock") && !r.costed).length,
    },
  };
}
