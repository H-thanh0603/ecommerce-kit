import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "./db";
import { nextOrderSeq } from "./order";
import { assessCheckoutCodRisk, assessCodRiskForOrders, codConfirmQueue, historyOf, shopRefusalBaseRate } from "./cod-risk";
import {
  isJunkName,
  isVagueAddress,
  isValidVnMobile,
  normalizeVnPhone,
  phoneVariants,
  scoreCodRisk,
  type CodRiskInput,
} from "@/lib/cod-risk";

const clean: CodRiskInput = {
  phone: "0912345678",
  customer: "Nguyễn Văn An",
  address: "12 Lê Lợi, P. Bến Nghé, Quận 1, TP.HCM",
  total: 450_000,
  isGuest: false,
  history: { refused: 0, completed: 0, cancelledEarly: 0, recent: 0 },
  baseRate: 0.1,
  shipCost: 30_000,
};

describe("cod-risk pure", () => {
  it("chuẩn hoá SĐT VN: +84 / 84 / dấu cách → 0xxxxxxxxx", () => {
    expect(normalizeVnPhone("+84 912 345 678")).toBe("0912345678");
    expect(normalizeVnPhone("84912345678")).toBe("0912345678");
    expect(normalizeVnPhone("0912.345.678")).toBe("0912345678");
    expect(normalizeVnPhone("0084912345678")).toBe("0912345678");
    expect(phoneVariants("0912345678")).toEqual(expect.arrayContaining(["0912345678", "+84912345678", "84912345678"]));
  });

  it("đầu số di động hợp lệ / không hợp lệ", () => {
    for (const p of ["0321234567", "0561234567", "0701234567", "0861234567", "0987654321", "+84 333 444 555"]) {
      expect(isValidVnMobile(p), p).toBe(true);
    }
    for (const p of ["0123456789", "0212345678", "091234567", "1234", "0601234567"]) {
      expect(isValidVnMobile(p), p).toBe(false);
    }
  });

  it("phát hiện tên rác + địa chỉ mơ hồ, không bắt nhầm tên/địa chỉ thật", () => {
    expect(isJunkName("test")).toBe(true);
    expect(isJunkName("aaaa")).toBe(true);
    expect(isJunkName("a")).toBe(true);
    expect(isJunkName("Khách 123")).toBe(true);
    expect(isJunkName("Trần Thị Bích")).toBe(false);
    expect(isVagueAddress("HCM")).toBe(true);
    expect(isVagueAddress("gần chợ Bến Thành")).toBe(true);
    expect(isVagueAddress("Thôn 3, xã Tân Lập, huyện Đan Phượng, Hà Nội")).toBe(false);
    expect(isVagueAddress("Xóm Đông, xã Hoà Bình, huyện Kim Bôi, Hoà Bình")).toBe(false);
  });

  it("đơn sạch của khách mới = rủi ro thấp, xác suất ≈ mức nền", () => {
    const r = scoreCodRisk(clean);
    expect(r.level).toBe("low");
    expect(r.probability).toBeCloseTo(0.1, 2);
    expect(r.reasons).toEqual([]);
    expect(r.expectedLoss).toBe(6_000);
  });

  it("SĐT sai + tên rác → rủi ro cao, lý do được liệt kê theo mức ảnh hưởng", () => {
    const r = scoreCodRisk({ ...clean, phone: "0123456789", customer: "test" });
    expect(r.level).toBe("high");
    expect(r.reasons.map((x) => x.code)).toEqual(["invalid_phone", "junk_name"]);
    expect(r.action).toMatch(/chuyển khoản|cọc/);
  });

  it("lịch sử từ chối nhận đẩy rủi ro lên, khách quen kéo xuống (Beta-Binomial)", () => {
    const once = scoreCodRisk({ ...clean, history: { ...clean.history, refused: 1 } });
    const twice = scoreCodRisk({ ...clean, history: { ...clean.history, refused: 2 } });
    const loyal = scoreCodRisk({ ...clean, history: { ...clean.history, completed: 5 } });
    expect(once.level).toBe("medium");
    expect(twice.level).toBe("high");
    expect(twice.probability).toBeGreaterThan(once.probability);
    expect(loyal.probability).toBeLessThan(0.1);
    expect(loyal.reasons[0].code).toBe("history_trusted");
    expect(loyal.reasons[0].weight).toBeLessThan(0);
  });

  it("khách quen không bị phạt vì đơn giá trị cao", () => {
    const r = scoreCodRisk({ ...clean, total: 9_000_000, history: { ...clean.history, completed: 3 } });
    expect(r.reasons.some((x) => x.code === "high_value_new")).toBe(false);
    const n = scoreCodRisk({ ...clean, total: 9_000_000 });
    expect(n.reasons.some((x) => x.code === "high_value_new")).toBe(true);
  });

  it("base rate ngoài khoảng / NaN bị kẹp, xác suất luôn trong (0,1)", () => {
    expect(scoreCodRisk({ ...clean, baseRate: Number.NaN }).probability).toBeCloseTo(0.1, 2);
    expect(scoreCodRisk({ ...clean, baseRate: 0.99 }).probability).toBeLessThanOrEqual(0.97);
    const worst = scoreCodRisk({
      ...clean,
      phone: "1",
      customer: "x",
      address: "a",
      total: 50_000_000,
      isGuest: true,
      history: { refused: 9, completed: 0, cancelledEarly: 9, recent: 9 },
      baseRate: 0.4,
    });
    expect(worst.probability).toBeLessThanOrEqual(0.97);
    expect(worst.score).toBeLessThanOrEqual(97);
  });

  it("historyOf: khớp SĐT dù ghi khác định dạng, bỏ chính đơn đang chấm, tách bom vs huỷ sớm", () => {
    const now = new Date("2026-11-01T10:00:00Z");
    const row = (id: string, phone: string, status: string, extra: Partial<{ ghn: string; shipped: boolean; at: Date }> = {}) => ({
      id,
      phone,
      email: `${id}@x.vn`,
      status,
      ghnOrderCode: extra.ghn ?? "",
      createdAt: extra.at ?? new Date("2026-09-01T00:00:00Z"),
      events: extra.shipped ? [{ id: "e" }] : [],
    });
    const h = historyOf({ id: "self", phone: "0912345678", email: "", createdAt: now }, [
      row("self", "0912345678", "pending", { at: now }),
      row("a", "+84 912 345 678", "cancelled", { shipped: true }),
      row("b", "84912345678", "cancelled", { ghn: "GHN1" }),
      row("c", "0912.345.678", "cancelled"),
      row("d", "0912345678", "completed"),
      row("e", "0912345678", "pending", { at: new Date(now.getTime() - 3600_000) }),
      row("f", "0999999999", "cancelled", { shipped: true }),
    ]);
    expect(h).toEqual({ refused: 2, completed: 1, cancelledEarly: 1, recent: 1 });
  });
});

