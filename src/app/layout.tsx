import type { Metadata, Viewport } from "next";
import { Be_Vietnam_Pro, Noto_Serif } from "next/font/google";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import Script from "next/script";
import "./globals.css";
import { siteConfig } from "@/config/site";
import { Providers } from "@/components/providers";
import { AppChrome } from "@/components/layout/AppChrome";
import { OrganizationJsonLd } from "@/components/seo/JsonLd";
import { getPreset } from "@/presets";
import { listCategories } from "@/server/commerce";
import { getEffectiveSiteConfig } from "@/server/settings";
import { tenantAppUrl } from "@/server/tenant-env";
import { wireTenantLookup } from "@/server/tenant";
import { withTenantFromRequest } from "@/server/request-tenant";
import { ANALYTICS_DOMAIN, ANALYTICS_SRC } from "@/lib/analytics";

const sans = Be_Vietnam_Pro({
  variable: "--font-be-vietnam",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600"],
});

const serif = Noto_Serif({
  variable: "--font-noto",
  subsets: ["latin", "vietnamese"],
  weight: ["500", "600"],
});

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: siteConfig.theme.primary },
    { media: "(prefers-color-scheme: dark)", color: siteConfig.theme.primary },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export async function generateMetadata(): Promise<Metadata> {
  wireTenantLookup(); // idempotent — metadata render song song layout, tự wire
  const host = (await headers()).get("host");
  // Brand/title đọc đúng schema tenant (review T7 fix)
  return withTenantFromRequest(host, async () => {
    const site = await getEffectiveSiteConfig().catch(() => null);
    const name = site?.brand.name || siteConfig.brand.name;
    const description = site?.brand.description || siteConfig.brand.description;
    const app = await tenantAppUrl();
    return {
      metadataBase: new URL(app),
      title: {
        default: `${name} — Cửa hàng trực tuyến`,
        template: `%s · ${name}`,
      },
      description,
      openGraph: { title: name, description, type: "website", locale: "vi_VN" },
      twitter: { card: "summary", title: name, description },
      icons: {
        icon: [
          { url: "/favicon.svg", type: "image/svg+xml" },
          { url: "/icon-192.svg", sizes: "192x192", type: "image/svg+xml" },
        ],
        apple: [{ url: "/apple-touch-icon.svg", sizes: "180x180", type: "image/svg+xml" }],
      },
      appleWebApp: {
        capable: true,
        statusBarStyle: "default",
        title: name,
      },
      applicationName: name,
      formatDetection: { telephone: false },
    };
  });
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  wireTenantLookup(); // idempotent — set lookup 1 lần module
  const host = (await headers()).get("host") || "";
  // ALS wrap fetch + dựng JSX của layout; localhost → luôn Default;
  // production host lạ → tenant null → 404 (Review Focus #1).
  return withTenantFromRequest(host, async (tenant) => {
    if (!tenant && process.env.NODE_ENV === "production") notFound();
    const [categories, site] = await Promise.all([
      listCategories().catch(() => []),
      getEffectiveSiteConfig().catch(() => null),
    ]);
    const app = await tenantAppUrl();
    const theme = site?.theme;
    const brand = site?.brand;
    const shippingEta = site?.shipping.estimatedDays;
    return (
      <html lang="vi" className={`${sans.variable} ${serif.variable} h-full antialiased`}>
        <body className="min-h-full flex flex-col bg-canvas text-ink">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-primary focus:px-3 focus:py-2 focus:text-white"
          >
            Bỏ qua tới nội dung chính
          </a>
          {site && (
            <OrganizationJsonLd
              app={app}
              name={site.brand.name}
              description={site.brand.description}
              schemaType={getPreset(siteConfig.preset).schemaType}
              phone={site.brand.phone}
              address={site.brand.address}
              openingHours={site.brand.workingHours}
            />
          )}
          {theme && (
            <style>{`:root{--brand-primary:${theme.primary};--brand-accent:${theme.accent};--brand-ink:${theme.ink};--brand-muted:${theme.muted};--brand-canvas:${theme.canvas};--brand-line:${theme.line};}`}</style>
          )}
          {ANALYTICS_SRC && ANALYTICS_DOMAIN && (
            <Script
              defer
              data-domain={ANALYTICS_DOMAIN}
              src={ANALYTICS_SRC}
              strategy="afterInteractive"
            />
          )}
          <Providers>
            <AppChrome
              categories={categories}
              brand={brand || undefined}
              shippingEta={shippingEta}
              announcement={site?.announcement}
              consent={site?.consent}
              payments={site?.payments}
            >
              {children}
            </AppChrome>
          </Providers>
        </body>
      </html>
    );
  });
}
