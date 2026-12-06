import Link from "next/link";
import { IconChevron } from "@/components/icons";
import { SmartImage } from "@/components/ui/SmartImage";
import { money, type MoneyLocale } from "@/lib/format";
import type { PresetShowcase } from "@/presets/types";

export function VerticalShowcase({
  showcase,
  currency,
}: {
  showcase: PresetShowcase;
  currency?: MoneyLocale;
}) {
  return (
    <section className="border-y border-line bg-white py-16">
      <div className="mx-auto max-w-6xl px-4">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-medium uppercase tracking-widest text-accent">
              {showcase.eyebrow}
            </p>
            <h2 className="mt-2 font-serif text-3xl leading-tight text-primary md:text-4xl">
              {showcase.heading}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">{showcase.subheading}</p>
          </div>
          <Link
            href={showcase.ctaHref}
            className="group inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-white transition hover:opacity-95"
          >
            {showcase.ctaLabel}
            <IconChevron className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>

        {showcase.kind === "menu" && (
          <div className="grid gap-4 md:grid-cols-2">
            {showcase.items.map((item) => (
              <Link
                key={item.name}
                href={item.href}
                className="group flex items-start justify-between gap-4 rounded-2xl border border-line bg-canvas/50 p-5 transition hover:border-primary/40 hover:bg-canvas"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-serif text-lg font-medium text-ink transition-colors group-hover:text-primary">
                      {item.name}
                    </h3>
                    {item.tag && (
                      <span className="rounded-full bg-accent/15 px-2.5 py-0.5 text-[11px] font-medium text-accent">
                        {item.tag}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">{item.desc}</p>
                </div>
                <span className="shrink-0 font-serif text-lg font-medium tabular text-primary">
                  {money(item.price, currency)}
                </span>
              </Link>
            ))}
          </div>
        )}

        {showcase.kind === "treatments" && (
          <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-canvas/40">
            {showcase.items.map((item) => (
              <div
                key={item.name}
                className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-serif text-lg font-medium text-ink">{item.name}</h3>
                    <span className="rounded-full border border-line bg-white px-2.5 py-0.5 text-xs text-muted">
                      {item.duration}
                    </span>
                    {item.badge && (
                      <span className="rounded-full bg-accent/15 px-2.5 py-0.5 text-xs font-medium text-accent">
                        {item.badge}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-muted">{item.desc}</p>
                </div>
                <div className="flex shrink-0 items-center gap-4">
                  <span className="font-serif text-xl font-medium tabular text-primary">
                    {money(item.price, currency)}
                  </span>
                  <Link
                    href="/dat-lich"
                    className="rounded-full border border-primary px-4 py-1.5 text-xs font-medium text-primary transition hover:bg-primary hover:text-white"
                  >
                    Đặt lịch
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}

        {showcase.kind === "specialists" && (
          <div className="grid gap-6 md:grid-cols-3">
            {showcase.doctors.map((doc) => (
              <article
                key={doc.name}
                className="overflow-hidden rounded-2xl border border-line bg-canvas/40 shadow-sm"
              >
                <SmartImage
                  src={doc.image}
                  alt={doc.name}
                  className="aspect-[4/3] w-full"
                  sizes="(max-width: 768px) 100vw, 33vw"
                />
                <div className="p-5">
                  <p className="text-xs font-medium uppercase tracking-wider text-accent">{doc.title}</p>
                  <h3 className="mt-1 font-serif text-xl text-primary">{doc.name}</h3>
                  <p className="mt-1.5 text-sm font-medium text-ink">{doc.specialty}</p>
                  <p className="mt-1 text-xs text-muted">{doc.experience}</p>
                  <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs">
                    <span className="text-muted">{doc.schedule}</span>
                    <Link href="/dat-lich" className="font-medium text-primary hover:underline">
                      Đặt khám →
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {showcase.kind === "specs" && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {showcase.highlights.map((h) => (
              <div
                key={h.label}
                className="rounded-2xl border border-line bg-canvas/50 p-5"
              >
                <p className="text-xs uppercase tracking-wider text-muted">{h.label}</p>
                <p className="mt-2 font-serif text-3xl font-semibold tabular text-primary">{h.value}</p>
                <p className="mt-2 text-sm leading-relaxed text-muted">{h.detail}</p>
              </div>
            ))}
          </div>
        )}

        {showcase.kind === "lookbook" && (
          <div className="grid gap-5 md:grid-cols-3">
            {showcase.pillars.map((p, idx) => (
              <div key={p.title} className="rounded-2xl border border-line bg-canvas/50 p-6">
                <span className="font-serif text-2xl tabular text-accent">
                  {String(idx + 1).padStart(2, "0")}
                </span>
                <h3 className="mt-2 font-serif text-xl text-primary">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{p.detail}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
