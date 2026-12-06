import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  buildOAuthAuthorizeUrl,
  generateOAuthState,
  generatePkce,
  isOAuthProvider,
  isOAuthProviderConfigured,
  OAUTH_STATE_COOKIE,
  safeOAuthNext,
  signOAuthState,
} from "@/server/oauth";
import { clientKey, rateLimit } from "@/server/rate-limit";
import { resolveTrustedBaseUrl, withTenantHandler } from "@/server/request-tenant";
import { getTenantSchema } from "@/server/tenant-context";

async function getHandler(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  if (!(await rateLimit(clientKey(req, "oauth"), 30, 60_000)).ok) {
    return NextResponse.json({ message: "Quá nhiều yêu cầu đăng nhập" }, { status: 429 });
  }
  const { provider } = await params;
  const base = await resolveTrustedBaseUrl(req.headers.get("host"));
  if (!isOAuthProvider(provider) || !isOAuthProviderConfigured(provider)) {
    return NextResponse.redirect(`${base}/dang-nhap?err=oauth_disabled`);
  }

  const url = new URL(req.url);
  const next = safeOAuthNext(url.searchParams.get("next"));
  const state = generateOAuthState();
  const { verifier, challenge } = generatePkce();
  const token = await signOAuthState({
    state,
    verifier,
    provider,
    next,
    tenantSlug: getTenantSchema(),
  });

  const jar = await cookies();
  jar.set(OAUTH_STATE_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 10,
  });

  const redirectUri = `${base}/api/auth/oauth/${provider}/callback`;
  const authorizeUrl = buildOAuthAuthorizeUrl(provider, {
    redirectUri,
    state,
    codeChallenge: challenge,
  });
  return NextResponse.redirect(authorizeUrl);
}

export const GET = withTenantHandler(getHandler);
