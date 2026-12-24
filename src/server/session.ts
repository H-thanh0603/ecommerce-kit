import { SignJWT, jwtVerify } from "jose";
import type { UserSession } from "@/types";
import { isStaffRole } from "@/lib/admin-permissions";

export const SESSION_COOKIE = "ek_session";

export type SessionPayload = UserSession & {
  id: string;
  tokenVersion?: number;
  tenantSlug?: string;
  /** Chỉ có khi đọc qua getSession() (đối chiếu DB) — không nằm trong JWT. */
  emailVerified?: boolean;
};

export function authSecret() {
  const raw = process.env.AUTH_SECRET;
  if (!raw || raw === "dev-only-change-me" || raw === "doi-thanh-chuoi-ngau-nhien-khi-clone") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET bắt buộc trên production");
    }
  }
  return new TextEncoder().encode(raw || "dev-only-change-me");
}

export async function signSession(user: SessionPayload) {
  return new SignJWT({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    tv: user.tokenVersion ?? 0,
    ...(user.tenantSlug ? { t: user.tenantSlug } : {}),
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("14d")
    .sign(authSecret());
}

export async function readSessionToken(token: string | undefined): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, authSecret());
    if (!payload.email || !payload.role || !payload.id) return null;
    return {
      id: String(payload.id),
      name: String(payload.name || ""),
      email: String(payload.email),
      role: typeof payload.role === "string" && (payload.role === "admin" || isStaffRole(payload.role))
        ? payload.role
        : "customer",
      tokenVersion: Number(payload.tv || 0),
      tenantSlug: payload.t ? String(payload.t) : undefined,
    };
  } catch {
    return null;
  }
}

/** Session hợp lệ với tenant hiện tại? Token cũ thiếu claim tenant → từ chối
 *  (fail-closed: đề phòng token từ schema khác bị tái sử dụng; user chỉ cần đăng nhập lại). */
export function sessionMatchesTenant(s: SessionPayload, currentSlug: string): boolean {
  if (!s.tenantSlug) return false;
  return s.tenantSlug === currentSlug;
}
