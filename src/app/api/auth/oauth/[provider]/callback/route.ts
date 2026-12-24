import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { isStaffRole } from "@/lib/admin-permissions";
import { hashPassword, setSessionCookie } from "@/server/auth";
import { prisma } from "@/server/db";
import {
  exchangeOAuthCode,
  isOAuthProvider,
  isOAuthProviderConfigured,
  OAUTH_STATE_COOKIE,
  readOAuthState,
  resolveOAuthUser,
  verifyOAuthStateMatch,
} from "@/server/oauth";
import { clientKey, rateLimit } from "@/server/rate-limit";
import { resolveTrustedBaseUrl, withTenantHandler } from "@/server/request-tenant";
import { isFeatureOn } from "@/server/settings";
import { getTenantSchema } from "@/server/tenant-context";

const userSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  points: true,
  memberTier: true,
  tokenVersion: true,
  mfaEnabled: true,
  emailVerifiedAt: true,
} as const;

/** Mật khẩu ngẫu nhiên không đoán được — chỉ đăng nhập qua OAuth hoặc đặt lại mật khẩu. */
const unusablePassword = () => hashPassword(randomBytes(32).toString("hex"));

async function getHandler(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  if (!(await rateLimit(clientKey(req, "oauth-cb"), 30, 60_000)).ok) {
    return NextResponse.json({ message: "Quá nhiều yêu cầu" }, { status: 429 });
  }
  const { provider } = await params;
  const base = await resolveTrustedBaseUrl(req.headers.get("host"));
  const fail = (err: string) => NextResponse.redirect(`${base}/dang-nhap?err=${encodeURIComponent(err)}`);

  const jar = await cookies();
  const storedRaw = jar.get(OAUTH_STATE_COOKIE)?.value;
  jar.delete(OAUTH_STATE_COOKIE);

  if (!isOAuthProvider(provider) || !isOAuthProviderConfigured(provider)) {
    return fail("oauth_disabled");
  }

  const url = new URL(req.url);
  if (url.searchParams.get("error")) return fail("oauth_cancelled");
  const code = (url.searchParams.get("code") || "").trim();
  const state = (url.searchParams.get("state") || "").trim();
  if (!code || !state) return fail("oauth_invalid");

  const stored = await readOAuthState(storedRaw);
  const tenantSlug = getTenantSchema();
  if (!verifyOAuthStateMatch(stored, { state, provider, tenantSlug })) {
    return fail("oauth_state");
  }

  const redirectUri = `${base}/api/auth/oauth/${provider}/callback`;
  const exchanged = await exchangeOAuthCode(provider, {
    code,
    redirectUri,
    codeVerifier: stored!.verifier,
  });
  if (!exchanged.ok) return fail(exchanged.error);

  const resolved = await resolveOAuthUser(exchanged.profile, {
    findByEmail: (email) =>
      prisma.user.findUnique({
        where: { email },
        select: userSelect,
      }),
    createCustomer: async ({ name, email }) => {
      return prisma.user.create({
        data: { name, email, passwordHash: await unusablePassword(), role: "customer", emailVerifiedAt: new Date() },
        select: userSelect,
      });
    },
    claimUnverified: async (id) =>
      prisma.user.update({
        where: { id },
        data: { passwordHash: await unusablePassword(), tokenVersion: { increment: 1 }, emailVerifiedAt: new Date() },
        select: userSelect,
      }),
    isMfaFeatureOn: () => isFeatureOn("mfa"),
  });

  if (!resolved.ok) return fail(resolved.error);

  const u = resolved.user;
  const role = u.role === "admin" || isStaffRole(u.role) ? u.role : "customer";
  await setSessionCookie({
    id: u.id,
    name: u.name,
    email: u.email,
    role: role as "customer" | "admin" | "kho" | "cskh" | "marketing",
    points: u.points,
    memberTier: u.memberTier,
    tokenVersion: u.tokenVersion,
    tenantSlug,
  });

  const dest = role === "admin" ? "/admin" : stored!.next;
  return NextResponse.redirect(`${base}${dest}`);
}

export const GET = withTenantHandler(getHandler);
