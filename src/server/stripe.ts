import { tenantAppUrl, tenantEnv } from "@/server/tenant-env";
import { createHmac } from "crypto";
import { siteConfig } from "@/config/site";
import { safeEqual } from "@/server/crypto-util";

/**
 * Stripe Checkout adapter (không kéo SDK nặng — gọi REST API trực tiếp + verify HMAC-SHA256).
 * Hỗ trợ cả tiền Việt (VND — zero-decimal) và khách quốc tế (USD/EUR/SGD — 2 chữ số thập phân).
 */

const ZERO_DECIMAL_CURRENCIES = new Set([
  "bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga",
  "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf",
]);

export function stripeConfigured() {
  return Boolean(tenantEnv("STRIPE_SECRET_KEY"));
}

export function stripeWebhookConfigured() {
  return Boolean(tenantEnv("STRIPE_WEBHOOK_SECRET"));
}

export function resolveStripeCurrency(override?: string): string {
  return (override || process.env.STRIPE_CURRENCY || siteConfig.currency.code || "vnd").trim().toLowerCase();
}

/**
 * Số tiền Stripe thu cho đơn ghi bằng tiền của shop.
 * Khác loại tiền → bắt buộc STRIPE_EXCHANGE_RATE (bao nhiêu tiền shop đổi 1 đơn vị tiền Stripe, VD 25400).
 * Thiếu tỷ giá thì ném lỗi: thà không thu còn hơn thu 500.000 USD cho đơn 500.000đ.
 */
export function stripeCharge(total: number, orderCurrency?: string): { currency: string; unitAmount: number } {
  const from = (orderCurrency || siteConfig.currency.code || "vnd").trim().toLowerCase();
  const currency = (process.env.STRIPE_CURRENCY || from).trim().toLowerCase();
  if (currency === from) return { currency, unitAmount: toStripeUnitAmount(total, currency) };
  const rate = Number(process.env.STRIPE_EXCHANGE_RATE || 0);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`Stripe thu ${currency.toUpperCase()} nhưng shop bán ${from.toUpperCase()} — cần đặt STRIPE_EXCHANGE_RATE`);
  }
  // Làm tròn LÊN đơn vị nhỏ nhất — shop không thu thiếu.
  const minor = ZERO_DECIMAL_CURRENCIES.has(currency) ? 1 : 100;
  return { currency, unitAmount: Math.ceil(Number(((total / rate) * minor).toFixed(6))) };
}

/** Chuyển giá đơn sang đơn vị nhỏ nhất của Stripe (VND: giữ nguyên; USD/EUR: ×100). */
export function toStripeUnitAmount(amount: number, currency: string): number {
  const code = currency.trim().toLowerCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return Math.round(amount);
  return Math.round(amount * 100);
}

function stripeApiUrl() {
  return process.env.STRIPE_API_URL || "https://api.stripe.com/v1/checkout/sessions";
}

export function buildStripeSessionParams(order: {
  code: string;
  total: number;
  currency?: string;
  appUrl?: string;
}) {
  const app = (order.appUrl || process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const { currency, unitAmount } = stripeCharge(order.total, order.currency);
  const params = new URLSearchParams();
  params.set("mode", "payment");
  params.set("client_reference_id", order.code);
  params.set("metadata[orderCode]", order.code);
  // Tổng đơn lúc tạo phiên — webhook đối chiếu theo số này, không phụ thuộc tỷ giá đổi sau đó.
  params.set("metadata[orderTotal]", String(order.total));
  params.set("line_items[0][price_data][currency]", currency);
  params.set("line_items[0][price_data][unit_amount]", String(unitAmount));
  params.set("line_items[0][price_data][product_data][name]", `Order ${order.code}`);
  params.set("line_items[0][quantity]", "1");
  params.set(
    "success_url",
    `${app}/api/payments/stripe/return?code=${encodeURIComponent(order.code)}&session_id={CHECKOUT_SESSION_ID}`,
  );
  params.set(
    "cancel_url",
    `${app}/thanh-toan?err=stripe_cancel&code=${encodeURIComponent(order.code)}`,
  );
  return params;
}

export async function buildStripePayUrl(order: {
  code: string;
  total: number;
  currency?: string;
}): Promise<{ ok: boolean; payUrl?: string; message: string }> {
  if (!stripeConfigured()) {
    return { ok: false, message: "Chưa cấu hình STRIPE_SECRET_KEY" };
  }
  try {
    const { getEffectiveSiteConfig } = await import("@/server/settings");
    const currency = order.currency || (await getEffectiveSiteConfig()).currency.code;
    const params = buildStripeSessionParams({ ...order, currency, appUrl: await tenantAppUrl() });
    const res = await fetch(stripeApiUrl(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tenantEnv("STRIPE_SECRET_KEY")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json?.url) {
      return { ok: true, payUrl: String(json.url), message: "Chuyển cổng Stripe Checkout" };
    }
    return {
      ok: false,
      message: `Stripe từ chối: ${json?.error?.message || res.status}`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Lỗi gọi Stripe" };
  }
}

/**
 * Xác thực header `stripe-signature` (`t=...,v1=...`) với cửa sổ chống replay (mặc định 300s)
 * và so sánh constant-time (BE-006).
 */
export function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret = tenantEnv("STRIPE_WEBHOOK_SECRET"),
  opts?: { toleranceSec?: number; nowSec?: number },
): boolean {
  if (!secret || !signatureHeader) return false;
  const parts = signatureHeader.split(",").map((s) => s.trim());
  let timestamp = 0;
  const v1Sigs: string[] = [];
  for (const p of parts) {
    const idx = p.indexOf("=");
    if (idx <= 0) continue;
    const k = p.slice(0, idx);
    const v = p.slice(idx + 1);
    if (k === "t") timestamp = Number(v);
    else if (k === "v1" && v) v1Sigs.push(v);
  }
  if (!Number.isFinite(timestamp) || timestamp <= 0 || !v1Sigs.length) return false;

  const tolerance = opts?.toleranceSec ?? 300;
  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestamp) > tolerance) return false;

  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");

  return v1Sigs.some((sig) => safeEqual(expected, sig));
}

