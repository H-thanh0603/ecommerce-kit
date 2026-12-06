import { defaultHome, siteConfig, type EffectiveSite, type FeatureKey, type HomeBlock } from "@/config/site";
import { prisma } from "@/server/db";
import { getTenantSchema, runWithTenant } from "@/server/tenant-context";
import { unstable_cache, revalidateTag } from "next/cache";
import { z } from "zod";

/**
 * Cấu hình site hiệu lực = file `site.ts` (default) + DB `SiteSetting` (ghi đè).
 * Thứ tự ưu tiên: DB > file. Sửa trên /admin/cai-dat, áp dụng ngay không rebuild.
 *
 * Quy ước cờ tính năng:
 * - Tính tiền / tồn kho / vận chuyển (server): đọc DB qua `isFeatureOn()` → hiệu lực ngay.
 * - Ẩn/hiện giao diện (client, `isEnabled`/`isModuleOn`): đọc file lúc build → cần deploy lại.
 */

export const SETTINGS_TAG = "site-settings";

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Màu hex dạng #rrggbb");

export const brandSchema = z.object({
  name: z.string().min(1, "Tên cửa hàng bắt buộc").max(80),
  tagline: z.string().max(160).default(""),
  description: z.string().max(500).default(""),
  email: z.string().max(120).default(""),
  phone: z.string().max(40).default(""),
  hotline: z.string().max(40).default(""),
  address: z.string().max(200).default(""),
  workingHours: z.string().max(120).default(""),
  logoText: z.string().min(1).max(40),
});

export const themeSchema = z.object({
  primary: hex,
  primaryHover: hex,
  accent: hex,
  ink: hex,
  muted: hex,
  canvas: hex,
  card: hex,
  line: hex,
});

export const shippingSchema = z.object({
  freeFrom: z.number().int().min(0),
  defaultFee: z.number().int().min(0),
  innerCityFee: z.number().int().min(0),
  estimatedDays: z.string().max(60),
});

export const localeSchema = z.object({
  code: z.string().min(3).max(3),
  locale: z.string().min(2).max(12),
});

export const bannerSchema = z.object({
  enabled: z.boolean(),
  text: z.string().max(200),
});

const payFlag = z.object({
  enabled: z.boolean(),
  label: z.string().max(80),
});

export const paymentsSchema = z.object({
  cod: payFlag,
  bankTransfer: payFlag.extend({
    bank: z.string().max(80),
    shortCode: z.string().max(20),
    accountName: z.string().max(80),
    accountNumber: z.string().max(30),
  }),
  momo: payFlag,
  vnpay: payFlag,
  zalopay: payFlag,
  vietqr: payFlag,
  payos: payFlag,
  stripe: payFlag,
});

const safeImageUrl = z
  .string()
  .trim()
  .max(500)
  .refine(
    (s) => {
      if (!s) return true;
      if (s.startsWith("/") && !s.startsWith("//")) return true;
      try {
        const u = new URL(s);
        return u.protocol === "https:" || u.protocol === "http:";
      } catch {
        return false;
      }
    },
    "URL ảnh chỉ nhận http(s) hoặc đường dẫn bắt đầu bằng /",
  );

export const homeSchema = z.object({
  eyebrow: z.string().max(80),
  image: safeImageUrl,
  imageAlt: z.string().max(120),
  heroPreset: z.enum(["editorial", "openhero", "bento", "webgl"]).optional(),
  blocks: z
    .array(z.enum(["categories", "flash", "featured", "popular", "reviews", "combo", "journal"]))
    .max(7),
});

export const siteSettingsInput = z.object({
  brand: brandSchema.partial().optional(),
  theme: themeSchema.partial().optional(),
  shipping: shippingSchema.partial().optional(),
  features: z.record(z.string(), z.boolean()).optional(),
  currency: localeSchema.partial().optional(),
  announcement: bannerSchema.partial().optional(),
  consent: bannerSchema.partial().optional(),
  payments: paymentsSchema.partial().optional(),
  home: homeSchema.partial().optional(),
});

export type { EffectiveSite };
export type SiteOverrides = {
  brand?: Partial<z.infer<typeof brandSchema>>;
  theme?: Partial<z.infer<typeof themeSchema>>;
  shipping?: Partial<z.infer<typeof shippingSchema>>;
  features?: Partial<Record<FeatureKey, boolean>>;
  currency?: Partial<z.infer<typeof localeSchema>>;
  announcement?: Partial<z.infer<typeof bannerSchema>>;
  consent?: Partial<z.infer<typeof bannerSchema>>;
  payments?: Partial<z.infer<typeof paymentsSchema>>;
  home?: Partial<z.infer<typeof homeSchema>>;
};

