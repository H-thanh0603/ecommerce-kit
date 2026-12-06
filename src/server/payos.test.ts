import { createHmac } from "crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildPayosDataString,
  generatePayosOrderCode,
  handlePayosWebhook,
  signPayosCreate,
  verifyPayosWebhook,
  type PayosOrderStore,
} from "@/server/payos";

const SECRET = "test-payos-checksum-key-123456";

function signPayload(data: Record<string, unknown>, secret = SECRET) {
  return createHmac("sha256", secret).update(buildPayosDataString(data)).digest("hex");
}

describe("PayOS payment adapter", () => {
  it("signs create-link payload deterministically in alphabetical key order", () => {
    const sig1 = signPayosCreate({
      amount: 490000,
      cancelUrl: "https://shop.vn/cancel",
      description: "EK-00012",
      orderCode: 1700000000001,
      returnUrl: "https://shop.vn/return",
      checksumKey: SECRET,
    });
    const sig2 = createHmac("sha256", SECRET)
      .update(
        "amount=490000&cancelUrl=https://shop.vn/cancel&description=EK-00012&orderCode=1700000000001&returnUrl=https://shop.vn/return",
      )
      .digest("hex");
    expect(sig1).toBe(sig2);
    expect(generatePayosOrderCode(1700000000000, 42)).toBe(170000000000004);
  });

  it("verifies valid webhook signature and rejects tampered payload", () => {
    const data = {
      orderCode: 1700000000001,
      amount: 490000,
      description: "EK-00012",
      reference: "FT26123456",
      accountNumber: "0123456789",
    };
    const signature = signPayload(data);
    expect(verifyPayosWebhook({ data, signature }, SECRET)).toBe(true);
    expect(verifyPayosWebhook({ data: { ...data, amount: 1000 }, signature }, SECRET)).toBe(false);
    expect(verifyPayosWebhook({ data, signature: "0".repeat(64) }, SECRET)).toBe(false);
  });

  it("marks order paid on valid webhook and stays idempotent on duplicate delivery", async () => {
    let status = "pending";
    const markPaid = vi.fn(async () => {
      status = "paid";
    });
    const store: PayosOrderStore = {
      findOrder: async (code) => (code === "EK-00012" ? { code, total: 490000, paymentStatus: status } : null),
      markPaid,
    };

    const data = {
      orderCode: 1700000000001,
      amount: 490000,
      description: "TT EK-00012",
      reference: "FT26999",
    };
    const payload = { code: "00", desc: "success", success: true, data, signature: signPayload(data) };

    const first = await handlePayosWebhook(payload, store, SECRET);
    expect(first).toMatchObject({ ok: true, paid: true, orderCode: "EK-00012" });
    expect(markPaid).toHaveBeenCalledTimes(1);
    expect(markPaid).toHaveBeenCalledWith("EK-00012", "FT26999");

    const second = await handlePayosWebhook(payload, store, SECRET);
    expect(second).toMatchObject({ ok: true, alreadyPaid: true, orderCode: "EK-00012" });
    expect(markPaid).toHaveBeenCalledTimes(1);
  });

  it("rejects underpaid webhook and ignores signed PayOS setup test ping", async () => {
    const markPaid = vi.fn();
    const store: PayosOrderStore = {
      findOrder: async (code) => (code === "EK-00012" ? { code, total: 490000, paymentStatus: "pending" } : null),
      markPaid,
    };

    const underpaid = { orderCode: 1, amount: 100000, description: "EK-00012", reference: "R1" };
    const r1 = await handlePayosWebhook(
      { code: "00", success: true, data: underpaid, signature: signPayload(underpaid) },
      store,
      SECRET,
    );
    expect(r1.ok).toBe(false);
    expect(markPaid).not.toHaveBeenCalled();

    const ping = { orderCode: 123, amount: 3000, description: "Ma giao dich thu nghiem", reference: "TF123" };
    const r2 = await handlePayosWebhook(
      { code: "00", success: true, data: ping, signature: signPayload(ping) },
      store,
      SECRET,
    );
    expect(r2.ok).toBe(true);
    expect(r2.paid).toBeUndefined();
    expect(markPaid).not.toHaveBeenCalled();
  });
});
