import { notFound } from "next/navigation";
import Link from "next/link";
import { enterTenant, resolveRequestTenant } from "@/server/request-tenant";
import { requireStaff } from "@/server/auth";
import { profitReport } from "@/server/profit";
import type { ProductProfit } from "@/lib/profit";
import { money } from "@/lib/format";

const RANGES = [7, 30, 90] as const;
const TOP = 50;

const pct = (n: number) => `${(n * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
const profitOf = (p: ProductProfit) => (p.cost == null ? null : p.revenue - p.cost);

/** "+12,5% so với 30 ngày trước" — kỳ trước bằng 0 thì không có tỉ lệ. */
function change(cur: number, prev: number, days: number) {
  if (prev === 0) return `${days} ngày trước: ${money(0)}`;
  const d = (cur - prev) / Math.abs(prev);
  return `${d >= 0 ? "+" : ""}${pct(d)} so với ${days} ngày trước (${money(prev)})`;
}

export default async function AdminProfit({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  enterTenant(await resolveRequestTenant());
  if (!(await requireStaff("/admin/loi-nhuan"))) notFound();
  const sp = await searchParams;
  const days = RANGES.find((d) => String(d) === sp.days) ?? 30;
  const { orders, current, previous } = await profitReport(days);
  const missing = current.products.filter((p) => p.cost == null).sort((a, b) => b.revenue - a.revenue);
  // Lãi thấp nhất lên đầu trong nhóm lỗ; còn lại lãi cao trước.
  const ranked = [...current.products].sort((a, b) => (profitOf(b) ?? -Infinity) - (profitOf(a) ?? -Infinity));
  const losing = ranked.filter((p) => (profitOf(p) ?? 0) < 0).length;
  const coverage = current.revenue > 0 ? current.coveredRevenue / current.revenue : 1;

  const kpis = [
    { label: "Doanh thu thuần", value: money(current.revenue), sub: change(current.revenue, previous.revenue, days) },
    { label: "Giá vốn hàng bán", value: money(current.cost), sub: change(current.cost, previous.cost, days) },
    { label: "Lãi gộp", value: money(current.profit), sub: change(current.profit, previous.profit, days) },
    {
      label: "Biên lãi gộp",
      value: current.margin == null ? "—" : pct(current.margin),
      sub: previous.margin == null ? "Kỳ trước chưa có số" : `${days} ngày trước: ${pct(previous.margin)}`,
    },
  ];

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-accent">Bán hàng</p>
          <h1 className="mt-1 font-serif text-3xl text-primary">Lãi gộp</h1>
        </div>
        <nav aria-label="Kỳ báo cáo" className="flex gap-1 rounded-full border border-line bg-white p-1 text-xs">
          {RANGES.map((d) => (
            <Link
              key={d}
              href={d === 30 ? "/admin/loi-nhuan" : `/admin/loi-nhuan?days=${d}`}
              aria-current={d === days ? "page" : undefined}
              className={`rounded-full px-3 py-1 ${d === days ? "bg-primary text-white" : "text-muted hover:text-ink"}`}
            >
              {d} ngày
            </Link>
          ))}
        </nav>
      </div>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        {orders} đơn đã hoàn tất, đặt trong {days} ngày gần nhất. Doanh thu thuần = tiền hàng trừ giảm giá, điểm và tiền đã hoàn.
        Lãi gộp chưa trừ phí giao hàng, quảng cáo, mặt bằng, lương.
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-2xl border border-line bg-white p-5">
            <p className="text-xs text-muted">{k.label}</p>
            <p className="mt-2 font-serif text-3xl text-primary tabular-nums">{k.value}</p>
            <p className="mt-1 text-xs text-muted">{k.sub}</p>
          </div>
        ))}
      </div>

      {missing.length > 0 && (
        <section className="mt-6 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950" aria-labelledby="missing-cost">
          <h2 id="missing-cost" className="font-medium">
            {missing.length} sản phẩm chưa có giá vốn
          </h2>
          <p className="mt-1">
            Lãi ở trên chỉ tính trên {pct(coverage)} doanh thu đã có giá vốn. Nhập giá vốn để số đầy đủ:
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {missing.slice(0, 8).map((p) => (
              <li key={p.productId}>
                <Link href={`/admin/san-pham?edit=${p.productId}`} className="rounded-full border border-amber-400 bg-white px-3 py-1 hover:underline">
                  {p.name}
                </Link>
              </li>
            ))}
            {missing.length > 8 && <li className="py-1">và {missing.length - 8} sản phẩm khác</li>}
          </ul>
        </section>
      )}

      <div className="mt-6 overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full text-left text-sm md:min-w-[640px]">
          <caption className="px-4 py-3 text-left text-xs text-muted">
            {losing > 0 ? `${losing} sản phẩm đang bán lỗ. ` : ""}
            {ranked.length > TOP ? `Hiện ${TOP}/${ranked.length} sản phẩm lãi cao nhất.` : `${ranked.length} sản phẩm có bán trong kỳ.`}
          </caption>
          <thead className="bg-canvas text-xs text-muted">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Sản phẩm</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Doanh thu thuần</th>
              <th scope="col" className="hidden px-4 py-3 text-right font-medium md:table-cell">Giá vốn</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Lãi gộp</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Biên</th>
            </tr>
          </thead>
          <tbody>
            {ranked.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted">Chưa có đơn hoàn tất trong kỳ này.</td>
              </tr>
            )}
            {/* Hàng lỗ luôn hiện dù ngoài top */}
            {ranked
              .filter((p, i) => i < TOP || (profitOf(p) ?? 0) < 0)
              .map((p) => {
                const profit = profitOf(p);
                return (
                  <tr key={p.productId} className="border-t border-line">
                    <td className="px-4 py-3">
                      <Link href={`/admin/san-pham?edit=${p.productId}`} className="hover:underline">{p.name}</Link>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(p.revenue)}</td>
                    <td className="hidden px-4 py-3 text-right tabular-nums md:table-cell">{p.cost == null ? "Chưa nhập" : money(p.cost)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${profit != null && profit < 0 ? "font-medium text-red-700" : ""}`}>
                      {profit == null ? "—" : profit < 0 ? `Lỗ ${money(-profit)}` : money(profit)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{profit == null || p.revenue <= 0 ? "—" : pct(profit / p.revenue)}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
