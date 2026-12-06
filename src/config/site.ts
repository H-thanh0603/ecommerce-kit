/**
 * ============================================================
 *  CẤU HÌNH CỬA HÀNG — file chính để tuỳ biến theo khách hàng
 * ============================================================
 * Khi nhận dự án mới: clone repo → sửa file này trước.
 * Bật/tắt module bằng `features`. Đổi thương hiệu bằng `brand`.
 * Thanh toán thật (MoMo/VNPay) chỉ bật khi đã có khóa API.
 */

export const siteConfig = {
  /** Ngành mặc định (fnb | spa | clinic | tech | fashion) — đổi bằng `new:project --preset <id>`. */
  preset: "fashion",

  brand: {
    name: "Ekkit",
    tagline: "Chọn chậm. Dùng lâu.",
    description:
      "Cửa hàng trực tuyến bán sản phẩm chọn lọc — thời trang, nhà cửa và lifestyle.",
    email: "hello@ekkit.vn",
    phone: "0901 234 567",
    hotline: "1900 1234",
    address: "12 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh",
    workingHours: "8:00 – 21:00 (T2–CN)",
    logoText: "Ekkit",
  },

  /** Màu thương hiệu — đổi hex là đổi toàn site */
  theme: {
    primary: "#0F3D2E",
    primaryHover: "#0A2C21",
    accent: "#C45C26",
    ink: "#1C1917",
    muted: "#78716C",
    canvas: "#FAF7F2",
    card: "#FFFFFF",
    line: "#E7E0D6",
  },

  social: {
    facebook: "https://facebook.com",
    instagram: "https://instagram.com",
    tiktok: "https://tiktok.com",
    youtube: "https://youtube.com",
    zalo: "https://zalo.me/0901234567",
  },

  nav: [
    { href: "/san-pham", label: "Sản phẩm" },
    { href: "/combo", label: "Combo", feature: "bundles" as const },
    { href: "/tin-tuc", label: "Journal", feature: "blog" as const },
    { href: "/so-sanh", label: "So sánh", feature: "compare" as const },
    { href: "/dat-lich", label: "Đặt lịch", feature: "booking" as const },
    { href: "/lien-he", label: "Liên hệ" },
  ],

  /**
   * Feature flags — bật module theo hợp đồng khách hàng.
   * Tắt flag = ẩn UI + bỏ logic phía storefront.
   */
  features: {
    search: true,
    wishlist: true,
    reviews: true,
    coupons: true,
    bundles: true,
    flashSale: true,
    blog: true,
    newsletter: true,
    productVariants: true,
    relatedProducts: true,
    stockBadge: true,
    guestCheckout: true,
    aiChatbot: true,
    aiAgent: true,
    compare: true,
    membership: true,
    invoices: true,
    excel: true,
    booking: true,
    sellByWeight: true,
    multiWarehouse: true,
    ghn: false,
    /** MFA/TOTP cho admin — default OFF; bật ở /admin/cai-dat rồi setup trên tài khoản. */
    mfa: false,
    /** Pattern Twenty CRM: palette ⌘K điều hướng + tìm nhanh trong admin. */
    commandPalette: true,
    /** Pattern Twenty CRM: lưu bộ lọc URL thành view đặt tên (per-user). */
    savedViews: true,
    /** COD Risk Shield: chấm xác suất bom hàng cho đơn COD + hàng đợi gọi xác nhận (admin). */
    codRisk: true,
    /** Chặn COD cho đơn rủi ro cao lúc checkout — khách phải chọn VietQR/chuyển khoản. Default OFF. */
    codRiskGuard: false,
    /** Dự báo nhập hàng (Croston–SBA + tồn an toàn) thay ngưỡng tồn cố định. */
    restockForecast: true,
  },

  membership: {
    dong: { min: 0, label: "Đồng" },
    bac: { min: 500, label: "Bạc" },
    vang: { min: 2000, label: "Vàng" },
    pointPerVnd: 1000,
    vndPerPoint: 10,
  },

  payments: {
    cod: { enabled: true, label: "Thanh toán khi nhận hàng (COD)" },
    bankTransfer: {
      enabled: true,
      label: "Chuyển khoản ngân hàng",
      bank: "Vietcombank",
      shortCode: "VCB",
      accountName: "CONG TY EKKIT",
      accountNumber: "0123456789",
    },
    momo: { enabled: false, label: "Ví MoMo" },
    vnpay: { enabled: false, label: "VNPay" },
    zalopay: { enabled: false, label: "ZaloPay" },
    vietqr: { enabled: true, label: "VietQR — quét mã QR chuyển khoản" },
    payos: { enabled: false, label: "PayOS — VietQR tự động đối soát" },
    stripe: { enabled: false, label: "Thẻ quốc tế (Stripe — Visa/Mastercard)" },
  },

  shipping: {
    freeFrom: 500_000,
    defaultFee: 30_000,
    innerCityFee: 20_000,
    estimatedDays: "2–4 ngày làm việc",
  },

  /**
   * Tiền tố mã đơn (VD: EK-00012) — khách dùng mã này khi chuyển khoản,
   * SePay dò nội dung CK theo đúng tiền tố này. Đổi tiền tố = đổi cả hai nơi.
   */
  orders: {
    codePrefix: "EK",
  },

  seo: {
    titleTemplate: "%s · Ekkit",
    defaultTitle: "Ekkit — Cửa hàng trực tuyến",
    defaultDescription:
      "Mua sắm thời trang, nhà cửa và lifestyle. Giao hàng toàn quốc, đổi trả 7 ngày.",
  },

  /** Email admin mặc định — đổi theo shop; mật khẩu do ADMIN_PASSWORD (.env) quyết định. */
  admin: {
    email: "admin@ekkit.vn",
  },

  currency: {
    code: "VND",
    locale: "vi-VN",
  },
} as const;

