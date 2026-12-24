import { tenantAppUrl, tenantEnv } from "@/server/tenant-env";
import { createHmac } from "crypto";
import { safeEqual } from "@/server/crypto-util";
import { assertProdGateway } from "@/server/gateway-guard";
import { orderCodeFromRef, paymentAttemptRef } from "@/lib/payment-ref";

/** MoMo khuyến nghị chờ tối thiểu 30s. */
const MOMO_TIMEOUT_MS = 30_000;

/**
 * MoMo adapter (gateway v2).
 * createOrder → buildMomoPayUrl → khách trả → MoMo gọi IPN (POST JSON)
 * → handleMomoIpn (verify chữ ký + đối chiếu amount + idempotent) → return URL.
 */

export function momoConfigured() {
  return Boolean(tenantEnv("MOMO_PARTNER_CODE") && tenantEnv("MOMO_ACCESS_KEY") && tenantEnv("MOMO_SECRET_KEY"));
}

function hmacHex(secret: string, raw: string) {
  return createHmac("sha256", secret).update(raw).digest("hex");
}

function momoApi() {
  const url = process.env.MOMO_URL || "https://test-payment.momo.vn/v2/gateway/api/create";
  assertProdGateway("MoMo", url);
  return url;
}

export function signMomoCreate(p: {
  accessKey: string;
  amount: string;
  extraData: string;
  ipnUrl: string;
  orderId: string;
  orderInfo: string;
  partnerCode: string;
  redirectUrl: string;
  requestId: string;
  requestType: string;
  secretKey: string;
}) {
  const raw = `accessKey=${p.accessKey}&amount=${p.amount}&extraData=${p.extraData}&ipnUrl=${p.ipnUrl}&orderId=${p.orderId}&orderInfo=${p.orderInfo}&partnerCode=${p.partnerCode}&redirectUrl=${p.redirectUrl}&requestId=${p.requestId}&requestType=${p.requestType}`;
  return hmacHex(p.secretKey, raw);
}

export async function buildMomoPayUrl(order: { code: string; total: number }): Promise<{ ok: boolean; payUrl?: string; message: string }> {
  if (!momoConfigured()) return { ok: false, message: "Chưa cấu hình MOMO_PARTNER_CODE / ACCESS_KEY / SECRET_KEY" };
  const app = await tenantAppUrl();
  const body = {
    partnerCode: tenantEnv("MOMO_PARTNER_CODE"),
    accessKey: tenantEnv("MOMO_ACCESS_KEY"),
    requestId: `${order.code}-${Date.now()}`,
    amount: String(order.total),
    orderId: paymentAttemptRef(order.code), // MoMo từ chối orderId trùng khi khách trả lại
    orderInfo: `Thanh toan don ${order.code}`,
    redirectUrl: `${app}/api/payments/momo/return`,
    ipnUrl: `${app}/api/payments/momo/ipn`,
    lang: "vi",
    requestType: "captureWallet",
    extraData: "",
  };
  const signature = signMomoCreate({ ...body, secretKey: tenantEnv("MOMO_SECRET_KEY") });
  try {
    const res = await fetch(momoApi(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, signature }),
      signal: AbortSignal.timeout(MOMO_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => null);
    if (data?.resultCode === 0 && data?.payUrl) {
      return { ok: true, payUrl: data.payUrl, message: "Chuyển cổng MoMo" };
    }
    return { ok: false, message: `MoMo từ chối: ${data?.message || data?.resultCode || res.status}` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Lỗi gọi MoMo" };
  }
}

export function verifyMomoIpn(data: Record<string, string | number>) {
  const secret = tenantEnv("MOMO_SECRET_KEY");
  if (!secret || !data.signature) return false;
  const s = (k: string) => String(data[k] ?? "");
  const raw =
    `accessKey=${tenantEnv("MOMO_ACCESS_KEY")}` +
    `&amount=${s("amount")}&extraData=${s("extraData")}&message=${s("message")}` +
    `&orderId=${s("orderId")}&orderInfo=${s("orderInfo")}&orderType=${s("orderType")}` +
    `&partnerCode=${s("partnerCode")}&payType=${s("payType")}&requestId=${s("requestId")}` +
    `&responseTime=${s("responseTime")}&resultCode=${s("resultCode")}&transId=${s("transId")}`;
  return safeEqual(hmacHex(secret, raw), String(data.signature));
}

export type MomoOrderStore = {
  findOrder: (code: string) => Promise<{ code: string; total: number; paymentStatus: string } | null>;
  markPaid: (code: string, transId?: string) => Promise<void>;
  markFailed: (code: string) => Promise<void>;
};

export type MomoIpnResult = { ok: boolean; message: string; alreadyPaid?: boolean; orderCode?: string };

export async function handleMomoIpn(
  data: Record<string, string | number>,
  store: MomoOrderStore,
): Promise<MomoIpnResult> {
  if (!verifyMomoIpn(data)) return { ok: false, message: "Fail checksum" };
  const code = orderCodeFromRef(String(data.orderId || ""));
  if (!code) return { ok: false, message: "Order not found" };
  const order = await store.findOrder(code).catch(() => null);
  if (!order) return { ok: false, message: "Order not found" };
  if (Number(data.amount) !== order.total) return { ok: false, message: "Invalid amount" };
  if (order.paymentStatus === "paid") return { ok: true, message: "Already confirmed", alreadyPaid: true, orderCode: code };
  if (Number(data.resultCode) === 0) {
    await store.markPaid(code, String(data.transId || ""));
    return { ok: true, message: "Success" };
  }
  await store.markFailed(code);
  return { ok: true, message: "Recorded failed payment" };
}

/** `orderId` = mã đơn của shop; mã giao dịch hoàn gửi MoMo luôn là mã MỚI (MoMo cấm trùng mã lần mua). */
export type MomoRefundInput = { orderId: string; amount: number; transId: string; description?: string };

/** Dựng request hoàn tiền MoMo — pure để test chữ ký. */
export function buildMomoRefund(input: MomoRefundInput) {
  if (!momoConfigured()) throw new Error("Chưa cấu hình MOMO_PARTNER_CODE / ACCESS_KEY / SECRET_KEY");
  const refundId = `${input.orderId}-refund-${Date.now()}`;
  const body = {
    partnerCode: tenantEnv("MOMO_PARTNER_CODE"),
    orderId: refundId,
    requestId: refundId,
    amount: String(Math.round(input.amount)),
    transId: input.transId,
    lang: "vi",
    description: (input.description || `Hoan tien don ${input.orderId}`).slice(0, 100),
  };
  const raw =
    `accessKey=${tenantEnv("MOMO_ACCESS_KEY")}&amount=${body.amount}&description=${body.description}` +
    `&orderId=${body.orderId}&partnerCode=${body.partnerCode}&requestId=${body.requestId}&transId=${body.transId}`;
  const signature = hmacHex(tenantEnv("MOMO_SECRET_KEY"), raw);
  return { ...body, signature };
}

/** Gọi hoàn tiền thật — cần transId gốc (lưu ở Order.paymentRef), test tay sandbox trước. */
export async function refundMomo(input: MomoRefundInput) {
  const api = process.env.MOMO_REFUND_URL || "https://test-payment.momo.vn/v2/gateway/api/refund";
  assertProdGateway("MoMo refund", api);
  const body = buildMomoRefund(input);
  const res = await fetch(api, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(MOMO_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => null);
  if (data?.resultCode === 0) return { ok: true as const, message: "Hoàn tiền thành công" };
  return { ok: false as const, message: `MoMo từ chối: ${data?.message || data?.resultCode || res.status}` };
}
