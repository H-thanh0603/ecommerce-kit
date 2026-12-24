import { describe, expect, it } from "vitest";
import { isoToVnInput, vnInputToIso } from "@/lib/format";
import { cartesianLabels, defaultPicked, priceRange, resolveSelection, skuPrice } from "@/lib/variants";

const variants = [
  { id: "c", name: "Màu", options: ["Đen", "Trắng"] },
  { id: "s", name: "Size", options: ["S", "M"] },
];
const skus = [
  { id: "1", label: "Đen / S", stock: 0, price: null },
  { id: "2", label: "Đen / M", stock: 0, price: 90 },
  { id: "3", label: "Trắng / S", stock: 2, price: 150 },
];

describe("variants", () => {
  it("nhãn, giá riêng, khoảng giá", () => {
    expect(cartesianLabels(variants)).toEqual(["Đen / S", "Đen / M", "Trắng / S", "Trắng / M"]);
    expect(cartesianLabels([])).toEqual([]);
    expect([skuPrice({ price: 100 }, skus[0]), skuPrice({ price: 100 }, skus[1]), skuPrice({ price: 100 }, { price: 0 })]).toEqual([100, 90, 0]);
    expect(priceRange({ price: 100, skus })).toEqual({ min: 90, max: 150 });
    expect(priceRange({ price: 100, skus: [] })).toEqual({ min: 100, max: 100 });
  });

  it("mặc định chọn biến thể đầu tiên còn hàng", () => {
    const picked = defaultPicked({ variants, skus });
    expect(resolveSelection({ variants, skus }, picked).sku?.id).toBe("3");
    expect(resolveSelection({ variants, skus }, { ...picked, s: "M" }).sku).toBeUndefined();
  });

  it("ô ngày giờ theo giờ VN đi một vòng không lệch", () => {
    expect(isoToVnInput("2026-12-24T18:30:00.000Z")).toBe("2026-12-25T01:30");
    expect(vnInputToIso("2026-12-25T01:30")).toBe("2026-12-24T18:30:00.000Z");
    expect(vnInputToIso("")).toBeNull();
  });
});
