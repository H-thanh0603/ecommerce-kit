import { notFound } from "next/navigation";
import { enterTenant, resolveRequestTenant } from "@/server/request-tenant";
import { canViewInvoice, getInvoiceByNumber } from "@/server/invoice";
import { getSession } from "@/server/auth";
import { getEffectiveSiteConfig } from "@/server/settings";
import { money, qtyLabel } from "@/lib/format";
import { lineAmount } from "@/types";
import { siteConfig } from "@/config/site";

export const metadata = { title: "Hóa đơn", robots: { index: false } };

export default async function InvoicePrint({ params }: { params: Promise<{ number: string }> }) {
  enterTenant(await resolveRequestTenant());
  const { number } = await params;
  const data = await getInvoiceByNumber(decodeURIComponent(number));
  if (!data) notFound();
  const session = await getSession();
  if (!canViewInvoice(session, data.owner)) notFound();
  const site = await getEffectiveSiteConfig().catch(() => null);
  const cur = site?.currency ?? siteConfig.currency;
  const brand = site?.brand ?? siteConfig.brand;
  const { invoice, order } = data;
  return (
    <div className="mx-auto max-w-2xl bg-white px-8 py-10 text-sm print:p-0">
      <p className="text-xs uppercase tracking-widest text-muted">Hóa đơn</p>
      <h1 className="font-serif text-3xl text-primary">{invoice.number}</h1>
      <p className="mt-2">{brand.name} · {brand.address}</p>
      <p className="mt-4">Khách: {invoice.buyerName} {invoice.buyerTax ? `· MST ${invoice.buyerTax}` : ""}</p>
      {invoice.buyerAddress && <p>Địa chỉ: {invoice.buyerAddress}</p>}
      <p>Đơn {order.code} · {order.createdAt}</p>
      <ul className="mt-6 space-y-1">
        {order.items.map((i) => (
          <li key={i.productId + i.variantLabel} className="flex justify-between">
            <span>{i.name}{i.variantLabel ? ` (${i.variantLabel})` : ""} {qtyLabel(i.quantity, i.unit)}</span>
            <span className="tabular-nums">{money(lineAmount(i.price, i.quantity, i.unit), cur)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-muted">Tiền hàng (chưa VAT) {money(order.total - invoice.vatAmount, cur)}</p>
      <p className="text-muted">VAT {invoice.taxRate}% {money(invoice.vatAmount, cur)}</p>
      <p className="mt-1 font-medium">Tổng {money(order.total, cur)}</p>
      <p className="mt-8 text-xs text-muted print:hidden">Ctrl+P / Cmd+P để in.</p>
    </div>
  );
}
