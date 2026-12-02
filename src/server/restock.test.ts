import { describe, expect, it } from "vitest";
import { crostonSba, planRestock } from "@/lib/forecast";
import { prisma } from "./db";
import { nextOrderSeq } from "./order";
import { dailySeries, restockPlans, restockWindowStart } from "./restock";

const zeros = (n: number) => new Array<number>(n).fill(0);

describe("Croston-SBA", () => {
  it("cầu đều 2/ngày → rate ≈ 2·(1−α/2)", () => {
    expect(crostonSba(new Array(30).fill(2), 0.15)).toBeCloseTo(2 * 0.925, 2);
  });

  it("cầu lác đác (3 cái mỗi 3 ngày) → rate ≈ 1/ngày thay vì 3", () => {
    const s = Array.from({ length: 42 }, (_, i) => (i % 3 === 2 ? 3 : 0));
    const r = crostonSba(s, 0.15);
    expect(r).toBeGreaterThan(0.85);
    expect(r).toBeLessThan(1.05);
  });

  it("không bán ngày nào → 0; khoảng lặng dài cuối chuỗi kéo rate xuống", () => {
    expect(crostonSba(zeros(56))).toBe(0);
    const active = [...new Array(28).fill(1), ...zeros(2)];
    const quiet = [...new Array(28).fill(1), ...zeros(25)];
    expect(crostonSba(quiet)).toBeLessThan(crostonSba(active));
  });
});

describe("planRestock", () => {
  const steady = new Array(56).fill(2);

  it("tồn đủ < lead time → nhập gấp, gợi ý đủ cho lead + chu kỳ", () => {
    const p = planRestock(steady, 6, { leadDays: 7, reviewDays: 14 });
    expect(p.status).toBe("urgent");
    expect(p.coverDays).toBeLessThan(7);
    // rate≈1.85 × 21 ngày ≈ 39 − 6 tồn ≈ 33 (σ = 0 vì cầu đều)
    expect(p.suggestQty).toBeGreaterThanOrEqual(32);
    expect(p.suggestQty).toBeLessThanOrEqual(34);
  });

  it("tồn dưới điểm đặt hàng nhưng còn > lead → đến lúc đặt", () => {
    const noisy = Array.from({ length: 56 }, (_, i) => (i % 2 ? 4 : 0));
    const p = planRestock(noisy, 16, { leadDays: 7 });
    expect(p.safetyStock).toBeGreaterThan(0);
    expect(p.status).toBe("reorder");
    expect(p.suggestQty).toBeGreaterThan(0);
  });

  it("hết hàng / tồn chết / tồn nhiều / đủ hàng", () => {
    expect(planRestock(steady, 0).status).toBe("out");
    expect(planRestock(zeros(56), 40).status).toBe("dead");
    expect(planRestock(zeros(56), 0).status).toBe("idle");
    expect(planRestock(steady, 1000).status).toBe("overstock");
    const ok = planRestock(steady, 60);
    expect(ok.status).toBe("ok");
    expect(ok.suggestQty).toBe(0);
  });
});

describe("restock DB", () => {
  it("dailySeries bỏ mục ngoài cửa sổ, cộng dồn theo ngày", () => {
    const start = new Date("2026-11-01T00:00:00Z");
    const s = dailySeries(
      [
        { productId: "a", quantity: 2, createdAt: new Date("2026-11-01T05:00:00Z") },
        { productId: "a", quantity: 1, createdAt: new Date("2026-11-01T20:00:00Z") },
        { productId: "a", quantity: 9, createdAt: new Date("2026-10-31T23:00:00Z") },
        { productId: "a", quantity: 4, createdAt: new Date("2026-11-03T01:00:00Z") },
      ],
      start,
      3,
    );
    expect(s.get("a")).toEqual([3, 0, 4]);
  });

  it("restockPlans trả mọi SP đang bán, xếp việc cần làm lên đầu", async () => {
    const { rows, summary, windowDays } = await restockPlans();
    expect(windowDays).toBe(56);
    expect(rows.length).toBeGreaterThan(0);
    const prio = { out: 0, urgent: 1, reorder: 2, dead: 3, overstock: 4, ok: 5, idle: 6 };
    for (let i = 1; i < rows.length; i++) expect(prio[rows[i - 1].status]).toBeLessThanOrEqual(prio[rows[i].status]);
    expect(summary.needAction).toBe(rows.filter((r) => r.suggestQty > 0).length);
  });

  it("biên cửa sổ đúng tới phút, không lệch múi giờ session Postgres (DB dev = Asia/Ho_Chi_Minh)", async () => {
    const now = new Date();
    const start = restockWindowStart(now);
    const stamp = Date.now();
    const cat = await prisma.category.findFirstOrThrow();
    const pid = `rs-${stamp}`;
    await prisma.product.create({
      data: { id: pid, slug: pid, name: "Restock boundary", description: "", price: 10_000, stock: 3, categoryId: cat.id },
    });
    const ids: string[] = [];
    const mk = async (at: Date, quantity: number, status = "completed") => {
      const o = await prisma.$transaction(async (tx) => {
        const seq = await nextOrderSeq(tx);
        return tx.order.create({
          data: {
            code: `RS-${stamp}-${seq}`, seq, customer: "Biên", email: `rs-${stamp}@kit.vn`, phone: "0911111111",
            address: "1 Test, P1, Q1", subtotal: 0, shippingFee: 0, total: 0, paymentMethod: "cod", status,
            items: { create: [{ productId: pid, slug: pid, name: "x", image: "", price: 10_000, quantity }] },
          },
        });
      });
      // Backdate qua Prisma update (không raw SQL ghi ngày — quy ước AGENTS.md).
      await prisma.order.update({ where: { id: o.id }, data: { createdAt: at } });
      ids.push(o.id);
    };
    try {
      await mk(new Date(start.getTime() + 60_000), 2); // trong cửa sổ (ngày đầu)
      await mk(new Date(start.getTime() - 60_000), 50); // ngoài cửa sổ 1 phút
      await mk(new Date(now.getTime() - 60_000), 3); // hôm nay
      await mk(new Date(now.getTime() - 60_000), 40, "cancelled"); // huỷ → không tính cầu
      const row = (await restockPlans({}, now)).rows.find((r) => r.id === pid)!;
      expect(row.soldInWindow).toBe(5);
    } finally {
      await prisma.order.deleteMany({ where: { id: { in: ids } } });
      await prisma.product.delete({ where: { id: pid } });
    }
  });
});
