import { beforeEach, describe, expect, it, vi } from "vitest";
import { orderCodeFromRef } from "@/lib/payment-ref";
import {
  buildVnpayUrl,
  handleVnpayIpn,
  signVnpayParams,
  verifyVnpay,
  type VnpOrderRecord,
  type VnpOrderStore,
} from "./vnpay";

function signedQuery(overrides: Record<string, string> = {}) {
  const url = new URL(buildVnpayUrl({ code: "ATL-00001", total: 150_000 }, "1.2.3.4"));
  const q: Record<string, string> = {};
  url.searchParams.forEach((v, k) => {
    q[k] = v;
  });
  // Cổng thật thêm field response rồi ký lại — mô phỏng đúng như vậy.
  delete q.vnp_SecureHash;
  const merged = { ...q, ...overrides };
  merged.vnp_SecureHash = signVnpayParams(merged, process.env.VNPAY_HASH_SECRET!);
  return merged;
}

function storeOf(order: VnpOrderRecord | null, spy: { paid: string[]; failed: string[] }): VnpOrderStore {
  return {
    findOrder: async (code) => (order && order.code === code ? order : null),
    markPaid: async (code) => {
      spy.paid.push(code);
      return true;
    },
    markFailed: async (code) => {
      spy.failed.push(code);
    },
  };
}

describe("vnpay ký/verify", () => {
  beforeEach(() => {
    process.env.VNPAY_TMN_CODE = "TESTTMN";
    process.env.VNPAY_HASH_SECRET = "TESTSECRET";
    process.env.APP_URL = "http://localhost:3000";
  });

  it("build rồi verify qua", () => {
    expect(verifyVnpay(signedQuery())).toBe(true);
  });

  it("giờ gửi cổng luôn là giờ VN dù server UTC, có hạn, mỗi lần trả 1 mã", () => {
    vi.useFakeTimers({ now: new Date("2026-12-24T20:30:05Z") });
    try {
      const first = new URL(buildVnpayUrl({ code: "EK-1", total: 1000 })).searchParams;
      expect(first.get("vnp_CreateDate")).toBe("20261225033005");
      expect(first.get("vnp_ExpireDate")).toBe("20261225040005");
      vi.advanceTimersByTime(60_000);
      const retry = new URL(buildVnpayUrl({ code: "EK-1", total: 1000 })).searchParams;
      expect(retry.get("vnp_TxnRef")).not.toBe(first.get("vnp_TxnRef"));
      expect([first, retry].map((p) => orderCodeFromRef(p.get("vnp_TxnRef")!))).toEqual(["EK-1", "EK-1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sửa 1 đồng cũng trượt checksum", () => {
    const q = signedQuery();
    q.vnp_Amount = String(150_000 * 100 + 100); // can thiệp sau khi ký, không ký lại
    expect(verifyVnpay(q)).toBe(false);
  });

  it("thiếu secret thì verify false, không throw", () => {
    const q = signedQuery();
    delete process.env.VNPAY_HASH_SECRET;
    expect(verifyVnpay(q)).toBe(false);
  });
});

describe("handleVnpayIpn", () => {
  beforeEach(() => {
    process.env.VNPAY_TMN_CODE = "TESTTMN";
    process.env.VNPAY_HASH_SECRET = "TESTSECRET";
  });

  it("97 khi checksum sai", async () => {
    const spy = { paid: [] as string[], failed: [] as string[] };
    const r = await handleVnpayIpn({ vnp_TxnRef: "ATL-00001" }, storeOf(null, spy));
    expect(r.RspCode).toBe("97");
  });

  it("01 khi không thấy đơn", async () => {
    const spy = { paid: [] as string[], failed: [] as string[] };
    const r = await handleVnpayIpn(signedQuery(), storeOf(null, spy));
    expect(r.RspCode).toBe("01");
    expect(spy.paid).toEqual([]);
  });

  it("04 khi số tiền lệch", async () => {
    const spy = { paid: [] as string[], failed: [] as string[] };
    const order = { code: "ATL-00001", total: 150_000, paymentStatus: "pending" };
    const r = await handleVnpayIpn(signedQuery(), storeOf({ ...order, total: 999_000 }, spy));
    expect(r.RspCode).toBe("04");
    expect(spy.paid).toEqual([]);
  });

  it("02 khi đơn đã paid (idempotent, không ghi lại)", async () => {
    const spy = { paid: [] as string[], failed: [] as string[] };
    const order = { code: "ATL-00001", total: 150_000, paymentStatus: "paid" };
    const r = await handleVnpayIpn(signedQuery({ vnp_ResponseCode: "00" }), storeOf(order, spy));
    expect(r.RspCode).toBe("02");
    expect(spy.paid).toEqual([]);
  });

  it("00 + markPaid khi thanh toán thành công", async () => {
    const spy = { paid: [] as string[], failed: [] as string[] };
    const order = { code: "ATL-00001", total: 150_000, paymentStatus: "pending" };
    const r = await handleVnpayIpn(signedQuery({ vnp_ResponseCode: "00" }), storeOf(order, spy));
    expect(r.RspCode).toBe("00");
    expect(spy.paid).toEqual(["ATL-00001"]);
  });

  it("00 + markFailed khi cổng báo thất bại", async () => {
    const spy = { paid: [] as string[], failed: [] as string[] };
    const order = { code: "ATL-00001", total: 150_000, paymentStatus: "pending" };
    const r = await handleVnpayIpn(signedQuery({ vnp_ResponseCode: "24" }), storeOf(order, spy));
    expect(r.RspCode).toBe("00");
    expect(spy.failed).toEqual(["ATL-00001"]);
  });

  it("02 khi markPaid báo đã có luồng khác chốt paid trước (race IPN/return)", async () => {
    const spy = { paid: [] as string[], failed: [] as string[] };
    const order = { code: "ATL-00001", total: 150_000, paymentStatus: "pending" };
    const store = storeOf(order, spy);
    store.markPaid = async (code) => {
      spy.paid.push(code);
      return false; // updateMany count === 0 — guard `not: "paid"` chặn ghi đè
    };
    const r = await handleVnpayIpn(signedQuery({ vnp_ResponseCode: "00" }), store);
    expect(r.RspCode).toBe("02");
    expect(spy.paid).toEqual(["ATL-00001"]);
  });
});
