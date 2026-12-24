import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { skuPrice } from "@/lib/variants";
import { lineAmount } from "@/types";
import { getTenantSchema } from "@/server/tenant-context";
import { getEffectiveSiteConfig } from "@/server/settings";
import {
  DEFAULT_BASE_RATE,
  normalizeVnPhone,
  phoneVariants,
  scoreCodRisk,
  type CodRisk,
  type CodRiskHistory,
} from "@/lib/cod-risk";

/**
 * COD Risk Shield — lớp DB cho `src/lib/cod-risk.ts` (chấm điểm pure).
 * Chỉ đọc; không ghi Order. Mọi hàm chạy trong ALS tenant của request (prisma proxy).
 */

const DAY = 86_400_000;
const BASE_WINDOW_DAYS = 365;
/** Số đơn COD "ảo" khi co tỉ lệ bom của shop về mức VECOM — shop mới không bị chấm lệch. */
const BASE_PRIOR_ORDERS = 30;
const HISTORY_LIMIT = 2_000;

/** Đơn bị huỷ SAU khi đã đi giao (có vận đơn hoặc từng chuyển → shipping) = từ chối nhận. */
const shippedEvent = { kind: "status", message: { endsWith: "→ shipping" } } satisfies Prisma.OrderEventWhereInput;
const refusedWhere = {
  OR: [
    { status: { in: ["returning", "returned"] } },
    { status: "cancelled", ghnOrderCode: { not: "" } },
    { status: "cancelled", events: { some: shippedEvent } },
  ],
} satisfies Prisma.OrderWhereInput;

const BASE_TTL_MS = 10 * 60_000;
/** Cache theo schema tenant — tỉ lệ nền 365 ngày đổi rất chậm, không cần đếm lại mỗi request. */
const baseCache = new Map<string, { at: number; rate: number }>();

/** Tỉ lệ bom nền của shop (empirical Bayes): (bom + 0.1·30) / (bom + hoàn tất + 30). Cache 10 phút / tenant. */
export async function shopRefusalBaseRate(now = new Date()): Promise<number> {
  const key = getTenantSchema();
  const hit = baseCache.get(key);
  if (hit && now.getTime() - hit.at < BASE_TTL_MS && now.getTime() >= hit.at) return hit.rate;
  const rate = await computeBaseRate(now);
  baseCache.set(key, { at: now.getTime(), rate });
  return rate;
}

async function computeBaseRate(now: Date): Promise<number> {
  const since = new Date(now.getTime() - BASE_WINDOW_DAYS * DAY);
  const scope = { paymentMethod: "cod", createdAt: { gte: since } } satisfies Prisma.OrderWhereInput;
  const [refused, completed] = await Promise.all([
    prisma.order.count({ where: { ...scope, ...refusedWhere } }),
    prisma.order.count({ where: { ...scope, status: "completed" } }),
  ]);
  return (refused + DEFAULT_BASE_RATE * BASE_PRIOR_ORDERS) / (refused + completed + BASE_PRIOR_ORDERS);
}

type Target = {
  id?: string;
  phone: string;
  email: string;
  createdAt: Date;
};

type HistoryRow = {
  id: string;
  phone: string;
  email: string;
  status: string;
  ghnOrderCode: string;
  createdAt: Date;
  events: { id: string }[];
};

async function loadHistory(targets: Target[]): Promise<HistoryRow[]> {
  const phones = [...new Set(targets.flatMap((t) => phoneVariants(t.phone)))];
  const emails = [...new Set(targets.flatMap((t) => [t.email.trim(), t.email.trim().toLowerCase()]).filter(Boolean))];
  if (!phones.length && !emails.length) return [];
  return prisma.order.findMany({
    where: {
      OR: [...(phones.length ? [{ phone: { in: phones } }] : []), ...(emails.length ? [{ email: { in: emails } }] : [])],
    },
    select: {
      id: true,
      phone: true,
      email: true,
      status: true,
      ghnOrderCode: true,
      createdAt: true,
      events: { where: shippedEvent, select: { id: true }, take: 1 },
    },
    orderBy: { createdAt: "desc" },
    take: HISTORY_LIMIT,
  });
}

