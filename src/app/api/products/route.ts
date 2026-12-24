import { NextResponse } from "next/server";
import { listProducts } from "@/server/commerce";
import { requireAdmin } from "@/server/auth";
import { upsertProduct } from "@/server/commerce";
import { withTenantHandler } from "@/server/request-tenant";
import { withCosts } from "@/server/profit";
import { publicError } from "@/server/errors";
import { parseProductBody } from "@/server/product-input";

async function getHandler(req: Request) {
  const { clientKey, rateLimit } = await import("@/server/rate-limit");
  if (!(await rateLimit(clientKey(req, "products"), 120, 60_000)).ok) {
    return NextResponse.json({ message: "Thử lại sau" }, { status: 429 });
  }
  const url = new URL(req.url);
  const ids = url.searchParams.get("ids");
  const result = await listProducts({
    q: url.searchParams.get("q") || undefined,
    cat: url.searchParams.get("cat") || undefined,
    sort: url.searchParams.get("sort") || undefined,
    ids: ids ? ids.split(",").filter(Boolean) : undefined,
    page: Number(url.searchParams.get("page") || 1),
    pageSize: Number(url.searchParams.get("pageSize") || 24),
  });
  return NextResponse.json({ products: result.items, total: result.total, page: result.page, pages: result.pages });
}

async function postHandler(req: Request) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ message: "Cần quyền admin" }, { status: 401 });
  try {
    const product = await upsertProduct(parseProductBody(await req.json().catch(() => null)));
    const { logAudit } = await import("@/server/audit");
    await logAudit({
      actorId: admin.id,
      actorEmail: admin.email,
      action: "product.upsert",
      entity: "Product",
      entityId: product.id,
      after: { slug: product.slug, price: product.price, stock: product.stock, published: product.published },
      ip: req.headers.get("x-real-ip") || "",
    });
    return NextResponse.json({ product: (await withCosts([product]))[0] });
  } catch (e) {
    return NextResponse.json({ message: publicError(e) }, { status: 400 });
  }
}

export const GET = withTenantHandler(getHandler);
export const POST = withTenantHandler(postHandler);
