import { tenantAppUrl, tenantEnv } from "@/server/tenant-env";
import { createHmac } from "crypto";
import { safeEqual } from "@/server/crypto-util";
import { extractOrderCode } from "@/server/sepay";

/**
 * PayOS adapter (API v2 — https://payos.vn/docs/api/).
 * Thanh toán VietQR động + tự động đối soát qua webhook HMAC-SHA256.
 * Không cần kết nối tài khoản ngân hàng thủ công như SePay — phù hợp giao nhanh cho khách Việt.
 */

export function payosConfigured() {
  return Boolean(
    tenantEnv("PAYOS_CLIENT_ID") &&
      tenantEnv("PAYOS_API_KEY") &&
      tenantEnv("PAYOS_CHECKSUM_KEY"),
  );
}

function hmacHex(secret: string, raw: string) {
  return createHmac("sha256", secret).update(raw).digest("hex");
}

function payosApiUrl() {
  return process.env.PAYOS_API_URL || "https://api-merchant.payos.vn/v2/payment-requests";
}

function sortObjectDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortObjectDeep);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      out[k] = sortObjectDeep((value as Record<string, unknown>)[k]);
    }
    return out;
  }
  return value;
}

/** Chuẩn hóa data object theo spec PayOS: key sort A→Z, nối bằng `key=value&...`. */
export function buildPayosDataString(data: Record<string, unknown>): string {
  return Object.keys(data)
    .sort()
    .map((key) => {
      const raw = data[key];
      let val: string;
      if (raw === null || raw === undefined || raw === "null" || raw === "undefined") {
        val = "";
      } else if (typeof raw === "object") {
        val = JSON.stringify(sortObjectDeep(raw));
      } else {
        val = String(raw);
      }
      return `${key}=${val}`;
    })
    .join("&");
}

/** Ký tạo link thanh toán PayOS (5 trường bắt buộc theo thứ tự alphabet). */
export function signPayosCreate(input: {
  amount: number;
  cancelUrl: string;
  description: string;
  orderCode: number;
  returnUrl: string;
  checksumKey: string;
}) {
  const raw =
    `amount=${input.amount}&cancelUrl=${input.cancelUrl}` +
    `&description=${input.description}&orderCode=${input.orderCode}&returnUrl=${input.returnUrl}`;
  return hmacHex(input.checksumKey, raw);
}

/** Xác thực chữ ký webhook PayOS bằng constant-time compare (BE-006). */
export function verifyPayosWebhook(
  payload: { data?: Record<string, unknown>; signature?: string },
  checksumKey = tenantEnv("PAYOS_CHECKSUM_KEY"),
): boolean {
  if (!checksumKey || !payload?.data || !payload?.signature) return false;
  const raw = buildPayosDataString(payload.data);
  const expected = hmacHex(checksumKey, raw);
  return safeEqual(expected, String(payload.signature));
}

/** Tạo mã số nguyên dương duy nhất (<= 9007199254740991) cho PayOS orderCode. */
export function generatePayosOrderCode(nowMs = Date.now(), rand = Math.floor(Math.random() * 1000)): number {
  return Number(`${nowMs}${String(rand % 1000).padStart(3, "0")}`.slice(0, 15));
}

export async function buildPayosPayUrl(order: {
  code: string;
  total: number;
}): Promise<{ ok: boolean; payUrl?: string; message: string }> {
  if (!payosConfigured()) {
    return {
      ok: false,
      message: "Chưa cấu hình PAYOS_CLIENT_ID / PAYOS_API_KEY / PAYOS_CHECKSUM_KEY",
    };
  }
  const app = await tenantAppUrl();
  const amount = Math.round(order.total);
  const orderCode = generatePayosOrderCode();
  // Nội dung CK PayOS tối đa 25 ký tự — chứa đúng mã đơn để webhook map 1-1.
  const description = order.code.slice(0, 25);
  const cancelUrl = `${app}/thanh-toan?err=payos_cancel&code=${encodeURIComponent(order.code)}`;
  const returnUrl = `${app}/api/payments/payos/return?code=${encodeURIComponent(order.code)}`;
  const signature = signPayosCreate({
    amount,
    cancelUrl,
    description,
    orderCode,
    returnUrl,
    checksumKey: tenantEnv("PAYOS_CHECKSUM_KEY"),
  });

  try {
    const res = await fetch(payosApiUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-client-id": tenantEnv("PAYOS_CLIENT_ID"),
        "x-api-key": tenantEnv("PAYOS_API_KEY"),
      },
      body: JSON.stringify({
        orderCode,
        amount,
        description,
        cancelUrl,
        returnUrl,
        signature,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const json = await res.json().catch(() => null);
    if (json?.code === "00" && json?.data?.checkoutUrl) {
      return { ok: true, payUrl: String(json.data.checkoutUrl), message: "Chuyển cổng PayOS" };
    }
    return {
      ok: false,
      message: `PayOS từ chối: ${json?.desc || json?.code || res.status}`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Lỗi gọi PayOS" };
  }
}

export type PayosOrderStore = {
  findOrder: (code: string) => Promise<{ code: string; total: number; paymentStatus: string } | null>;
  markPaid: (code: string, ref: string) => Promise<void>;
};

export type PayosWebhookResult = {
  ok: boolean;
  message: string;
  orderCode?: string;
  alreadyPaid?: boolean;
  paid?: boolean;
  /** Mã giao dịch phía cổng. */
  ref?: string;
};

/** Xử lý webhook PayOS — pure + store giả để test độc lập DB. */
export async function handlePayosWebhook(
  payload: {
    code?: string;
    desc?: string;
    success?: boolean;
    data?: Record<string, unknown>;
    signature?: string;
  },
  store: PayosOrderStore,
  checksumKey = tenantEnv("PAYOS_CHECKSUM_KEY"),
): Promise<PayosWebhookResult> {
  if (!checksumKey) return { ok: false, message: "Chưa cấu hình PAYOS_CHECKSUM_KEY" };
  if (!verifyPayosWebhook(payload, checksumKey)) {
    return { ok: false, message: "Sai chữ ký PayOS" };
  }
  const data = payload.data || {};
  const isSuccess = payload.code === "00" && (payload.success === undefined || payload.success === true);
  if (!isSuccess) {
    return { ok: true, message: "Bỏ qua: giao dịch không thành công" };
  }
  const description = String(data.description || "");
  const code = extractOrderCode(description);
  if (!code) {
    // PayOS gửi webhook thử nghiệm khi thiết lập URL — trả 200 để xác nhận endpoint.
    return { ok: true, message: "Bỏ qua: không thấy mã đơn (có thể là test ping)" };
  }
  const order = await store.findOrder(code).catch(() => null);
  if (!order) {
    return { ok: true, message: "Bỏ qua: không thấy đơn", orderCode: code };
  }
  const amount = Number(data.amount || 0);
  if (amount < order.total) {
    return { ok: false, message: `Số tiền không khớp (${amount} < ${order.total})`, orderCode: code };
  }
  const ref = String(data.reference || data.paymentLinkId || data.orderCode || "");
  if (order.paymentStatus === "paid") {
    return { ok: true, message: "Đơn đã thanh toán trước đó", orderCode: code, alreadyPaid: true, ref };
  }
  await store.markPaid(code, ref);
  return { ok: true, message: `Đã gạch đơn ${code} qua PayOS`, orderCode: code, paid: true };
}