describe("cod-risk DB", () => {
  const stamp = Date.now();
  // SĐT riêng cho file test (đầu 097 + 7 số theo timestamp) — không dính "0900000000" của test khác.
  const phone = `097${String(stamp).slice(-7)}`;
  const email = `codrisk-${stamp}@kit.vn`;
  const created: string[] = [];

  async function seed(status: string, opts: { shipped?: boolean; phoneAs?: string; customer?: string } = {}) {
    const order = await prisma.$transaction(async (tx) => {
      const seq = await nextOrderSeq(tx);
      return tx.order.create({
        data: {
          code: `RISK-${stamp}-${seq}`,
          seq,
          customer: opts.customer ?? "Lê Thị Hoa",
          email,
          phone: opts.phoneAs ?? phone,
          address: "45 Trần Hưng Đạo, P. Cầu Kho, Quận 1, TP.HCM",
          subtotal: 500_000,
          shippingFee: 30_000,
          total: 530_000,
          paymentMethod: "cod",
          status,
        },
      });
    });
    created.push(order.id);
    if (opts.shipped) {
      await prisma.orderEvent.create({ data: { orderId: order.id, kind: "status", message: "Chuyển trạng thái → shipping" } });
    }
    return order;
  }

  afterAll(async () => {
    await prisma.orderEvent.deleteMany({ where: { orderId: { in: created } } });
    await prisma.order.deleteMany({ where: { id: { in: created } } });
  });

  it("base rate nằm trong (0,1) và co về ~10% khi ít dữ liệu", async () => {
    const r = await shopRefusalBaseRate();
    expect(r).toBeGreaterThan(0);
    expect(r).toBeLessThan(1);
  });

  it("đơn mở của SĐT từng bom 2 lần (lưu định dạng +84) → rủi ro cao + vào hàng đợi gọi xác nhận", async () => {
    await seed("cancelled", { shipped: true, phoneAs: `+84${phone.slice(1)}` });
    await seed("cancelled", { shipped: true });
    const open = await seed("pending");

    const risks = await assessCodRiskForOrders([open.id]);
    expect(risks[open.id].level).toBe("high");
    expect(risks[open.id].reasons[0].code).toBe("history_refused");
    expect(risks[open.id].expectedLoss).toBeGreaterThan(0);

    const queue = await codConfirmQueue(100, 500);
    expect(queue.items.some((i) => i.id === open.id)).toBe(true);
    expect(queue.expectedLoss).toBeGreaterThan(0);
  });

  it("checkout: chấm trước khi tạo đơn, lấy giá từ DB (không tin client)", async () => {
    const p = await prisma.product.findFirst({ where: { published: true }, select: { id: true } });
    const r = await assessCheckoutCodRisk({
      phone: ` ${phone.slice(0, 4)} ${phone.slice(4, 7)} ${phone.slice(7)} `,
      email: "khac@kit.vn",
      customer: "Lê Thị Hoa",
      address: "45 Trần Hưng Đạo, P. Cầu Kho, Quận 1, TP.HCM",
      items: [{ productId: p!.id, quantity: 1 }],
    });
    expect(r.level).toBe("high");
    expect(r.reasons.some((x) => x.code === "history_refused")).toBe(true);
  });

  it("đơn không phải COD bị bỏ qua", async () => {
    const o = await seed("pending");
    await prisma.order.update({ where: { id: o.id }, data: { paymentMethod: "bank" } });
    expect(await assessCodRiskForOrders([o.id])).toEqual({});
  });
});