export type StripeOrderStore = {
  findOrder: (code: string) => Promise<{ code: string; total: number; paymentStatus: string } | null>;
  markPaid: (code: string, ref: string) => Promise<void>;
  markFailed: (code: string) => Promise<void>;
};

export type StripeWebhookResult = {
  ok: boolean;
  message: string;
  orderCode?: string;
  alreadyPaid?: boolean;
  paid?: boolean;
  /** Mã giao dịch phía cổng. */
  ref?: string;
};

type StripeEventPayload = {
  type?: string;
  data?: {
    object?: {
      id?: string;
      client_reference_id?: string | null;
      metadata?: Record<string, string | undefined>;
      payment_status?: string;
      payment_intent?: string | null;
      amount_total?: number | null;
      currency?: string | null;
    };
  };
};

/** Xử lý sự kiện Stripe Webhook — pure + store giả để test độc lập DB. */
export async function handleStripeWebhook(
  rawBody: string,
  signatureHeader: string | null | undefined,
  store: StripeOrderStore,
  opts?: { secret?: string; nowSec?: number; toleranceSec?: number },
): Promise<StripeWebhookResult> {
  const secret = opts?.secret ?? tenantEnv("STRIPE_WEBHOOK_SECRET");
  if (!secret) return { ok: false, message: "Chưa cấu hình STRIPE_WEBHOOK_SECRET" };
  if (!verifyStripeSignature(rawBody, signatureHeader, secret, opts)) {
    return { ok: false, message: "Sai chữ ký Stripe" };
  }

  let event: StripeEventPayload;
  try {
    event = JSON.parse(rawBody) as StripeEventPayload;
  } catch {
    return { ok: false, message: "Payload JSON không hợp lệ" };
  }

  const type = event.type || "";
  const session = event.data?.object;
  if (!session) return { ok: true, message: `Bỏ qua event ${type}` };

  const code = (session.metadata?.orderCode || session.client_reference_id || "").trim();
  if (!code) return { ok: true, message: "Bỏ qua: thiếu mã đơn" };

  if (type === "checkout.session.expired" || type === "checkout.session.async_payment_failed") {
    const order = await store.findOrder(code).catch(() => null);
    if (order && order.paymentStatus !== "paid") {
      await store.markFailed(code);
    }
    return { ok: true, message: `Ghi nhận phiên hết hạn/thất bại cho ${code}`, orderCode: code };
  }

  const isPaidEvent =
    (type === "checkout.session.completed" && session.payment_status === "paid") ||
    type === "checkout.session.async_payment_succeeded";

  if (!isPaidEvent) {
    return { ok: true, message: `Bỏ qua event ${type}` };
  }

  const order = await store.findOrder(code).catch(() => null);
  if (!order) return { ok: true, message: "Bỏ qua: không thấy đơn", orderCode: code };

  const paidAmount = Number(session.amount_total ?? 0);
  if (session.metadata?.orderTotal) {
    // Phiên do hệ thống tạo: Stripe chỉ báo paid khi thu đủ amount_total → chỉ cần đơn chưa đổi tổng.
    if (Number(session.metadata.orderTotal) !== order.total || paidAmount <= 0) {
      return { ok: false, message: `Tổng đơn đã đổi (${session.metadata.orderTotal} ≠ ${order.total})`, orderCode: code };
    }
  } else {
    const currency = resolveStripeCurrency(session.currency || undefined);
    const expectedAmount = toStripeUnitAmount(order.total, currency);
    if (paidAmount < expectedAmount) {
      return {
        ok: false,
        message: `Số tiền không khớp (${paidAmount} < ${expectedAmount} ${currency})`,
        orderCode: code,
      };
    }
  }

  const ref = String(session.payment_intent || session.id || "");
  if (order.paymentStatus === "paid") {
    return { ok: true, message: "Đơn đã thanh toán trước đó", orderCode: code, alreadyPaid: true, ref };
  }

  await store.markPaid(code, ref);
  return { ok: true, message: `Đã gạch đơn ${code} qua Stripe`, orderCode: code, paid: true };
}
