import { enterTenant, resolveRequestTenant } from "@/server/request-tenant";
import { redirect } from "next/navigation";
import { requireStaff } from "@/server/auth";
import { isStaffRole, staffLanding } from "@/lib/admin-permissions";
import Link from "next/link";
import { listOrders, shopStats } from "@/server/commerce";
import { money } from "@/lib/format";
import { RevenueChart, TopProductsChart } from "@/components/admin/AdminCharts";
import { CodRiskBadge } from "@/components/admin/CodRisk";
import { codConfirmQueue } from "@/server/cod-risk";
import { restockPlans } from "@/server/restock";
import { LOW_STOCK_THRESHOLD } from "@/server/shop-stats";
import { RESTOCK_LABELS } from "@/lib/forecast";
import { ORDER_STATUS_LABELS } from "@/types";
import { isFeatureOn } from "@/server/settings";

const statusLabel: Record<string, string> = ORDER_STATUS_LABELS;

export default async function AdminHome({
  searchParams,
}: {
  searchParams?: Promise<{ days?: string }>;
}) {
  enterTenant(await resolveRequestTenant());
  // Dashboard chứa KPI doanh thu — chỉ admin; nhân viên về đúng trang của vai mình.
  const session = await requireStaff();
  if (session && isStaffRole(session.role)) redirect(staffLanding(session.role));
  const sp = (await searchParams) ?? {};
  const rangeDays = sp.days === "30" ? 30 : sp.days === "90" ? 90 : 7;
  // Dashboard chỉ hiển thị 8 đơn mới — không kéo toàn bộ bảng Order.
  const [stats, orders, riskOn, forecastOn] = await Promise.all([
    shopStats(rangeDays),
    listOrders(undefined, { pageSize: 8 }),
    isFeatureOn("codRisk"),
    isFeatureOn("restockForecast"),
  ]);
  const [codQueue, restock] = await Promise.all([
    riskOn ? codConfirmQueue(6) : null,
    forecastOn ? restockPlans() : null,
  ]);
  const restockTop = restock ? restock.rows.filter((r) => r.suggestQty > 0).slice(0, 8) : [];
  const pending = stats.byStatus.find((s) => s.status === "pending")?.count ?? 0;
  const tasks = [
    {
      label: "Chờ xác nhận",
      value: String(pending),
      hint: "Đơn mới, chưa xác nhận",
      href: "/admin/don-hang?status=pending",
    },
    {
      label: "Đang xử lý",
      value: String(stats.ordersOpen),
      hint: "Chờ xác nhận, đã xác nhận, đang giao, đang hoàn",
      href: "/admin/don-hang",
    },
    restock
      ? {
          label: "Cần nhập hàng",
          value: String(restock.summary.needAction),
          hint: `${restock.summary.out} hết · ${restock.summary.urgent} sắp hết trong 7 ngày`,
          href: "/admin/nhap-hang",
        }
      : {
          label: "Tồn thấp",
          value: String(stats.lowStock),
          hint: `Sản phẩm đang bán còn ≤ ${LOW_STOCK_THRESHOLD}`,
          href: "#can-nhap",
        },
    {
      label: "Hộp thư",
      value: String(stats.leadCount),
      hint: "Liên hệ từ khách",
      href: "/admin/lien-he",
    },
  ];
  const revenue = [
    { label: "Thực thu", value: money(stats.revenueCollected), sub: "Đơn đã hoàn tất" },
    { label: "Ghi nhận", value: money(stats.revenue), sub: "Mọi đơn trừ đơn đã huỷ / hoàn hàng" },
    {
      label: "Hôm nay",
      value: money(stats.revenueToday),
      sub: `${stats.ordersToday} đơn · Hôm qua ${money(stats.revenueYesterday)}`,
    },
    {
      label: "Tháng này",
      value: money(stats.revenueMonth),
      sub: `Tháng trước ${money(stats.revenuePrevMonth)}`,
    },
  ];
  const attention = [
    { label: "Hoàn tiền chờ", value: stats.refundsPending, href: "/admin/hoan-tien" },
    { label: "Trả hàng chờ", value: stats.returnsPending, href: "/admin/tra-hang" },
    { label: "Đánh giá chờ duyệt", value: stats.reviewsPending, href: "/admin/danh-gia" },
  ].filter((a) => a.value > 0);

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <p className="text-xs uppercase tracking-[0.2em] text-accent">Tổng quan</p>
      <h1 className="mt-1 font-serif text-4xl text-primary">Việc cần làm</h1>

      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tasks.map((c) => (
          <Link key={c.label} href={c.href} className="rounded-2xl border border-line bg-white p-5 hover:border-primary">
            <p className="text-xs text-muted">{c.label}</p>
            <p className="mt-2 font-serif text-3xl text-primary">{c.value}</p>
            <p className="mt-1 text-xs text-muted">{c.hint}</p>
          </Link>
        ))}
      </div>

      {codQueue && (
        <section className="mt-8 rounded-2xl border border-line bg-white p-5" aria-labelledby="cod-queue">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 id="cod-queue" className="font-medium">Gọi xác nhận trước khi giao (COD)</h2>
              <p className="text-xs text-muted">
                {codQueue.flagged > 0
                  ? `${codQueue.flagged}/${codQueue.scanned} đơn COD đang mở có dấu hiệu bom hàng · tổn thất kỳ vọng ${money(codQueue.expectedLoss)}`
                  : `${codQueue.scanned} đơn COD đang mở — không đơn nào có dấu hiệu bất thường`}
              </p>
            </div>
            <Link href="/admin/don-hang?status=pending" className="text-sm text-primary underline">
              Mở danh sách
            </Link>
          </div>
          {codQueue.items.length > 0 && (
            <ul className="mt-3 divide-y divide-line text-sm">
              {codQueue.items.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Link href={`/admin/don-hang?order=${o.id}`} className="min-w-0 hover:underline">
                    <span className="font-medium">{o.code}</span> · {o.customer}
                    <span className="block truncate text-xs text-muted">
                      {o.risk.reasons.find((r) => r.weight > 0)?.label ?? o.risk.action}
                    </span>
                  </Link>
                  <span className="flex items-center gap-3">
                    <span className="tabular-nums text-muted">{money(o.total)}</span>
                    <CodRiskBadge risk={o.risk} />
                    <a href={`tel:${o.phone.replace(/[^\d+]/g, "")}`} className="rounded-full border border-line px-3 py-1 text-xs hover:border-primary">
                      Gọi
                    </a>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <h2 className="mt-10 font-medium">Doanh thu</h2>
      <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {revenue.map((c) => (
          <div key={c.label} className="rounded-2xl border border-line bg-white p-5">
            <p className="text-xs text-muted">{c.label}</p>
            <p className="mt-2 font-serif text-3xl text-primary">{c.value}</p>
            <p className="mt-1 text-xs text-muted">{c.sub}</p>
          </div>
        ))}
      </div>

      <section className="mt-10 rounded-2xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-medium">Doanh thu ghi nhận · {rangeDays} ngày gần đây</h2>
            <p className="text-xs text-muted">Đơn vị: VND · Trục bắt đầu từ 0</p>
          </div>
          <div className="flex items-center gap-1 rounded-full border border-line bg-canvas p-1 text-xs">
            {([7, 30, 90] as const).map((d) => (
              <Link
                key={d}
                href={d === 7 ? "/admin" : `/admin?days=${d}`}
                className={`rounded-full px-3 py-1 transition ${
                  rangeDays === d ? "bg-primary font-medium text-white" : "text-muted hover:text-ink"
                }`}
              >
                {d} ngày
              </Link>
            ))}
          </div>
        </div>
        <div className="mt-4">
          <RevenueChart days={stats.days} />
        </div>
      </section>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-line bg-white p-5">
          <h2 className="font-medium">Theo trạng thái</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {stats.byStatus.map((s) => (
              <li key={s.status} className="flex justify-between">
                <Link href={`/admin/don-hang?status=${s.status}`} className="underline">
                  {statusLabel[s.status] || s.status} ({s.count})
                </Link>
                <span className="tabular-nums">{money(s.total)}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="rounded-2xl border border-line bg-white p-5">
          <h2 className="font-medium">Bán chạy (theo số lượng bán)</h2>
          <div className="mt-3">
            <TopProductsChart products={stats.topProducts} />
          </div>
          <ul className="mt-3 space-y-1.5 border-t border-line pt-3 text-xs">
            {stats.topProducts.map((p) => (
              <li key={p.id} className="flex justify-between">
                <Link href={`/admin/san-pham?edit=${p.id}`} className="hover:underline">
                  {p.name}
                </Link>
                <span className="text-muted tabular-nums">{p.sold} bán</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section id="can-nhap" className="mt-6 rounded-2xl border border-line bg-white p-5">
        <h2 className="font-medium">Cần chú ý</h2>
        {attention.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2 text-sm">
            {attention.map((a) => (
              <li key={a.label}>
                <Link
                  href={a.href}
                  className="inline-block rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-accent hover:border-accent"
                >
                  {a.label}: {a.value}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <h3 className="mt-4 text-sm text-muted">
          Cần nhập hàng{" "}
          {restock && (
            <Link href="/admin/nhap-hang" className="text-primary underline">
              Xem dự báo
            </Link>
          )}
        </h3>
        {restock ? (
          restockTop.length === 0 ? (
            <p className="mt-3 text-sm text-muted">Tồn kho đủ bán qua thời gian chờ hàng về.</p>
          ) : (
            <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              {restockTop.map((p) => (
                <li key={p.id} className="flex justify-between gap-2 rounded-xl bg-canvas px-3 py-2">
                  <Link href={`/admin/san-pham?edit=${p.id}`} className="min-w-0 truncate">{p.name}</Link>
                  <span className="shrink-0 text-accent tabular-nums">
                    {RESTOCK_LABELS[p.status]} · +{p.suggestQty}
                  </span>
                </li>
              ))}
            </ul>
          )
        ) : stats.lowProducts.length === 0 ? (
          <p className="mt-3 text-sm text-muted">Không có sản phẩm nào dưới ngưỡng.</p>
        ) : (
          <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            {stats.lowProducts.map((p) => (
              <li key={`${p.id}:${p.label}`} className="flex justify-between gap-3 rounded-xl bg-canvas px-3 py-2">
                <Link href={`/admin/san-pham?edit=${p.id}`}>{p.name}{p.label && ` (${p.label})`}</Link>
                <span className="shrink-0 tabular-nums text-accent">còn {p.stock}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="mt-10 flex items-baseline justify-between gap-3">
        <h2 className="font-medium">Đơn mới</h2>
        <Link href="/admin/don-hang" className="text-sm text-primary underline">
          Xem tất cả
        </Link>
      </div>
      <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-canvas text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Mã</th>
              <th className="px-4 py-3 font-medium">Khách</th>
              <th className="px-4 py-3 text-right font-medium">Tổng</th>
              <th className="px-4 py-3 font-medium">Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            {orders.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-muted">
                  Chưa có đơn.
                </td>
              </tr>
            )}
            {orders.slice(0, 8).map((o) => (
              <tr key={o.id} className="border-t border-line">
                <td className="px-4 py-3">
                  <Link href={`/admin/don-hang?q=${o.code}`} className="hover:underline">
                    {o.code}
                  </Link>
                </td>
                <td className="px-4 py-3">{o.customer}</td>
                <td className="px-4 py-3 text-right tabular-nums">{money(o.total)}</td>
                <td className="px-4 py-3">{statusLabel[o.status] || o.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
