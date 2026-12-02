/**
 * Benchmark COD Risk Shield + Dự báo nhập hàng ở quy mô thật.
 * Tạo schema Postgres tạm (bench<ts>), nạp N đơn giả lập, đo p50/p95, rồi DROP schema — không đụng dữ liệu shop.
 *
 *   npm run bench               # 30.000 đơn, 8.000 khách, 300 SP
 *   BENCH_ORDERS=100000 npm run bench
 */
import { getClientForSchema } from "@/server/db";
import { runWithTenant } from "@/server/tenant-context";
import { ensureSchema, dropSchema } from "@/server/test-schema";
import { assessCodRiskForOrders, assessCheckoutCodRisk, codConfirmQueue } from "@/server/cod-risk";
import { restockPlans } from "@/server/restock";

const S = `bench${Date.now()}`;
const N = Math.max(1000, Number(process.env.BENCH_ORDERS) || 30_000);
const CUSTOMERS = Math.max(100, Math.floor(N / 4));
const BATCH = 5000;

async function time(label: string, fn: () => Promise<unknown>, n = 20) {
  await fn();
  const t: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = performance.now();
    await fn();
    t.push(performance.now() - s);
  }
  t.sort((a, b) => a - b);
  const p = (q: number) => t[Math.min(t.length - 1, Math.floor(t.length * q))].toFixed(1);
  console.log(`${label.padEnd(40)} p50=${p(0.5)}ms  p95=${p(0.95)}ms`);
}

async function main() {
  await ensureSchema(S);
  try {
    const db = getClientForSchema(S);
    const cat = await db.category.create({ data: { slug: "c", name: "C" } });
    await db.product.createMany({
      data: Array.from({ length: 300 }, (_, i) => ({
        id: `bp${i}`, slug: `bp${i}`, name: `SP ${i}`, description: "", price: 100_000 + i * 1000, stock: (i * 7) % 60, categoryId: cat.id,
      })),
    });
    const now = Date.now();
    const statuses = ["completed", "completed", "completed", "cancelled", "pending", "confirmed", "shipping"];
    const orders = Array.from({ length: N }, (_, i) => ({
      id: `bo${i}`, code: `B-${i}`, seq: i + 1, customer: `Khách ${String.fromCharCode(65 + (i % 26))}`,
      email: `k${i % CUSTOMERS}@b.vn`, phone: `09${String(10_000_000 + (i % CUSTOMERS)).slice(-8)}`,
      address: "12 Lê Lợi, P. Bến Nghé, Quận 1, TP.HCM", subtotal: 500_000, shippingFee: 30_000, total: 530_000,
      paymentMethod: i % 5 === 0 ? "bankTransfer" : "cod", status: statuses[i % statuses.length],
      createdAt: new Date(now - (i % 120) * 86_400_000 - (i % 997) * 1000),
    }));
    for (let i = 0; i < N; i += BATCH) await db.order.createMany({ data: orders.slice(i, i + BATCH) });
    const items = orders.map((o, i) => ({
      orderId: o.id, productId: `bp${(i * 13) % 300}`, slug: "x", name: "x", image: "", price: 100_000, quantity: 1 + (i % 3),
    }));
    for (let i = 0; i < N; i += BATCH) await db.orderItem.createMany({ data: items.slice(i, i + BATCH) });
    const ev = orders
      .filter((o) => o.status !== "pending" && o.status !== "confirmed")
      .map((o) => ({ orderId: o.id, kind: "status", message: "Chuyển trạng thái → shipping" }));
    for (let i = 0; i < ev.length; i += BATCH) await db.orderEvent.createMany({ data: ev.slice(i, i + BATCH) });
    console.log({ orders: N, items: items.length, events: ev.length, customers: CUSTOMERS, products: 300 });

    await runWithTenant(S, async () => {
      const page = await db.order.findMany({
        where: { paymentMethod: "cod", status: { in: ["pending", "confirmed"] } }, take: 20, select: { id: true },
      });
      await time("assessCodRiskForOrders (20 đơn/trang)", () => assessCodRiskForOrders(page.map((o) => o.id)));
      await time("assessCheckoutCodRisk (1 checkout)", () =>
        assessCheckoutCodRisk({
          phone: "0910001234", email: "k1234@b.vn", customer: "An", address: "12 Lê Lợi, Q1, HCM",
          items: [{ productId: "bp1", quantity: 1 }],
        }),
      );
      await time("codConfirmQueue (quét 100 đơn mở)", () => codConfirmQueue(6, 100));
      await time("restockPlans (56 ngày, 300 SP)", () => restockPlans());
    });
  } finally {
    await dropSchema(S);
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
