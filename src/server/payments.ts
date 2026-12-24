import { getEffectiveSiteConfig } from "@/server/settings";
import { tenantAppUrl } from "@/server/tenant-env";

/**
 * Chỗ cắm cổng thanh toán.
 * COD / chuyển khoản có sẵn. MoMo, VNPay, ZaloPay: thêm adapter cùng chữ ký, đăng ký trong providers.
 */
export type PaymentStatus = "unpaid" | "pending" | "paid" | "failed";

export type PaymentResult = {
  ok: boolean;
  paymentStatus: PaymentStatus;
  message: string;
  payUrl?: string;
};

export type PaymentProvider = {
  key: string;
  charge(order: { code: string; total: number; ip?: string }): Promise<PaymentResult>;
};

const cod: PaymentProvider = {
  key: "cod",
  async charge() {
    return { ok: true, paymentStatus: "unpaid", message: "Thanh toán khi nhận hàng" };
  },
};

const bankTransfer: PaymentProvider = {
  key: "bankTransfer",
  async charge() {
    return { ok: true, paymentStatus: "unpaid", message: "Chờ đối soát chuyển khoản" };
  },
};

const stubs: Record<string, PaymentProvider> = {
  momo: {
    key: "momo",
    async charge(order) {
      const { buildMomoPayUrl } = await import("@/server/momo");
      const r = await buildMomoPayUrl(order);
      if (!r.ok) return { ok: false, paymentStatus: "failed", message: r.message };
      return { ok: true, paymentStatus: "pending", message: r.message, payUrl: r.payUrl };
    },
  },
  vnpay: {
    key: "vnpay",
    async charge(order) {
      const { buildVnpayUrl, vnpayConfigured } = await import("@/server/vnpay");
      if (!vnpayConfigured()) {
        return { ok: false, paymentStatus: "failed", message: "Chưa có VNPAY_TMN_CODE / VNPAY_HASH_SECRET" };
      }
      return {
        ok: true,
        paymentStatus: "pending",
        message: "Chuyển cổng VNPay",
        payUrl: buildVnpayUrl({ ...order, appUrl: await tenantAppUrl() }, order.ip),
      };
    },
  },
  vietqr: {
    key: "vietqr",
    async charge(order) {
      const { buildVietqrPayUrl, vietqrBank, vietqrConfigured } = await import("@/server/vietqr");
      const bank = await vietqrBank();
      if (!vietqrConfigured(bank)) {
        return { ok: false, paymentStatus: "failed", message: "Chưa cấu hình tài khoản nhận VietQR" };
      }
      // Không trả payUrl — tránh checkout redirect sang ảnh QR; QR hiển thị ở trang thành công.
      const r = buildVietqrPayUrl(order, bank);
      return { ok: r.ok, paymentStatus: "pending", message: r.message };
    },
  },
  payos: {
    key: "payos",
    async charge(order) {
      const { buildPayosPayUrl } = await import("@/server/payos");
      const r = await buildPayosPayUrl(order);
      if (!r.ok) return { ok: false, paymentStatus: "failed", message: r.message };
      return { ok: true, paymentStatus: "pending", message: r.message, payUrl: r.payUrl };
    },
  },
  stripe: {
    key: "stripe",
    async charge(order) {
      const { buildStripePayUrl } = await import("@/server/stripe");
      const r = await buildStripePayUrl(order);
      if (!r.ok) return { ok: false, paymentStatus: "failed", message: r.message };
      return { ok: true, paymentStatus: "pending", message: r.message, payUrl: r.payUrl };
    },
  },
  zalopay: {
    key: "zalopay",
    async charge() {
      return { ok: false, paymentStatus: "failed", message: "Chưa gắn khóa ZaloPay — thêm adapter tại src/server/payments.ts" };
    },
  },
};

const providers: Record<string, PaymentProvider> = {
  cod,
  bankTransfer,
  ...stubs,
};

export function getPaymentProvider(key: string) {
  return providers[key];
}

/** Cổng chỉ nhận VND — shop bán bằng tiền khác mà gọi sẽ thu nhầm mệnh giá. */
const VND_ONLY = new Set(["vnpay", "momo", "payos", "vietqr"]);

/**
 * Kiểm tra phương thức dùng được NGAY LÚC NÀY: có hỗ trợ, admin đang bật, đủ khóa, đúng loại tiền.
 * Gọi trước khi trừ tồn — client tự gửi phương thức đã tắt sẽ bị từ chối ở đây.
 */
export async function assertPaymentAvailable(method: string) {
  if (!providers[method] || method === "zalopay") throw new Error("Phương thức thanh toán không hỗ trợ");
  const site = await getEffectiveSiteConfig();
  if (!site.payments[method as keyof typeof site.payments]?.enabled) {
    throw new Error("Phương thức thanh toán này đang tắt — chọn phương thức khác");
  }
  const currency = site.currency.code.toUpperCase();
  if (VND_ONLY.has(method) && currency !== "VND") {
    throw new Error("Phương thức thanh toán này chỉ nhận VND");
  }
  if (method === "vnpay" && !(await import("@/server/vnpay")).vnpayConfigured()) {
    throw new Error("Chưa cấu hình VNPay (.env VNPAY_*)");
  }
  if (method === "momo" && !(await import("@/server/momo")).momoConfigured()) {
    throw new Error("Chưa cấu hình MoMo (.env MOMO_*)");
  }
  if (method === "payos" && !(await import("@/server/payos")).payosConfigured()) {
    throw new Error("Chưa cấu hình PayOS (.env PAYOS_*)");
  }
  if (method === "stripe") {
    const { stripeConfigured, stripeCharge } = await import("@/server/stripe");
    if (!stripeConfigured()) throw new Error("Chưa cấu hình Stripe (.env STRIPE_*)");
    stripeCharge(1_000_000, currency); // ném lỗi khi thiếu tỷ giá
  }
}

export async function processPayment(method: string, order: { code: string; total: number; ip?: string }) {
  const provider = getPaymentProvider(method);
  if (!provider) {
    return { ok: false, paymentStatus: "failed" as const, message: "Phương thức thanh toán không hỗ trợ" };
  }
  return provider.charge(order);
}
