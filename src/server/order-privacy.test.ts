import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers(),
}));

import { GET as ordersGET } from "@/app/api/orders/route";
import { prisma } from "./db";
import { getSession, registerUser, requestPasswordReset, resetPassword } from "./auth";
import { confirmEmail, signEmailToken } from "./email-verification";

const uid = Date.now();
const email = `privacy${uid}@kit.vn`;
const other = `privacy-other${uid}@kit.vn`;

const listMine = async () => {
  const res = await ordersGET(new Request("http://localhost/api/orders", { headers: { host: "localhost" } }));
  return ((await res.json()) as { orders: { code: string }[] }).orders.map((o) => o.code);
};

async function order(code: string, owner: { email: string; userId?: string }) {
  await prisma.order.create({
    data: {
      code, seq: -Math.floor(Math.random() * 2_000_000_000), customer: "Nạn nhân", phone: "0912345678", address: "99 Bí mật",
      subtotal: 1, shippingFee: 0, total: 1, paymentMethod: "cod", ...owner,
    },
  });
}

beforeEach(() => jar.clear());
afterAll(async () => {
  const where = { email: { in: [email, other] } };
  await prisma.order.deleteMany({ where });
  await prisma.passwordReset.deleteMany({ where: { user: where } });
  await prisma.mailLog.deleteMany({ where: { to: { in: [email, other] } } });
  await prisma.user.deleteMany({ where });
});

describe("đơn vãng lai chỉ lộ cho chủ email đã xác minh", () => {
  it("đăng ký bằng email người khác không thấy đơn; reset mật khẩu qua hộp thư thì thấy", async () => {
    const guest = `PV-G${uid}`;
    await order(guest, { email });
    expect((await registerUser("Kẻ lạ", email, "matkhau1")).ok).toBe(true);
    expect(await listMine()).toEqual([]);

    const me = (await getSession())!;
    expect(me.emailVerified).toBe(false);
    // Đơn gắn userId của chính mình luôn thấy; đơn cùng email nhưng thuộc tài khoản khác thì không.
    const mine = `PV-M${uid}`;
    await order(mine, { email: other, userId: me.id });
    expect(await listMine()).toEqual([mine]);

    // Link xác minh chỉ có tác dụng khi đang đăng nhập đúng tài khoản nhận link.
    const token = await signEmailToken({ id: me.id, email });
    expect((await confirmEmail(token, null)).ok).toBe(false);
    expect((await confirmEmail(token, { id: "nguoi-khac" })).ok).toBe(false);
    expect((await confirmEmail(jar.get("ek_session")!, me)).ok).toBe(false); // JWT phiên không dùng thay được
    expect((await listMine())).toEqual([mine]);
    expect((await confirmEmail(token, me)).ok).toBe(true);
    expect((await listMine()).sort()).toEqual([guest, mine].sort());
  });

  it("đặt lại mật khẩu qua mail đánh dấu email đã xác minh", async () => {
    await registerUser("Khách", other, "matkhau1");
    await requestPasswordReset(other);
    const log = await prisma.mailLog.findFirstOrThrow({ where: { to: other, subject: { contains: "Đặt lại" } } });
    expect((await resetPassword(other, log.body.match(/token=([a-f0-9]+)/)![1], "matkhau2")).ok).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { email: other } })).emailVerifiedAt).not.toBeNull();
  });
});
