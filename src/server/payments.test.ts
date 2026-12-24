import { afterEach, describe, expect, it } from "vitest";
import { testSite } from "@/server/test-site";
import { assertPaymentAvailable } from "./payments";

const env = { ...process.env };
const flags = structuredClone(testSite.payments);
const currency = testSite.currency.code;
afterEach(() => {
  process.env = { ...env };
  Object.assign(testSite.payments, structuredClone(flags));
  testSite.currency.code = currency;
});

describe("assertPaymentAvailable — chặn ở server, không tin client", () => {
  it("phương thức lạ / đang tắt / thiếu khóa đều bị từ chối", async () => {
    await expect(assertPaymentAvailable("bitcoin")).rejects.toThrow(/không hỗ trợ/);
    await expect(assertPaymentAvailable("zalopay")).rejects.toThrow(/không hỗ trợ/);
    testSite.payments.cod.enabled = false;
    await expect(assertPaymentAvailable("cod")).rejects.toThrow(/đang tắt/);
    testSite.payments.vnpay.enabled = true;
    delete process.env.VNPAY_TMN_CODE;
    await expect(assertPaymentAvailable("vnpay")).rejects.toThrow(/VNPay/);
    process.env.VNPAY_TMN_CODE = "T";
    process.env.VNPAY_HASH_SECRET = "S";
    await expect(assertPaymentAvailable("vnpay")).resolves.toBeUndefined();
  });

  it("shop bán bằng USD không dùng được cổng chỉ nhận VND", async () => {
    testSite.currency.code = "USD";
    await expect(assertPaymentAvailable("vietqr")).rejects.toThrow(/VND/);
    await expect(assertPaymentAvailable("cod")).resolves.toBeUndefined();
  });

  it("Stripe thu khác loại tiền mà thiếu tỷ giá thì không mở", async () => {
    testSite.payments.stripe.enabled = true;
    process.env.STRIPE_SECRET_KEY = "sk_test";
    process.env.STRIPE_CURRENCY = "usd";
    await expect(assertPaymentAvailable("stripe")).rejects.toThrow(/EXCHANGE_RATE/);
    process.env.STRIPE_EXCHANGE_RATE = "25400";
    await expect(assertPaymentAvailable("stripe")).resolves.toBeUndefined();
  });
});
