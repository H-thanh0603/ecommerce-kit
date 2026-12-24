import { NextResponse } from "next/server";
import { requireStaff } from "@/server/auth";
import { createRefund, executePendingRefund, listRefunds, setRefundStatus } from "@/server/refunds";
import { withTenantHandler } from "@/server/request-tenant";

async function getHandler(req: Request) {
  const admin = await requireStaff('/admin/hoan-tien');
  if (!admin) return NextResponse.json({ message: "Cần quyền admin" }, { status: 403 });
  const status = new URL(req.url).searchParams.get("status") || undefined;
  return NextResponse.json({ refunds: await listRefunds(status) });
}

async function postHandler(req: Request) {
  const admin = await requireStaff('/admin/hoan-tien');
  if (!admin) return NextResponse.json({ message: "Cần quyền admin" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const { logAudit } = await import("@/server/audit");
  const ip = req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "";
  try {
    if (body.action === "complete" || body.action === "fail") {
      const r = await setRefundStatus(String(body.id || ""), body.action === "complete" ? "completed" : "failed");
      await logAudit({
        actorId: admin.id,
        actorEmail: admin.email,
        action: `refund.${body.action}`,
        entity: "Refund",
        entityId: r.id,
        after: r.status,
        ip,
      });
      return NextResponse.json({ ok: true, status: r.status });
    }
    if (body.action === "execute") {
      const id = String(body.id || "");
      const exec = await executePendingRefund(id, admin.email);
      await logAudit({
        actorId: admin.id,
        actorEmail: admin.email,
        action: "refund.execute",
        entity: "Refund",
        entityId: id,
        after: exec,
        ip,
      });
      return NextResponse.json(exec, { status: exec.ok ? 200 : 400 });
    }
    const orderCode = String(body.orderCode || "");
    const amount = Number(body.amount || 0);
    const method = String(body.method || "bank");
    const refund = await createRefund(orderCode, amount, method, String(body.note || ""));
    await logAudit({
      actorId: admin.id,
      actorEmail: admin.email,
      action: "refund.create",
      entity: "Refund",
      entityId: refund.id,
      after: { orderCode, amount: refund.amount, method },
      ip,
    });
    // method vnpay/momo: gọi cổng hoàn tiền thật; thành công → completed, fail → failed.
    if (method === "vnpay" || method === "momo") {
      const exec = await executePendingRefund(refund.id, admin.email);
      if (exec.ok) {
        return NextResponse.json({ ok: true, message: exec.message, refund: { ...refund, status: "completed" } });
      }
      if (!exec.unknown) await setRefundStatus(refund.id, "failed");
      return NextResponse.json({ ok: false, message: exec.message, refund: { ...refund, status: exec.unknown ? "processing" : "failed" } }, { status: 400 });
    }
    return NextResponse.json({ ok: true, refund });
  } catch (e) {
    return NextResponse.json({ ok: false, message: e instanceof Error ? e.message : "Thất bại" }, { status: 400 });
  }
}

export const GET = withTenantHandler(getHandler);
export const POST = withTenantHandler(postHandler);
