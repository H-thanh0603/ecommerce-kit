import { NextResponse } from "next/server";
import { requireStaff } from "@/server/auth";
import { isFeatureOn } from "@/server/settings";
import { withTenantHandler } from "@/server/request-tenant";
import { restockPlans } from "@/server/restock";

const LEADS = [3, 7, 14, 30];

/** Chặn CSV/formula injection khi mở bằng Excel (tên SP do admin nhập). */
function cell(v: string | number) {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** GET /api/restock?lead=7 — CSV đơn đặt hàng nhà cung cấp (chỉ dòng có lượng gợi ý > 0). */
async function getHandler(req: Request) {
  if (!(await requireStaff("/admin/nhap-hang"))) return NextResponse.json({ message: "Không có quyền" }, { status: 403 });
  if (!(await isFeatureOn("restockForecast"))) return NextResponse.json({ message: "Chưa bật dự báo nhập hàng" }, { status: 404 });
  const raw = Number(new URL(req.url).searchParams.get("lead"));
  const leadDays = LEADS.includes(raw) ? raw : 7;
  const { rows } = await restockPlans({ leadDays });
  const lines = [
    ["Mã SP", "Tên", "Tồn", "Bán/ngày", "Đủ bán (ngày)", "Tồn an toàn", "Điểm đặt hàng", "Đề xuất nhập"].map(cell).join(","),
    ...rows
      .filter((r) => r.suggestQty > 0)
      .map((r) =>
        [r.slug, r.name, r.stock, r.rate, Number.isFinite(r.coverDays) ? r.coverDays : "", r.safetyStock, r.reorderPoint, r.suggestQty]
          .map(cell)
          .join(","),
      ),
  ];
  // BOM để Excel đọc đúng tiếng Việt.
  return new NextResponse(`\uFEFF${lines.join("\r\n")}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="de-xuat-nhap-hang-${leadDays}d.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

export const GET = withTenantHandler(getHandler);
