import { enterTenant, resolveRequestTenant } from "@/server/request-tenant";
import { notFound } from "next/navigation";
import Link from "next/link";
import { requireStaff } from "@/server/auth";
import { isFeatureOn } from "@/server/settings";
import { restockPlans } from "@/server/restock";
import { RESTOCK_LABELS, type RestockStatus } from "@/lib/forecast";
import { money } from "@/lib/format";
import { btnGhost } from "@/components/admin/buttons";

const LEADS = [3, 7, 14, 30] as const;

const tone: Record<RestockStatus, string> = {
  out: "bg-red-100 text-red-800",
  urgent: "bg-red-100 text-red-800",
  reorder: "bg-amber-100 text-amber-900",
  ok: "bg-green-100 text-green-800",
  overstock: "bg-stone-100 text-stone-700",
  dead: "bg-stone-200 text-stone-700",
  idle: "bg-stone-100 text-stone-500",
};

const FILTERS: { key: string; label: string; match: (s: RestockStatus) => boolean }[] = [
  { key: "", label: "Cần nhập", match: (s) => s === "out" || s === "urgent" || s === "reorder" },
  { key: "vond", label: "Vốn đọng", match: (s) => s === "dead" || s === "overstock" },
  { key: "all", label: "Tất cả", match: () => true },
];

export default async function AdminRestock({
  searchParams,
}: {
  searchParams: Promise<{ lead?: string; view?: string }>;
}) {
  enterTenant(await resolveRequestTenant());
  // Lớp 2 sau proxy: trang đọc DB trực tiếp → tự chặn nhân viên ngoài vai.
  if (!(await requireStaff("/admin/nhap-hang"))) notFound();
  if (!(await isFeatureOn("restockForecast"))) notFound();
  const sp = await searchParams;
  const leadDays = LEADS.find((l) => String(l) === sp.lead) ?? 7;
  const filter = FILTERS.find((f) => f.key === (sp.view || "")) ?? FILTERS[0];
  const { rows, summary, windowDays } = await restockPlans({ leadDays });
  const shown = rows.filter((r) => filter.match(r.status));
  const href = (p: { lead?: number; view?: string }) => {
    const q = new URLSearchParams();
    const l = p.lead ?? leadDays;
    const v = p.view ?? filter.key;
    if (l !== 7) q.set("lead", String(l));
    if (v) q.set("view", v);
    const s = q.toString();
    return `/admin/nhap-hang${s ? `?${s}` : ""}`;
  };

  const kpis = [
    { label: "Cần đặt hàng", value: String(summary.needAction), sub: `${summary.out} hết · ${summary.urgent} gấp · ${summary.reorder} đến lúc đặt` },
    {
      label: "Vốn đọng",
      value: money(summary.idleValue),
      sub:
        `${summary.dead} không bán được · ${summary.overstock} tồn > 120 ngày` +
        (summary.idleUncosted ? ` · ${summary.idleUncosted} SP chưa có giá vốn, tạm tính theo giá bán` : ""),
    },
    { label: "Thời gian hàng về", value: `${leadDays} ngày`, sub: "Đổi theo nhà cung cấp của bạn" },
  ];

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <p className="text-xs uppercase tracking-[0.2em] text-accent">Kho</p>
      <h1 className="mt-1 font-serif text-3xl text-primary">Dự báo nhập hàng</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted">
        Ước tính từ {windowDays} ngày bán gần nhất (Croston–SBA, hợp với hàng bán lác đác) với mức phục vụ 95%.
        Đề xuất nhập = đủ bán trong thời gian chờ hàng + 14 ngày, cộng tồn an toàn, trừ tồn hiện có.
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-2xl border border-line bg-white p-5">
            <p className="text-xs text-muted">{k.label}</p>
            <p className="mt-2 font-serif text-3xl text-primary tabular-nums">{k.value}</p>
            <p className="mt-1 text-xs text-muted">{k.sub}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Lọc" className="flex items-center gap-1 rounded-full border border-line bg-canvas p-1 text-xs">
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={href({ view: f.key })}
              aria-current={f.key === filter.key ? "page" : undefined}
              className={`rounded-full px-3 py-1 ${f.key === filter.key ? "bg-primary font-medium text-white" : "text-muted hover:text-ink"}`}
            >
              {f.label}
            </Link>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted">Hàng về sau</span>
          {LEADS.map((l) => (
            <Link
              key={l}
              href={href({ lead: l })}
              aria-current={l === leadDays ? "true" : undefined}
              className={`rounded-full border px-3 py-1 tabular-nums ${l === leadDays ? "border-primary bg-primary text-white" : "border-line hover:border-primary"}`}
            >
              {l} ngày
            </Link>
          ))}
          <a href={`/api/restock?lead=${leadDays}`} className={btnGhost}>
            Tải CSV đặt hàng
          </a>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full text-left text-sm md:min-w-[720px]">
          <thead className="bg-canvas text-xs text-muted">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Sản phẩm</th>
              <th scope="col" className="px-4 py-3 font-medium">Trạng thái</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Tồn</th>
              <th scope="col" className="hidden px-4 py-3 text-right font-medium md:table-cell">Bán / ngày</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Đủ bán</th>
              <th scope="col" className="hidden px-4 py-3 text-right font-medium md:table-cell">Điểm đặt</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Đề xuất nhập</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted">
                  {filter.key === "" ? "Không sản phẩm nào cần nhập trong kỳ này." : "Không có sản phẩm khớp bộ lọc."}
                </td>
              </tr>
            )}
            {shown.map((r) => (
              <tr key={r.id} className="border-t border-line">
                <td className="px-4 py-3">
                  <Link href={`/admin/san-pham?edit=${r.id}`} className="hover:underline">{r.name}</Link>
                  <span className="block text-xs text-muted">{r.soldInWindow} bán / {windowDays} ngày<span className="md:hidden"> · {r.rate.toLocaleString("vi-VN")}/ngày</span></span>
                </td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${tone[r.status]}`}>{RESTOCK_LABELS[r.status]}</span>
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{r.stock}</td>
                <td className="hidden px-4 py-3 text-right tabular-nums md:table-cell">{r.rate.toLocaleString("vi-VN")}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {Number.isFinite(r.coverDays) ? `${Math.floor(r.coverDays)} ngày` : "—"}
                </td>
                <td className="hidden px-4 py-3 text-right tabular-nums md:table-cell">{r.rate > 0 ? r.reorderPoint : "—"}</td>
                <td className="px-4 py-3 text-right font-medium tabular-nums">
                  {r.suggestQty > 0 ? `+${r.suggestQty}` : r.status === "dead" || r.status === "overstock" ? (
                    <span className="text-xs font-normal text-muted">Đọng {money(r.stockValue)}</span>
                  ) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted">
        Lưu ý: ngày hết hàng không ghi nhận được cầu thật nên dự báo có thể thấp hơn thực tế; chưa tính mùa vụ / chiến dịch khuyến mãi.
      </p>
    </div>
  );
}
