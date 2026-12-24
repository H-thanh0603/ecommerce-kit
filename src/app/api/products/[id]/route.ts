import { NextResponse } from "next/server";
import { requireAdmin } from "@/server/auth";
import { deleteProduct, setProductPublished, upsertProduct } from "@/server/commerce";
import { withTenantHandler } from "@/server/request-tenant";
import { withCosts } from "@/server/profit";
import { publicError } from "@/server/errors";
import { parseProductBody } from "@/server/product-input";

async function patchHandler(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ message: "Cần quyền admin" }, { status: 401 });
  const { id } = await params;
  try {
    const product = await upsertProduct({ ...parseProductBody(await req.json().catch(() => null)), id });
    const { logAudit } = await import("@/server/audit");
    await logAudit({
      actorId: admin.id,
      actorEmail: admin.email,
      action: "product.update",
      entity: "Product",
      entityId: id,
      after: { slug: product.slug, price: product.price, stock: product.stock },
    });
    return NextResponse.json({ product: (await withCosts([product]))[0] });
  } catch (e) {
    return NextResponse.json({ message: publicError(e) }, { status: 400 });
  }
}

async function deleteHandler(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ message: "Cần quyền admin" }, { status: 401 });
  const { id } = await params;
  const result = await deleteProduct(id);
  const { logAudit } = await import("@/server/audit");
  await logAudit({
    actorId: admin.id,
    actorEmail: admin.email,
    action: "product.delete",
    entity: "Product",
    entityId: id,
  });
  return NextResponse.json(result);
}

async function putHandler(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ message: "Cần quyền admin" }, { status: 401 });
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  if (typeof body.published === "boolean") {
    await setProductPublished(id, body.published);
    const { logAudit } = await import("@/server/audit");
    await logAudit({
      actorId: admin.id,
      actorEmail: admin.email,
      action: "product.published",
      entity: "Product",
      entityId: id,
      after: body.published,
    });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ message: "Không có thay đổi" }, { status: 400 });
}

export const PATCH = withTenantHandler(patchHandler);
export const DELETE = withTenantHandler(deleteHandler);
export const PUT = withTenantHandler(putHandler);