/** Pure — test được không cần DB. */
export function mergeSiteConfig(overrides: SiteOverrides): EffectiveSite {
  const pickFeatures = { ...siteConfig.features } as Record<FeatureKey, boolean>;
  if (overrides.features) {
    for (const [k, v] of Object.entries(overrides.features)) {
      if (k in pickFeatures && typeof v === "boolean") {
        pickFeatures[k as FeatureKey] = v;
      }
    }
  }
  return {
    brand: { ...siteConfig.brand, ...overrides.brand } as EffectiveSite["brand"],
    theme: { ...siteConfig.theme, ...overrides.theme } as EffectiveSite["theme"],
    shipping: { ...siteConfig.shipping, ...overrides.shipping },
    features: pickFeatures,
    currency: { ...siteConfig.currency, ...overrides.currency },
    announcement: { enabled: false, text: "", ...overrides.announcement },
    consent: {
      enabled: true,
      text: "Cửa hàng dùng cookie để ghi nhớ giỏ hàng và cải thiện trải nghiệm (NĐ 13/2023).",
      ...overrides.consent,
    },
    payments: {
      cod: { ...siteConfig.payments.cod, ...overrides.payments?.cod },
      bankTransfer: { ...siteConfig.payments.bankTransfer, ...overrides.payments?.bankTransfer },
      momo: { ...siteConfig.payments.momo, ...overrides.payments?.momo },
      vnpay: { ...siteConfig.payments.vnpay, ...overrides.payments?.vnpay },
      zalopay: { ...siteConfig.payments.zalopay, ...overrides.payments?.zalopay },
      vietqr: { ...siteConfig.payments.vietqr, ...overrides.payments?.vietqr },
      payos: { ...siteConfig.payments.payos, ...overrides.payments?.payos },
      stripe: { ...siteConfig.payments.stripe, ...overrides.payments?.stripe },
    },
    home: {
      ...defaultHome,
      ...overrides.home,
      blocks: (overrides.home?.blocks?.length ? overrides.home.blocks : defaultHome.blocks) as HomeBlock[],
    },
  };
}

function safeParse(raw: string): SiteOverrides[keyof SiteOverrides] | undefined {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? v : undefined;
  } catch {
    return undefined;
  }
}

const makeLoader = (schema: string) =>
  unstable_cache(
    async (): Promise<SiteOverrides> =>
      // runWithTenant: unstable_cache re-invoke ngoài request context vẫn query đúng schema
      runWithTenant(schema, async () => {
        const rows = await prisma.siteSetting.findMany();
        const out: SiteOverrides = {};
        for (const r of rows) {
          const v = safeParse(r.value);
          if (v === undefined) continue;
          if (["brand", "theme", "shipping", "features", "currency", "announcement", "consent", "payments", "home"].includes(r.key)) {
            (out as Record<string, unknown>)[r.key] = v;
          }
        }
        return out;
      }),
    ["site-setting-rows", schema],
    { tags: [`${SETTINGS_TAG}:${schema}`] },
  );

const loaders = new Map<string, ReturnType<typeof makeLoader>>();

export async function getSiteOverrides(): Promise<SiteOverrides> {
  const schema = getTenantSchema();
  let l = loaders.get(schema);
  if (!l) {
    l = makeLoader(schema);
    loaders.set(schema, l);
  }
  try {
    return await l();
  } catch {
    return {};
  }
}

export async function getEffectiveSiteConfig(): Promise<EffectiveSite> {
  return mergeSiteConfig(await getSiteOverrides());
}

/** Check cờ phía server — đọc DB, hiệu lực ngay sau khi lưu admin. */
export async function isFeatureOn(feature: FeatureKey): Promise<boolean> {
  const site = await getEffectiveSiteConfig();
  return site.features[feature];
}

export async function saveSiteSettings(input: unknown): Promise<EffectiveSite> {
  const parsed = siteSettingsInput.parse(input);
  const entries = Object.entries(parsed).filter(([, v]) => v !== undefined);
  if (!entries.length) throw new Error("Không có gì để lưu");
  await prisma.$transaction(
    entries.map(([key, value]) =>
      prisma.siteSetting.upsert({
        where: { key },
        create: { key, value: JSON.stringify(value) },
        update: { value: JSON.stringify(value) },
      }),
    ),
  );
  revalidateTag(`${SETTINGS_TAG}:${getTenantSchema()}`, "max");
  return getEffectiveSiteConfig();
}
