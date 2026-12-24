import { describe, expect, it } from "vitest";
import { discountAmount } from "@/lib/format";
import { couponAdminSchema } from "@/lib/validators";

/** Đúng những gì form /admin/ma-giam gửi khi để trống các ô tùy chọn. */
const form = { code: "TEST", minOrder: 0, maxUses: "", maxUsesPerUser: "", endsAt: null };

describe("couponAdminSchema khớp form admin và cách tính giảm giá", () => {
  it.each([
    ["percent", 10, 50_000],
    ["fixed", 30_000, 30_000],
    ["shipping", 0, 0],
  ])("nhận mã %s, giảm đúng số tiền", (type, value, expected) => {
    const d = couponAdminSchema.parse({ ...form, type, value });
    expect(discountAmount(500_000, { type: d.type, value: d.value, minOrder: d.minOrder })).toBe(expected);
  });

  it("chặn kiểu lạ, giá trị 0 và phần trăm > 100", () => {
    for (const bad of [{ type: "amount", value: 1 }, { type: "fixed", value: 0 }, { type: "percent", value: 101 }]) {
      expect(couponAdminSchema.safeParse({ ...form, ...bad }).success).toBe(false);
    }
  });
});
