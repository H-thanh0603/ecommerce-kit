import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let reqHost: string | null = null;
vi.mock("next/headers", () => ({
  headers: async () => {
    if (reqHost === null) throw new Error("ngoài request");
    return new Headers({ host: reqHost });
  },
}));

import { runWithTenant } from "./tenant-context";
import { setTenantLookup } from "./tenant";
import { tenantAppUrl, tenantEnv } from "./tenant-env";
import { buildVnpayUrl, vnpayConfigured } from "./vnpay";
import { getPaymentProvider } from "./payments";

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://goc.vn/");
  vi.stubEnv("VNPAY_TMN_CODE", "ROOT");
  vi.stubEnv("VNPAY_HASH_SECRET", "ROOTSECRET");
  setTenantLookup(async (h) => (h.endsWith("shopa.vn") ? { slug: "shopa", name: "A" } : h === "shopb.vn" ? { slug: "shopb", name: "B" } : null));
  reqHost = null;
});
afterEach(() => vi.unstubAllEnvs());

describe("khóa cổng và URL theo từng shop", () => {
  it("shop gốc dùng khóa gốc; shop tenant KHÔNG mượn khóa gốc", () => {
    expect(tenantEnv("VNPAY_TMN_CODE")).toBe("ROOT");
    runWithTenant("shopa", () => {
      expect(tenantEnv("VNPAY_TMN_CODE")).toBe("");
      expect(vnpayConfigured()).toBe(false);
      expect(() => buildVnpayUrl({ code: "EK-1", total: 1000 })).toThrow();
    });
  });

  it("link VNPay của shop A mang mã + returnUrl của shop A", async () => {
    vi.stubEnv("VNPAY_TMN_CODE__SHOPA", "SHOPA");
    vi.stubEnv("VNPAY_HASH_SECRET__SHOPA", "ASECRET");
    reqHost = "www.shopa.vn";
    const r = await runWithTenant("shopa", () => getPaymentProvider("vnpay").charge({ code: "EK-1", total: 1000 }));
    const q = new URL(r.payUrl!).searchParams;
    expect(q.get("vnp_TmnCode")).toBe("SHOPA");
    expect(new URL(q.get("vnp_ReturnUrl")!).hostname).toBe("www.shopa.vn");
  });

  it("URL: shop gốc theo APP_URL dù Host lạ; tenant chỉ tin Host của chính nó", async () => {
    reqHost = "evil.vn";
    expect(await tenantAppUrl()).toBe("https://goc.vn");
    reqHost = "shopa.vn";
    expect(await runWithTenant("shopa", tenantAppUrl)).toBe("http://shopa.vn");
    reqHost = "shopb.vn";
    expect(await runWithTenant("shopa", tenantAppUrl)).not.toContain("shopb.vn");
  });
});
