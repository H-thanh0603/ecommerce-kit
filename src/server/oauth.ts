import { createHash, randomBytes } from "crypto";
import { SignJWT, jwtVerify } from "jose";
import { safeEqual } from "@/server/crypto-util";

/**
 * Pure OAuth2 (Google + Facebook) không kéo thư viện nặng.
 * - Google: Authorization Code + PKCE (S256), bắt buộc `email_verified === true`.
 * - Facebook: Authorization Code + signed state cookie, bắt buộc có email.
 * - Tương thích multi-tenant (gắn tenantSlug vào state cookie) và session `jose` hiện có.
 */

export type OAuthProvider = "google" | "facebook";

export const OAUTH_STATE_COOKIE = "ek_oauth_state";

export function isOAuthProvider(value: string): value is OAuthProvider {
  return value === "google" || value === "facebook";
}

export function isOAuthProviderConfigured(provider: OAuthProvider): boolean {
  if (provider === "google") {
    return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  }
  return Boolean(process.env.FACEBOOK_CLIENT_ID && process.env.FACEBOOK_CLIENT_SECRET);
}

export function listEnabledOAuthProviders(): OAuthProvider[] {
  const out: OAuthProvider[] = [];
  if (isOAuthProviderConfigured("google")) out.push("google");
  if (isOAuthProviderConfigured("facebook")) out.push("facebook");
  return out;
}

/** Chỉ nhận path nội bộ bắt đầu "/" và không "//" hay "/\" — chặn open redirect. */
export function safeOAuthNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
    return "/tai-khoan";
  }
  return raw;
}

export function generatePkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function generateOAuthState(): string {
  return randomBytes(24).toString("hex");
}

function stateSecret() {
  const raw = process.env.AUTH_SECRET;
  if (!raw || raw === "dev-only-change-me" || raw === "doi-thanh-chuoi-ngau-nhien-khi-clone") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET bắt buộc trên production");
    }
  }
  return new TextEncoder().encode(raw || "dev-only-change-me");
}

export type OAuthStatePayload = {
  state: string;
  verifier: string;
  provider: OAuthProvider;
  next: string;
  tenantSlug: string;
};

export async function signOAuthState(payload: OAuthStatePayload): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(stateSecret());
}

export async function readOAuthState(token: string | undefined): Promise<OAuthStatePayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, stateSecret());
    if (
      typeof payload.state !== "string" ||
      typeof payload.verifier !== "string" ||
      typeof payload.provider !== "string" ||
      !isOAuthProvider(payload.provider) ||
      typeof payload.tenantSlug !== "string"
    ) {
      return null;
    }
    return {
      state: payload.state,
      verifier: payload.verifier,
      provider: payload.provider,
      next: safeOAuthNext(typeof payload.next === "string" ? payload.next : null),
      tenantSlug: payload.tenantSlug,
    };
  } catch {
    return null;
  }
}

export function verifyOAuthStateMatch(
  stored: OAuthStatePayload | null,
  expected: { state: string; provider: OAuthProvider; tenantSlug: string },
): boolean {
  if (!stored) return false;
  if (stored.provider !== expected.provider) return false;
  if (stored.tenantSlug !== expected.tenantSlug) return false;
  return safeEqual(stored.state, expected.state);
}

export function buildOAuthAuthorizeUrl(
  provider: OAuthProvider,
  opts: { redirectUri: string; state: string; codeChallenge: string },
): string {
  if (provider === "google") {
    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || "",
      redirect_uri: opts.redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state: opts.state,
      code_challenge: opts.codeChallenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }
  const params = new URLSearchParams({
    client_id: process.env.FACEBOOK_CLIENT_ID || "",
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: "email,public_profile",
    state: opts.state,
  });
  return `https://www.facebook.com/v20.0/dialog/oauth?${params.toString()}`;
}

export type OAuthProfile = {
  provider: OAuthProvider;
  providerId: string;
  email: string;
  name: string;
  emailVerified: boolean;
};

