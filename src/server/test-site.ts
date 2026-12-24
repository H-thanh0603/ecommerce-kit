import { siteConfig } from "@/config/site";

/** CHỈ dùng trong test: bản ghi-được của siteConfig (vitest tách module theo file nên không lan sang file khác). */
export const testSite = siteConfig as unknown as {
  payments: Record<string, { enabled: boolean }>;
  currency: { code: string };
  features: Record<string, boolean>;
};
