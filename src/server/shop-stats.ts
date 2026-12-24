import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { toProduct } from "@/server/map";
import { productInclude } from "@/server/product-include";
import { VOID_ORDER_STATUSES, type OrderStatus } from "@/types";

/** Tách từ order.ts — chỉ thống kê/vận hành admin, không liên quan ghi đơn. */

export const LOW_STOCK_THRESHOLD = 5;

const VN_TZ = "Asia/Ho_Chi_Minh";
const VN_DAY_MS = 86400000;
const vnDayFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: VN_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** YYYY-MM-DD của 1 mốc theo giờ VN. */
export function vnDateKey(d: Date) {
  return vnDayFmt.format(d);
}

/** Nửa đêm VN (00:00 Asia/Ho_Chi_Minh) của ngày chứa mốc d, trả về Date UTC tương ứng. VN = UTC+7 quanh năm. */
export function vnMidnightUtc(d: Date) {
  const [y, m, day] = vnDayFmt.format(d).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day) - 7 * 3600 * 1000);
}

/** Hàng sắp hết, ít trước. SP có biến thể xét từng biến thể: hết size S thì tổng tồn còn nhiều vẫn phải nhập. */
async function lowStockItems(take = 8) {
  const low = { stock: { lte: LOW_STOCK_THRESHOLD } };
  const plain = { published: true, skus: { none: {} }, ...low } satisfies Prisma.ProductWhereInput;
  const [count, products, skus] = await Promise.all([
    prisma.product.count({ where: { OR: [plain, { published: true, skus: { some: low } }] } }),
    prisma.product.findMany({ where: plain, orderBy: { stock: "asc" }, take, select: { id: true, name: true, stock: true } }),
    prisma.sku.findMany({
      where: { ...low, product: { published: true } },
      orderBy: { stock: "asc" },
      take,
      select: { label: true, stock: true, product: { select: { id: true, name: true } } },
    }),
  ]);
  const items = [
    ...products.map((p) => ({ ...p, label: "" })),
    ...skus.map((k) => ({ id: k.product.id, name: k.product.name, label: k.label, stock: k.stock })),
  ];
  return { count, items: items.sort((a, b) => a.stock - b.stock).slice(0, take) };
}

export type StatsRangeDays = 7 | 30 | 90;

export async function shopStats(rangeDays: StatsRangeDays = 7) {
  const safeDays: StatsRangeDays = rangeDays === 30 || rangeDays === 90 ? rangeDays : 7;
  const now = new Date();
  const startToday = vnMidnightUtc(now);
  const [ny, nm] = vnDateKey(now).split("-").map(Number);
  const startMonth = new Date(Date.UTC(ny, nm - 1, 1) - 7 * 3600 * 1000);
  const startYesterday = new Date(startToday.getTime() - VN_DAY_MS);
  const startPrevMonth = new Date(Date.UTC(ny, nm - 2, 1) - 7 * 3600 * 1000);
  const startRange = new Date(startToday.getTime() - (safeDays - 1) * VN_DAY_MS);
  const open: OrderStatus[] = ["pending", "confirmed", "shipping", "returning"];

  const [
    booked, collected, today, month, yesterday, prevMonth,
    byStatus, productCount, low, topRows, leadCount, weekOrders,
    refundsPending, returnsPending, reviewsPending,
  ] = await Promise.all([
    prisma.order.aggregate({ _sum: { total: true }, _count: true, where: { status: { notIn: VOID_ORDER_STATUSES } } }),
    prisma.order.aggregate({ _sum: { total: true }, _count: true, where: { status: "completed" } }),
    prisma.order.aggregate({
      _sum: { total: true },
      _count: true,
      where: { status: { notIn: VOID_ORDER_STATUSES }, createdAt: { gte: startToday } },
    }),
    prisma.order.aggregate({
      _sum: { total: true },
      _count: true,
      where: { status: { notIn: VOID_ORDER_STATUSES }, createdAt: { gte: startMonth } },
    }),
    // Kỳ trước để KPI có mốc so sánh (rule: "Bao nhiêu? So với cái gì?")
    prisma.order.aggregate({
      _sum: { total: true },
      where: { status: { notIn: VOID_ORDER_STATUSES }, createdAt: { gte: startYesterday, lt: startToday } },
    }),
    prisma.order.aggregate({
      _sum: { total: true },
      where: { status: { notIn: VOID_ORDER_STATUSES }, createdAt: { gte: startPrevMonth, lt: startMonth } },
    }),
    prisma.order.groupBy({ by: ["status"], _count: true, _sum: { total: true } }),
    prisma.product.count({ where: { published: true } }),
    lowStockItems(),
    prisma.product.findMany({ orderBy: { sold: "desc" }, take: 5, include: productInclude }),
    prisma.lead.count(),
    prisma.order.findMany({
      where: { createdAt: { gte: startRange }, status: { notIn: VOID_ORDER_STATUSES } },
      select: { createdAt: true, total: true },
    }),
    // Việc chờ xử lý — dashboard phải trả lời "tôi cần làm gì tiếp theo?"
    prisma.refund.count({ where: { status: "pending" } }),
    prisma.returnRequest.count({ where: { status: "pending" } }),
    prisma.review.count({ where: { status: "pending" } }),
  ]);

  const dayTotals = new Map<string, number>();
  for (const o of weekOrders) {
    const k = vnDateKey(o.createdAt);
    dayTotals.set(k, (dayTotals.get(k) ?? 0) + o.total);
  }
  const days = Array.from({ length: safeDays }, (_, i) => {
    const d = new Date(startRange.getTime() + i * VN_DAY_MS);
    const key = vnDateKey(d);
    return { date: key.slice(5), total: dayTotals.get(key) ?? 0 };
  });

  return {
    orderCount: booked._count,
    productCount,
    revenue: booked._sum.total ?? 0,
    revenueCollected: collected._sum.total ?? 0,
    revenueToday: today._sum.total ?? 0,
    revenueMonth: month._sum.total ?? 0,
    revenueYesterday: yesterday._sum.total ?? 0,
    revenuePrevMonth: prevMonth._sum.total ?? 0,
    ordersToday: today._count,
    refundsPending,
    returnsPending,
    reviewsPending,
    ordersOpen: byStatus.filter((s) => open.includes(s.status as OrderStatus)).reduce((n, s) => n + s._count, 0),
    lowStock: low.count,
    byStatus: byStatus.map((s) => ({ status: s.status, count: s._count, total: s._sum.total ?? 0 })),
    lowProducts: low.items,
    topProducts: topRows.map(toProduct),
    leadCount,
    days,
  };
}

