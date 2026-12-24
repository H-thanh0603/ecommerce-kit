import { NextResponse } from "next/server";
import { getSession } from "@/server/auth";
import { confirmEmail, sendVerificationMail } from "@/server/email-verification";
import { clientKey, rateLimit } from "@/server/rate-limit";
import { resolveTrustedBaseUrl, withTenantHandler } from "@/server/request-tenant";

/** Gửi lại link xác minh cho tài khoản đang đăng nhập. */
async function postHandler(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ message: "Cần đăng nhập" }, { status: 401 });
  if (!(await rateLimit(clientKey(req, "verify-mail"), 3, 600_000)).ok || !(await rateLimit(`verify-mail:${session.id}`, 3, 600_000)).ok) {
    return NextResponse.json({ message: "Bạn vừa yêu cầu nhiều lần — thử lại sau 10 phút" }, { status: 429 });
  }
  if (session.emailVerified) return NextResponse.json({ ok: true, message: "Email đã được xác minh" });
  await sendVerificationMail(session, await resolveTrustedBaseUrl(req.headers.get("host")));
  return NextResponse.json({ ok: true, message: `Đã gửi link xác minh tới ${session.email}` });
}

/** Xác nhận token từ link mail. */
async function putHandler(req: Request) {
  if (!(await rateLimit(clientKey(req, "verify-confirm"), 10, 60_000)).ok) {
    return NextResponse.json({ message: "Thử lại sau" }, { status: 429 });
  }
  const body = await req.json().catch(() => ({}));
  const result = await confirmEmail(String(body?.token || ""), await getSession());
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}

export const POST = withTenantHandler(postHandler);
export const PUT = withTenantHandler(putHandler);
