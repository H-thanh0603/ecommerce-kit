import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HomeView } from "@/components/home/HomeView";
import { OrganizationJsonLd } from "@/components/seo/JsonLd";
import { getPreset, isPresetId, PRESET_IDS, PRESET_LIST } from "@/presets";

export function generateStaticParams() {
  return PRESET_IDS.map((preset) => ({ preset }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ preset: string }>;
}): Promise<Metadata> {
  const { preset: id } = await params;
  if (!isPresetId(id)) return { title: "Không tìm thấy mẫu" };
  const p = getPreset(id);
  return {
    title: `${p.name} — Demo ${p.industry}`,
    description: p.brand.description,
  };
}

export default async function PresetDemoPage({
  params,
}: {
  params: Promise<{ preset: string }>;
}) {
  const { preset: id } = await params;
  if (!isPresetId(id)) notFound();

  const preset = getPreset(id);
  const sold = preset.seed.products.reduce((s, p) => s + p.sold, 0);
  const reviewCount = preset.seed.products.reduce((s, p) => s + p.reviewCount, 0);
  const ratingAvg =
    preset.seed.products.length > 0
      ? Number(
          (
            preset.seed.products.reduce((s, p) => s + p.rating, 0) /
            preset.seed.products.length
          ).toFixed(1),
        )
      : 4.9;
  const popular = [...preset.seed.products].sort((a, b) => b.sold - a.sold).slice(0, 4);
  const flashEnd = "2026-12-31T23:59:59.000Z";

  const themeVars = {
    "--brand-primary": preset.theme.primary,
    "--brand-accent": preset.theme.accent,
    "--brand-ink": preset.theme.ink,
    "--brand-muted": preset.theme.muted,
    "--brand-canvas": preset.theme.canvas,
    "--brand-line": preset.theme.line,
  } as React.CSSProperties;

  return (
    <div style={themeVars} className="bg-canvas text-ink">
      <OrganizationJsonLd
        app={(process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "")}
        name={preset.brand.name}
        description={preset.brand.description}
        schemaType={preset.schemaType}
        phone={preset.brand.phone}
        address={preset.brand.address}
        openingHours={preset.brand.workingHours}
      />

      {/* Thanh chuyển mẫu nhanh để gửi khách xem trực tiếp nhiều ngành */}
      <div className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <Link
              href="/demo"
              className="rounded-full border border-line px-3 py-1 font-medium text-muted transition hover:text-ink"
            >
              ← Thư viện mẫu
            </Link>
            {PRESET_LIST.map((item) => (
              <Link
                key={item.id}
                href={`/demo/${item.id}`}
                className={`rounded-full px-3 py-1 font-medium transition ${
                  item.id === preset.id
                    ? "bg-primary text-white"
                    : "text-muted hover:bg-canvas hover:text-ink"
                }`}
              >
                {item.industry}
              </Link>
            ))}
          </div>
          <code className="hidden rounded bg-canvas px-2.5 py-1 text-[11px] text-muted lg:inline">
            npm run new:project -- ten-khach --preset {preset.id}
          </code>
        </div>
      </div>

      <HomeView
        products={preset.seed.products}
        popular={popular}
        categories={preset.seed.categories}
        articles={preset.seed.articles}
        reviews={preset.seed.reviews}
        bundleCount={3}
        flashEnd={flashEnd}
        stats={{
          productCount: preset.seed.products.length,
          sold,
          ratingAvg,
          reviewCount,
        }}
        brand={preset.brand}
        shipping={preset.shipping}
        home={preset.home}
        copy={preset.copy}
        showcase={preset.showcase}
      />
    </div>
  );
}