/** Email nhận cảnh báo vận hành: shop gốc = ADMIN_EMAIL; shop tenant = admin của chính shop đó. */
export async function shopAlertEmail(): Promise<string> {
  const { getTenantSchema } = await import("@/server/tenant-context");
  if (getTenantSchema() !== "public") {
    const owner = await prisma.user.findFirst({
      where: { role: "admin" },
      orderBy: { createdAt: "asc" },
      select: { email: true },
    });
    if (owner) return owner.email;
  }
  return process.env.ADMIN_EMAIL || (await import("@/config/site")).siteConfig.admin.email;
}

/** Mail cho admin khi tồn chạm ngưỡng — mỗi SKU 1 mail/ngày (chống spam). */
export async function alertLowStock(items: Array<{ productId: string; skuId?: string }>) {
  try {
    if (!items.length) return;
    const admin = await shopAlertEmail();
    const startDay = vnMidnightUtc(new Date());
    // Gộp N+1 query thành batch: 1 findMany SKU + 1 findMany Product + 1 findMany MailLog.
    const skuIds = [...new Set(items.filter((i) => i.skuId).map((i) => i.skuId as string))];
    const skus = skuIds.length
      ? await prisma.sku.findMany({ where: { id: { in: skuIds } }, include: { product: true } })
      : [];
    const skuById = new Map(skus.map((s) => [s.id, s]));
    const needProductIds = [
      ...new Set(items.filter((i) => !i.skuId || !skuById.has(i.skuId)).map((i) => i.productId)),
    ];
    const products = needProductIds.length
      ? await prisma.product.findMany({ where: { id: { in: needProductIds } } })
      : [];
    const productById = new Map(products.map((p) => [p.id, p]));
    for (const s of skus) productById.set(s.product.id, s.product);
    const lows = new Map<string, { name: string; label: string; stock: number }>();
    for (const it of items) {
      const sku = it.skuId ? skuById.get(it.skuId) : undefined;
      const product = sku?.product || productById.get(it.productId);
      if (!product) continue;
      const stock = sku ? sku.stock : product.stock;
      if (stock > LOW_STOCK_THRESHOLD) continue;
      const tag = `lowstock:${sku?.id || product.id}`;
      if (!lows.has(tag)) {
        lows.set(tag, { name: product.name, label: sku?.label || "", stock });
      }
    }
    if (!lows.size) return;
    const sentToday = await prisma.mailLog.findMany({
      where: { to: admin, createdAt: { gte: startDay }, body: { contains: "lowstock:" } },
      select: { body: true },
    });
    const sentBody = sentToday.map((m) => m.body).join("\n");
    const { sendMail } = await import("@/server/mail");
    for (const [tag, info] of lows) {
      if (sentBody.includes(tag)) continue;
      await sendMail(
        admin,
        `[Tồn thấp] ${info.name}${info.label ? ` (${info.label})` : ""} còn ${info.stock}`,
        `${tag} — nhập thêm hàng. Ngưỡng ${LOW_STOCK_THRESHOLD}.`,
      );
    }
  } catch {
    /* best-effort */
  }
}
