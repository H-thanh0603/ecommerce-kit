import { SignJWT, jwtVerify } from "jose";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { authSecret, type SessionPayload } from "@/server/session";
import { getTenantSchema } from "@/server/tenant-context";

/**
 * Đăng ký KHÔNG chứng minh người dùng sở hữu email. Vì vậy mọi quyền suy ra từ email
 * (đơn đặt lúc chưa đăng nhập, hóa đơn, yêu cầu trả hàng) chỉ mở khi `emailVerifiedAt` có giá trị.
 */
type Owner = Pick<SessionPayload, "id" | "email" | "emailVerified">;

/** Điều kiện "đơn của tôi" — nguồn duy nhất cho danh sách đơn, trả hàng. */
export function ownOrdersWhere(s: Owner): Prisma.OrderWhereInput {
  if (!s.emailVerified) return { userId: s.id };
  return { OR: [{ userId: s.id }, { userId: null, email: { equals: s.email, mode: "insensitive" } }] };
}

/** Cùng quy tắc với `ownOrdersWhere`, cho 1 đơn đã đọc sẵn. */
export function ownsOrder(s: Owner, order: { userId: string | null; email: string }): boolean {
  if (order.userId) return order.userId === s.id;
  return Boolean(s.emailVerified) && order.email.toLowerCase() === s.email.toLowerCase();
}

const PURPOSE = "verify-email";

export async function signEmailToken(user: { id: string; email: string }) {
  return new SignJWT({ purpose: PURPOSE, uid: user.id, mail: user.email, t: getTenantSchema() })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(authSecret());
}

export async function sendVerificationMail(user: { id: string; email: string }, baseUrl: string) {
  const { mailVerifyEmail } = await import("@/server/mail");
  // Token ở fragment (#) — không lọt access log / Referer.
  await mailVerifyEmail(user.email, `${baseUrl}/xac-minh-email#token=${await signEmailToken(user)}`);
}

/**
 * Bắt buộc đang đăng nhập ĐÚNG tài khoản nhận link: kẻ xấu đăng ký bằng email nạn nhân,
 * nạn nhân lỡ bấm link thì tài khoản của kẻ xấu vẫn không được xác minh.
 */
export async function confirmEmail(token: string, session: { id: string } | null) {
  const invalid = { ok: false as const, message: "Link không hợp lệ hoặc đã hết hạn — hãy gửi lại link mới." };
  let payload;
  try {
    ({ payload } = await jwtVerify(token, authSecret()));
  } catch {
    return invalid;
  }
  if (payload.purpose !== PURPOSE || payload.t !== getTenantSchema()) return invalid;
  if (!session || session.id !== payload.uid) {
    return { ok: false as const, message: "Đăng nhập đúng tài khoản vừa đăng ký rồi mở lại link này." };
  }
  const updated = await prisma.user.updateMany({
    where: { id: session.id, email: String(payload.mail) },
    data: { emailVerifiedAt: new Date() },
  });
  if (updated.count !== 1) return invalid;
  return { ok: true as const, message: "Đã xác minh email. Đơn đặt trước đây đã có trong tài khoản." };
}