/** Pure — gom lịch sử của 1 target từ tập đơn đã nạp (test được không cần DB). */
export function historyOf(target: Target, rows: HistoryRow[]): CodRiskHistory {
  const phone = normalizeVnPhone(target.phone);
  const email = target.email.trim().toLowerCase();
  const h: CodRiskHistory = { refused: 0, completed: 0, cancelledEarly: 0, recent: 0 };
  for (const r of rows) {
    if (target.id && r.id === target.id) continue;
    const same = (phone && normalizeVnPhone(r.phone) === phone) || (email && r.email.trim().toLowerCase() === email);
    if (!same) continue;
    if (r.status === "completed") h.completed += 1;
    else if (r.status === "returning" || r.status === "returned") h.refused += 1;
    else if (r.status === "cancelled") {
      if (r.ghnOrderCode || r.events.length) h.refused += 1;
      else h.cancelledEarly += 1;
    }
    if (Math.abs(r.createdAt.getTime() - target.createdAt.getTime()) <= DAY) h.recent += 1;
  }
  return h;
}

/** Chấm rủi ro cho các đơn COD theo id — 4 query cố định, không N+1. Đơn không phải COD bị bỏ qua. */
export async function assessCodRiskForOrders(ids: string[]): Promise<Record<string, CodRisk>> {
  if (!ids.length) return {};
  const [orders, site, baseRate] = await Promise.all([
    prisma.order.findMany({
      where: { id: { in: ids }, paymentMethod: "cod" },
      select: { id: true, phone: true, email: true, customer: true, address: true, total: true, userId: true, createdAt: true },
    }),
    getEffectiveSiteConfig(),
    shopRefusalBaseRate(),
  ]);
  if (!orders.length) return {};
  const rows = await loadHistory(orders);
  const out: Record<string, CodRisk> = {};
  for (const o of orders) {
    out[o.id] = scoreCodRisk({
      phone: o.phone,
      customer: o.customer,
      address: o.address,
      total: o.total,
      isGuest: !o.userId,
      history: historyOf(o, rows),
      baseRate,
      shipCost: site.shipping.defaultFee,
    });
  }
  return out;
}

export type CheckoutRiskInput = {
  phone: string;
  email: string;
  customer: string;
  address: string;
  userId?: string;
  items: { productId: string; quantity: number; skuId?: string; variantLabel?: string }[];
};

/** Chấm rủi ro TRƯỚC khi tạo đơn COD. Giá lấy từ DB — không tin giá client. */
export async function assessCheckoutCodRisk(input: CheckoutRiskInput, now = new Date()): Promise<CodRisk> {
  const ids = [...new Set(input.items.map((i) => i.productId))];
  const [products, site, baseRate, rows] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, price: true, unit: true, skus: { select: { id: true, label: true, price: true } } } }),
    getEffectiveSiteConfig(),
    shopRefusalBaseRate(now),
    loadHistory([{ phone: input.phone, email: input.email, createdAt: now }]),
  ]);
  const byId = new Map(products.map((p) => [p.id, p]));
  const subtotal = input.items.reduce((s, i) => {
    const p = byId.get(i.productId);
    if (!p) return s;
    const sku = p.skus.find((k) => (i.skuId ? k.id === i.skuId : k.label === i.variantLabel));
    return s + lineAmount(skuPrice(p, sku), i.quantity, p.unit);
  }, 0);
  return scoreCodRisk({
    phone: input.phone,
    customer: input.customer,
    address: input.address,
    total: subtotal,
    isGuest: !input.userId,
    history: historyOf({ phone: input.phone, email: input.email, createdAt: now }, rows),
    baseRate,
    shipCost: site.shipping.defaultFee,
  });
}

export type CodQueueItem = {
  id: string;
  code: string;
  customer: string;
  phone: string;
  total: number;
  status: string;
  risk: CodRisk;
};

/** Hàng đợi "cần gọi xác nhận": đơn COD đang mở (chưa giao) có rủi ro ≥ medium, xếp theo tổn thất kỳ vọng. */
export async function codConfirmQueue(limit = 8, scan = 100) {
  const open = await prisma.order.findMany({
    where: { paymentMethod: "cod", status: { in: ["pending", "confirmed"] } },
    select: { id: true, code: true, customer: true, phone: true, total: true, status: true },
    orderBy: { createdAt: "desc" },
    take: scan,
  });
  const risks = await assessCodRiskForOrders(open.map((o) => o.id));
  const flagged: CodQueueItem[] = open
    .map((o) => ({ ...o, risk: risks[o.id] }))
    .filter((o): o is CodQueueItem => Boolean(o.risk) && o.risk.level !== "low")
    .sort((a, b) => b.risk.expectedLoss - a.risk.expectedLoss || b.risk.probability - a.risk.probability);
  return {
    items: flagged.slice(0, limit),
    flagged: flagged.length,
    scanned: open.length,
    expectedLoss: flagged.reduce((s, o) => s + o.risk.expectedLoss, 0),
  };
}
