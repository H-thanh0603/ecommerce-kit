import { describe, expect, it } from "vitest";
import { allocate, summarizeProfit, type ProfitOrder } from "@/lib/profit";

const line = (over: Partial<ProfitOrder["lines"][number]> = {}) => ({
  productId: "a", name: "A", price: 100_000, quantity: 1, unit: "cai", cost: 60_000, returned: 0, ...over,
});

describe("lãi gộp", () => {
  it("allocate luôn đủ tổng, không rơi đồng lẻ", () => {
    expect(allocate(100, [1, 1, 1]).reduce((a, b) => a + b)).toBe(100);
    expect(allocate(10, [0, 0])).toEqual([0, 0]);
  });

  it("giảm giá chia theo tỉ trọng dòng; lãi = doanh thu thuần − giá vốn", () => {
    const r = summarizeProfit([
      { subtotal: 400_000, discount: 40_000, refunded: 0, lines: [line(), line({ productId: "b", name: "B", price: 150_000, quantity: 2, cost: 160_000 })] },
    ]);
    expect(r).toMatchObject({ revenue: 360_000, coveredRevenue: 360_000, cost: 380_000, profit: -20_000 });
    expect(r.products).toEqual([
      { productId: "a", name: "A", revenue: 90_000, cost: 60_000 },
      { productId: "b", name: "B", revenue: 270_000, cost: 320_000 },
    ]);
  });

  it("dòng chưa có giá vốn tách khỏi lãi, không coi vốn = 0", () => {
    const r = summarizeProfit([
      { subtotal: 200_000, discount: 0, refunded: 0, lines: [line(), line({ productId: "b", name: "B", cost: null })] },
    ]);
    expect(r).toMatchObject({ revenue: 200_000, coveredRevenue: 100_000, cost: 60_000, profit: 40_000, margin: 0.4 });
    expect(r.products[1].cost).toBeNull();
  });

  it("hàng trả lại: trừ tiền hoàn và trừ cả vốn hàng đã về kho; hàng kg tính theo gram", () => {
    const back = summarizeProfit([{ subtotal: 200_000, discount: 0, refunded: 100_000, lines: [line({ quantity: 2, returned: 1 })] }]);
    expect(back).toMatchObject({ revenue: 100_000, cost: 60_000, profit: 40_000 });
    const kg = summarizeProfit([{ subtotal: 50_000, discount: 0, refunded: 0, lines: [line({ unit: "kg", quantity: 500 })] }]);
    expect(kg).toMatchObject({ revenue: 50_000, cost: 30_000, profit: 20_000 });
  });

  it("không có đơn → biên là null, không phải NaN", () => {
    expect(summarizeProfit([]).margin).toBeNull();
  });
});
