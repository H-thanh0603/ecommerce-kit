import type { Metadata } from "next";
import Link from "next/link";
import { SmartImage } from "@/components/ui/SmartImage";
import { IconChevron } from "@/components/icons";
import { PRESET_LIST } from "@/presets";

export const metadata: Metadata = {
  title: "Thư viện giao diện theo ngành (Giao hàng 48h)",
  description:
    "5 giao diện bán hàng & đặt lịch dựng sẵn tối ưu SEO cho F&B, Spa, Phòng khám, Đồ công nghệ và Thời trang.",
};

export default function DemoGalleryPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-14">
      <div className="max-w-3xl">
        <p className="text-xs font-medium uppercase tracking-widest text-accent">
          Thư viện mẫu dựng sẵn · Giao nhanh 48 giờ
        </p>
        <h1 className="mt-2 font-serif text-4xl leading-tight text-primary md:text-5xl">
          5 giao diện tối ưu chuyển đổi cho ngành dễ chốt đơn
        </h1>
        <p className="mt-4 text-base leading-relaxed text-muted">
          Mỗi mẫu đi kèm bảng màu, cấu trúc landing đặc thù ngành, dữ liệu mẫu thực tế, JSON-LD chuẩn SEO và trọn bộ
          Admin + thanh toán (VietQR / PayOS / SePay / Stripe) + OAuth. Nhân bản 1 lệnh bằng{" "}
          <code className="rounded bg-line/60 px-1.5 py-0.5 text-xs text-ink">
            npm run new:project -- ten-khach --preset &lt;nganh&gt;
          </code>
          .
        </p>
      </div>

      <div className="mt-12 grid gap-8 md:grid-cols-2">
        {PRESET_LIST.map((preset) => (
          <article
            key={preset.id}
            className="flex flex-col overflow-hidden rounded-3xl border border-line bg-white shadow-sm transition hover:shadow-md"
          >
            <div className="relative">
              <SmartImage
                src={preset.home.image}
                alt={preset.home.imageAlt}
                className="aspect-[16/9] w-full"
                sizes="(max-width: 768px) 100vw, 50vw"
              />
              <div className="absolute left-4 top-4 flex items-center gap-2">
                <span className="rounded-full bg-white/95 px-3 py-1 text-xs font-medium text-ink shadow-sm">
                  {preset.industry}
                </span>
                <span className="rounded-full bg-black/70 px-2.5 py-1 font-mono text-[11px] text-white">
                  --preset {preset.id}
                </span>
              </div>
              <div className="absolute bottom-3 right-3 flex items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1.5 shadow-sm">
                {[preset.theme.primary, preset.theme.accent, preset.theme.canvas].map((hex) => (
                  <span
                    key={hex}
                    className="h-3.5 w-3.5 rounded-full border border-black/10"
                    style={{ backgroundColor: hex }}
                    title={hex}
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-1 flex-col p-6">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-serif text-2xl text-primary">{preset.name}</h2>
                <span className="text-xs text-muted">Schema: {preset.schemaType}</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-muted">{preset.summary}</p>

              <ul className="mt-4 space-y-1.5 border-t border-line pt-4 text-sm text-ink">
                {preset.pitchPoints.map((pt) => (
                  <li key={pt} className="flex items-start gap-2">
                    <span aria-hidden className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-6 flex items-center justify-between gap-3 pt-2">
                <Link
                  href={`/demo/${preset.id}`}
                  className="group inline-flex items-center gap-1.5 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-white transition hover:opacity-95"
                >
                  Xem bản live
                  <IconChevron className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
                <span className="text-xs text-muted">
                  {preset.seed.products.length} SP/gói · {preset.bookingServices.length} dịch vụ lịch
                </span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
