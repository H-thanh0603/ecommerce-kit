import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "./db";
import { defaultWarehouse, setWarehouseStock } from "./warehouse";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));

// Bật guard chỉ trong file này — không ghi SiteSetting dùng chung (test khác chạy song song).
const flags = vi.hoisted(() => ({ guard: true, prepaid: true }));
vi.mock("@/server/settings", async (orig) => {
  const real = await orig<typeof import("./settings")>();
  return {
    ...real,
    isFeatureOn: async (k: string) => (k === "codRiskGuard" ? flags.guard : real.isFeatureOn(k as never)),
    getEffectiveSiteConfig: async () => {
      const eff = await real.getEffectiveSiteConfig();
      if (flags.prepaid) return eff;
      const payments = Object.fromEntries(
        Object.entries(eff.payments).map(([k, v]) => [k, { ...v, enabled: k === "cod" }]),
      ) as typeof eff.payments;
      return { ...eff, payments };
    },
  };
});

import { POST } from "@/app/api/orders/route";

// p10 — riêng cho file này (quy ước 1 SP / file test checkout).
const PID = "p10";
const stamp = Date.now();
const emails: string[] = [];

async function restock(stock = 20) {
  const wh = await defaultWarehouse();
  if (wh) await setWarehouseStock(wh.id, PID, "", stock);
  await prisma.product.update({ where: { id: PID }, data: { stock } });
}

function req(body: Record<string, unknown>, n: number) {
  return new Request("http://localhost/api/orders", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": `codguard-${stamp}-${n}`, "x-forwarded-for": `codguard-${stamp}-${n}` },
    body: JSON.stringify(body),
  });
}

async function checkout(n: number, over: Record<string, unknown>) {
  const p = await prisma.product.findUnique({ where: { id: PID } });
  const email = `codguard-${stamp}-${n}@kit.vn`;
  emails.push(email);
  const res = await POST(
    req(
      {
        customer: "Phạm Minh Tuấn",
        email,
        phone: "0912345678",
        address: "88 Nguyễn Trãi, P. Bến Thành, Quận 1, TP.HCM",
        paymentMethod: "cod",
        clientRequestId: `codguard-${stamp}-${n}`,
        items: [{ productId: PID, slug: p!.slug, name: p!.name, image: "", price: p!.price, quantity: 1 }],
        ...over,
      },
      n,
    ),
  );
  return { res, body: await res.json(), email };
}

beforeAll(() => restock(20));

afterAll(async () => {
  const orders = await prisma.order.findMany({ where: { email: { in: emails } }, select: { id: true, code: true } });
  for (const o of orders) {
    await prisma.stockMovement.deleteMany({ where: { OR: [{ ref: o.code }, { ref: `CAN-${o.code}` }] } });
    await prisma.orderItem.deleteMany({ where: { orderId: o.id } });
    await prisma.orderEvent.deleteMany({ where: { orderId: o.id } });
    await prisma.order.deleteMany({ where: { id: o.id } });
  }
  await prisma.mailLog.deleteMany({ where: { to: { in: emails } } });
  await restock(29);
});

describe("POST /api/orders — COD Risk guard", () => {
  it("COD rủi ro cao → 409 COD_PREPAY_REQUIRED, không tạo đơn, không lộ lý do", async () => {
    const { res, body, email } = await checkout(1, { customer: "test", phone: "0123 456 789" });
    expect(res.status).toBe(409);
    expect(body.code).toBe("COD_PREPAY_REQUIRED");
    expect(JSON.stringify(body)).not.toMatch(/SĐT|Tên|lịch sử|history/i);
    expect(await prisma.order.count({ where: { email } })).toBe(0);
  });

  it("cùng khách đổi sang chuyển khoản → đặt được", async () => {
    const { res, body } = await checkout(2, { customer: "test", phone: "0123 456 789", paymentMethod: "bankTransfer" });
    expect(res.status).toBe(200);
    expect(body.order.code).toBeTruthy();
  });

  it("COD sạch → đặt được, SĐT lưu dạng chuẩn 0xxxxxxxxx", async () => {
    const { res, body } = await checkout(3, { phone: "+84 912 345 678" });
    expect(res.status).toBe(200);
    const row = await prisma.order.findUnique({ where: { code: body.order.code }, select: { phone: true } });
    expect(row?.phone).toBe("0912345678");
  });

  it("shop chỉ bật COD → không chặn (khách không còn cách trả trước)", async () => {
    flags.prepaid = false;
    try {
      const { res } = await checkout(4, { customer: "test", phone: "0123 456 789" });
      expect(res.status).toBe(200);
    } finally {
      flags.prepaid = true;
    }
  });

  it("guard tắt → COD rủi ro cao vẫn đặt được (chỉ gắn cờ cho admin)", async () => {
    flags.guard = false;
    try {
      const { res } = await checkout(5, { customer: "test", phone: "0123 456 789" });
      expect(res.status).toBe(200);
    } finally {
      flags.guard = true;
    }
  });
});
