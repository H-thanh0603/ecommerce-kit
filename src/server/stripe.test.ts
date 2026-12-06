import { createHmac } from "crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildStripeSessionParams,
  handleStripeWebhook,
  toStripeUnitAmount,
  verifyStripeSignature,
  type StripeOrderStore,
} from "@/server/stripe";

const WH_SECRET = "whsec_test_stripe_secret_987654";

function signStripe(rawBody: string, timestamp: number, secret = WH_SECRET) {
  const sig = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  return `t=${timestamp},v1=${sig}`;
}

describe("Stripe payment adapter", () => {
  it("computes unit_amount accurately for zero-decimal (VND) and 2-decimal (USD) currencies", () => {
    expect(toStripeUnitAmount(490000, "vnd")).toBe(490000);
    expect(toStripeUnitAmount(49.99, "usd")).toBe(4999);
    expect(toStripeUnitAmount(120, "eur")).toBe(12000);

    const params = buildStripeSessionParams({
      code: "EK-00099",
      total: 49.5,
      currency: "USD",
      appUrl: "https://store.example.com",
    });
    expect(params.get("client_reference_id")).toBe("EK-00099");
    expect(params.get("line_items[0][price_data][currency]")).toBe("usd");
    expect(params.get("line_items[0][price_data][unit_amount]")).toBe("4950");
  });

  it("verifies stripe-signature and blocks expired timestamps or tampered body", () => {
    const now = 1_760_000_000;
    const raw = JSON.stringify({ type: "checkout.session.completed" });
    const header = signStripe(raw, now);

    expect(verifyStripeSignature(raw, header, WH_SECRET, { nowSec: now + 30 })).toBe(true);
    expect(verifyStripeSignature(raw + " ", header, WH_SECRET, { nowSec: now })).toBe(false);
    // Replay older than 300s rejected
    expect(verifyStripeSignature(raw, header, WH_SECRET, { nowSec: now + 600 })).toBe(false);
  });

  it("marks order paid on checkout.session.completed and stays idempotent on retry", async () => {
    const now = 1_760_000_000;
    let status = "pending";
    const markPaid = vi.fn(async () => {
      status = "paid";
    });
    const markFailed = vi.fn();
    const store: StripeOrderStore = {
      findOrder: async (code) => (code === "EK-00042" ? { code, total: 490000, paymentStatus: status } : null),
      markPaid,
      markFailed,
    };

    const raw = JSON.stringify({
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_test_1",
          client_reference_id: "EK-00042",
          metadata: { orderCode: "EK-00042" },
          payment_status: "paid",
          payment_intent: "pi_test_999",
          amount_total: 490000,
          currency: "vnd",
        },
      },
    });
    const sig = signStripe(raw, now);

    const r1 = await handleStripeWebhook(raw, sig, store, { secret: WH_SECRET, nowSec: now });
    expect(r1).toMatchObject({ ok: true, paid: true, orderCode: "EK-00042" });
    expect(markPaid).toHaveBeenCalledTimes(1);
    expect(markPaid).toHaveBeenCalledWith("EK-00042", "pi_test_999");

    const r2 = await handleStripeWebhook(raw, sig, store, { secret: WH_SECRET, nowSec: now });
    expect(r2).toMatchObject({ ok: true, alreadyPaid: true, orderCode: "EK-00042" });
    expect(markPaid).toHaveBeenCalledTimes(1);
  });

  it("rejects underpaid USD session and records failed on expired session", async () => {
    const now = 1_760_000_000;
    const markPaid = vi.fn();
    const markFailed = vi.fn();
    const store: StripeOrderStore = {
      findOrder: async (code) => (code === "EK-USD1" ? { code, total: 50, paymentStatus: "pending" } : null),
      markPaid,
      markFailed,
    };

    const underpaid = JSON.stringify({
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_under",
          metadata: { orderCode: "EK-USD1" },
          payment_status: "paid",
          amount_total: 4900, // $49.00 < $50.00
          currency: "usd",
        },
      },
    });
    const r1 = await handleStripeWebhook(underpaid, signStripe(underpaid, now), store, {
      secret: WH_SECRET,
      nowSec: now,
    });
    expect(r1.ok).toBe(false);
    expect(markPaid).not.toHaveBeenCalled();

    const expired = JSON.stringify({
      type: "checkout.session.expired",
      data: { object: { id: "cs_exp", client_reference_id: "EK-USD1" } },
    });
    const r2 = await handleStripeWebhook(expired, signStripe(expired, now), store, {
      secret: WH_SECRET,
      nowSec: now,
    });
    expect(r2.ok).toBe(true);
    expect(markFailed).toHaveBeenCalledWith("EK-USD1");
  });
});