export async function exchangeOAuthCode(
  provider: OAuthProvider,
  opts: { code: string; redirectUri: string; codeVerifier: string },
): Promise<{ ok: true; profile: OAuthProfile } | { ok: false; error: string }> {
  if (provider === "google") {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: opts.code,
        client_id: process.env.GOOGLE_CLIENT_ID || "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
        redirect_uri: opts.redirectUri,
        grant_type: "authorization_code",
        code_verifier: opts.codeVerifier,
      }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const tokenJson = await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !tokenJson?.access_token) {
      return { ok: false, error: "oauth_token_failed" };
    }
    const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    const info = await infoRes.json().catch(() => null);
    if (!infoRes.ok || !info?.email) return { ok: false, error: "oauth_email_missing" };
    if (info.email_verified !== true) return { ok: false, error: "oauth_email_unverified" };
    return {
      ok: true,
      profile: {
        provider: "google",
        providerId: String(info.sub || ""),
        email: String(info.email).trim().toLowerCase(),
        name: String(info.name || info.email.split("@")[0]).trim().slice(0, 80),
        emailVerified: true,
      },
    };
  }

  // Facebook
  const tokenUrl = new URL("https://graph.facebook.com/v20.0/oauth/access_token");
  tokenUrl.searchParams.set("client_id", process.env.FACEBOOK_CLIENT_ID || "");
  tokenUrl.searchParams.set("client_secret", process.env.FACEBOOK_CLIENT_SECRET || "");
  tokenUrl.searchParams.set("redirect_uri", opts.redirectUri);
  tokenUrl.searchParams.set("code", opts.code);
  const tokenRes = await fetch(tokenUrl.toString(), { signal: AbortSignal.timeout(10_000) });
  const tokenJson = await tokenRes.json().catch(() => null);
  if (!tokenRes.ok || !tokenJson?.access_token) {
    return { ok: false, error: "oauth_token_failed" };
  }
  const meUrl = new URL("https://graph.facebook.com/v20.0/me");
  meUrl.searchParams.set("fields", "id,name,email");
  meUrl.searchParams.set("access_token", String(tokenJson.access_token));
  const meRes = await fetch(meUrl.toString(), { signal: AbortSignal.timeout(10_000) });
  const me = await meRes.json().catch(() => null);
  if (!meRes.ok || !me?.email) return { ok: false, error: "oauth_email_missing" };
  return {
    ok: true,
    profile: {
      provider: "facebook",
      providerId: String(me.id || ""),
      email: String(me.email).trim().toLowerCase(),
      name: String(me.name || me.email.split("@")[0]).trim().slice(0, 80),
      emailVerified: true,
    },
  };
}

export type OAuthUserRecord = {
  id: string;
  name: string;
  email: string;
  role: string;
  points: number;
  memberTier: string;
  tokenVersion: number;
  mfaEnabled: boolean;
  emailVerifiedAt: Date | null;
};

export type OAuthUserStore = {
  findByEmail: (email: string) => Promise<OAuthUserRecord | null>;
  createCustomer: (data: { name: string; email: string }) => Promise<OAuthUserRecord>;
  isMfaFeatureOn: () => Promise<boolean>;
  /** Nhà cung cấp OAuth đã chứng minh chủ email: đánh dấu xác minh + thu hồi mật khẩu/phiên cũ. */
  claimUnverified: (id: string) => Promise<OAuthUserRecord>;
};

/**
 * Pure account resolution: không cho phép OAuth vượt qua 2FA (MFA) nếu tài khoản đã bật MFA.
 */
export async function resolveOAuthUser(
  profile: OAuthProfile,
  store: OAuthUserStore,
): Promise<{ ok: true; user: OAuthUserRecord; created: boolean } | { ok: false; error: string }> {
  if (!profile.email || !profile.emailVerified) {
    return { ok: false, error: "oauth_email_unverified" };
  }
  const existing = await store.findByEmail(profile.email);
  if (existing) {
    if (existing.mfaEnabled && (await store.isMfaFeatureOn())) {
      return { ok: false, error: "oauth_mfa_required" };
    }
    // Chống chiếm tài khoản trước (pre-hijack): kẻ khác có thể đã đăng ký sẵn bằng email này và còn giữ mật khẩu.
    if (existing.role === "customer" && !existing.emailVerifiedAt) {
      return { ok: true, user: await store.claimUnverified(existing.id), created: false };
    }
    return { ok: true, user: existing, created: false };
  }
  const created = await store.createCustomer({
    name: profile.name || profile.email.split("@")[0],
    email: profile.email,
  });
  return { ok: true, user: created, created: true };
}