export type SiteConfig = typeof siteConfig;
export type FeatureKey = keyof typeof siteConfig.features;

/** Kiểu cấu hình hiệu lực — đặt ở đây để component client import type an toàn (không kéo Prisma). */
export type EffectiveBrand = Record<keyof typeof siteConfig.brand, string>;
export type EffectiveTheme = Record<keyof typeof siteConfig.theme, string>;
export type EffectiveShipping = {
  freeFrom: number;
  defaultFee: number;
  innerCityFee: number;
  estimatedDays: string;
};
export type EffectiveFeatures = Record<FeatureKey, boolean>;
export type PayFlag = { enabled: boolean; label: string };
export type BankPay = PayFlag & {
  bank: string;
  shortCode: string;
  accountName: string;
  accountNumber: string;
};
export type EffectivePayments = {
  cod: PayFlag;
  bankTransfer: BankPay;
  momo: PayFlag;
  vnpay: PayFlag;
  zalopay: PayFlag;
  vietqr: PayFlag;
  payos: PayFlag;
  stripe: PayFlag;
};
export type HeroPreset = "editorial" | "openhero" | "bento" | "webgl";
export type HomeBlock =
  | "categories"
  | "flash"
  | "featured"
  | "popular"
  | "reviews"
  | "combo"
  | "journal";
export type EffectiveHome = {
  eyebrow: string;
  image: string;
  imageAlt: string;
  heroPreset?: HeroPreset;
  blocks: HomeBlock[];
};

export const defaultHome: EffectiveHome = {
  eyebrow: "Cửa hàng chọn lọc",
  image: "https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?w=1600&q=80",
  imageAlt: "Cửa hàng",
  heroPreset: "webgl",
  blocks: ["categories", "flash", "featured", "popular", "reviews", "combo", "journal"],
};

export type EffectiveSite = {
  brand: EffectiveBrand;
  theme: EffectiveTheme;
  shipping: EffectiveShipping;
  features: EffectiveFeatures;
  payments: EffectivePayments;
  home: EffectiveHome;
  currency: { code: string; locale: string };
  announcement: { enabled: boolean; text: string };
  consent: { enabled: boolean; text: string };
};

/**
 * Build-time flag — chỉ dùng phía client/UI (ẩn/hiện giao diện).
 * SERVER-BAN: code trong `src/server/**` KHÔNG gọi hàm này
 * (bỏ qua tenant toggle trong DB) — luôn dùng `isFeatureOn()` từ `@/server/settings`.
 */
export function isEnabled(feature: FeatureKey): boolean {
  return Boolean(siteConfig.features[feature]);
}

export function enabledPayments() {
  return Object.entries(siteConfig.payments)
    .filter(([, v]) => v.enabled)
    .map(([key, v]) => ({ key, ...v }));
}
