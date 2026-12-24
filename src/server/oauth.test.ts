import { createHash } from "crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildOAuthAuthorizeUrl,
  generatePkce,
  readOAuthState,
  resolveOAuthUser,
  safeOAuthNext,
  signOAuthState,
  verifyOAuthStateMatch,
  type OAuthUserRecord,
  type OAuthUserStore,
} from "@/server/oauth";

describe("OAuth2 helper (Google & Facebook)", () => {
  it("generates RFC 7636 S256 PKCE verifier/challenge pairs", () => {
    const { verifier, challenge } = generatePkce();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    const expected = createHash("sha256").update(verifier).digest("base64url");
    expect(challenge).toBe(expected);
  });

  it("blocks open-redirect values in next parameter", () => {
    expect(safeOAuthNext("/thanh-toan")).toBe("/thanh-toan");
    expect(safeOAuthNext("//evil.example.com")).toBe("/tai-khoan");
    expect(safeOAuthNext("https://evil.example.com")).toBe("/tai-khoan");
    expect(safeOAuthNext("/\\evil.example.com")).toBe("/tai-khoan");
    expect(safeOAuthNext(null)).toBe("/tai-khoan");
  });

  it("signs and validates state cookie across provider and tenant boundaries", async () => {
    const token = await signOAuthState({
      state: "abc123state",
      verifier: "pkce-verifier",
      provider: "google",
      next: "/thanh-toan",
      tenantSlug: "shop_a",
    });
    const decoded = await readOAuthState(token);
    expect(decoded).toMatchObject({ provider: "google", next: "/thanh-toan", tenantSlug: "shop_a" });

    expect(
      verifyOAuthStateMatch(decoded, { state: "abc123state", provider: "google", tenantSlug: "shop_a" }),
    ).toBe(true);
    // Wrong tenant rejected
    expect(
      verifyOAuthStateMatch(decoded, { state: "abc123state", provider: "google", tenantSlug: "shop_b" }),
    ).toBe(false);
    // Wrong provider rejected
    expect(
      verifyOAuthStateMatch(decoded, { state: "abc123state", provider: "facebook", tenantSlug: "shop_a" }),
    ).toBe(false);
    // Tampered state rejected
    expect(
      verifyOAuthStateMatch(decoded, { state: "wrong", provider: "google", tenantSlug: "shop_a" }),
    ).toBe(false);
  });

  it("builds authorization URLs for Google (PKCE) and Facebook", () => {
    const g = buildOAuthAuthorizeUrl("google", {
      redirectUri: "https://shop.vn/api/auth/oauth/google/callback",
      state: "st1",
      codeChallenge: "ch1",
    });
    expect(g).toContain("https://accounts.google.com/o/oauth2/v2/auth?");
    expect(g).toContain("code_challenge=ch1");
    expect(g).toContain("code_challenge_method=S256");

    const f = buildOAuthAuthorizeUrl("facebook", {
      redirectUri: "https://shop.vn/api/auth/oauth/facebook/callback",
      state: "st2",
      codeChallenge: "ignored",
    });
    expect(f).toContain("https://www.facebook.com/v20.0/dialog/oauth?");
    expect(f).toContain("state=st2");
  });

  it("creates new customer, reuses existing user, and refuses bypassing MFA", async () => {
    const createdUser: OAuthUserRecord = {
      id: "u-new",
      name: "Lan",
      email: "lan@example.com",
      role: "customer",
      points: 0,
      memberTier: "dong",
      tokenVersion: 0,
      mfaEnabled: false,
      emailVerifiedAt: new Date(),
    };
    const mfaAdmin: OAuthUserRecord = {
      id: "u-admin",
      name: "Admin",
      email: "admin@example.com",
      role: "admin",
      points: 0,
      memberTier: "dong",
      tokenVersion: 2,
      mfaEnabled: true,
      emailVerifiedAt: null,
    };
    const createCustomer = vi.fn(async () => createdUser);
    const store: OAuthUserStore = {
      findByEmail: async (email) => (email === "admin@example.com" ? mfaAdmin : null),
      createCustomer,
      isMfaFeatureOn: async () => true,
      claimUnverified: async () => createdUser,
    };

    const rNew = await resolveOAuthUser(
      { provider: "google", providerId: "1", email: "lan@example.com", name: "Lan", emailVerified: true },
      store,
    );
    expect(rNew).toEqual({ ok: true, user: createdUser, created: true });
    expect(createCustomer).toHaveBeenCalledTimes(1);

    // MFA-enabled account must NOT bypass 2FA via OAuth
    const rMfa = await resolveOAuthUser(
      { provider: "google", providerId: "2", email: "admin@example.com", name: "Admin", emailVerified: true },
      store,
    );
    expect(rMfa).toEqual({ ok: false, error: "oauth_mfa_required" });

    // Unverified email rejected
    const rUnverified = await resolveOAuthUser(
      { provider: "google", providerId: "3", email: "x@example.com", name: "X", emailVerified: false },
      store,
    );
    expect(rUnverified).toEqual({ ok: false, error: "oauth_email_unverified" });
  });

  it("thu hồi mật khẩu cũ khi OAuth vào tài khoản khách chưa xác minh email, không đụng nhân viên", async () => {
    const base: OAuthUserRecord = {
      id: "u1", name: "Lan", email: "lan@example.com", role: "customer", points: 0,
      memberTier: "dong", tokenVersion: 0, mfaEnabled: false, emailVerifiedAt: null,
    };
    const claimUnverified = vi.fn(async () => ({ ...base, tokenVersion: 1, emailVerifiedAt: new Date() }));
    const run = (user: OAuthUserRecord) =>
      resolveOAuthUser(
        { provider: "google", providerId: "1", email: user.email, name: "Lan", emailVerified: true },
        { findByEmail: async () => user, createCustomer: async () => user, isMfaFeatureOn: async () => false, claimUnverified },
      );
    expect(await run(base)).toMatchObject({ ok: true, user: { tokenVersion: 1 } });
    expect(claimUnverified).toHaveBeenCalledTimes(1);
    await run({ ...base, emailVerifiedAt: new Date() });
    await run({ ...base, role: "cskh" });
    expect(claimUnverified).toHaveBeenCalledTimes(1);
  });
});
