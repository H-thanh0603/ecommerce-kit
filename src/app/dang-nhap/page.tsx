"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { fieldErrors, registerFormSchema } from "@/lib/validators";

const OAUTH_ERROR_LABELS: Record<string, string> = {
  oauth_disabled: "Đăng nhập mạng xã hội chưa được bật trên cửa hàng này.",
  oauth_cancelled: "Bạn đã huỷ đăng nhập.",
  oauth_state: "Phiên đăng nhập đã hết hạn, vui lòng thử lại.",
  oauth_token_failed: "Không kết nối được nhà cung cấp đăng nhập, thử lại sau.",
  oauth_email_missing: "Tài khoản không chia sẻ email — vui lòng dùng đăng nhập email.",
  oauth_email_unverified: "Email chưa được xác thực tại nhà cung cấp.",
  oauth_mfa_required: "Tài khoản đã bật xác thực 2 lớp (MFA) — vui lòng đăng nhập bằng email & mật khẩu.",
  oauth_invalid: "Phản hồi đăng nhập không hợp lệ.",
};

/** Chỉ nhận path nội bộ bắt đầu "/" và không "//" — chặn open-redirect qua ?next=//evil. */
function safeNext(raw: string | null): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return null;
  return raw;
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-md px-4 py-16" />}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const { login, register } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = safeNext(searchParams.get("next"));
  const oauthErrKey = searchParams.get("err");
  const oauthErrMessage = oauthErrKey ? OAUTH_ERROR_LABELS[oauthErrKey] || "" : "";
  const [mode, setMode] = useState<"login" | "register">("login");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [oauthProviders, setOauthProviders] = useState<Array<"google" | "facebook">>([]);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/oauth/providers")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && Array.isArray(d?.providers)) setOauthProviders(d.providers);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      const data = new FormData(e.currentTarget);
      const email = String(data.get("email") || "");
      const password = String(data.get("password") || "");
      const name = String(data.get("name") || "");
      if (mode === "register") {
        const check = registerFormSchema.safeParse({ name, email, password });
        if (!check.success) {
          return setMessage(Object.values(fieldErrors(check.error))[0] || "Kiểm tra lại thông tin");
        }
      }
      const res =
        mode === "login"
          ? await login(email, password, mfaRequired ? mfaCode : undefined)
          : await register(name, email, password);
      setMessage(res.message);
      if (res.ok) {
        // Admin đi thẳng /admin — phát hiện theo session trả về, không lộ email trên UI.
        // User thường quay về trang bị chặn trước đó (?next=) nếu có.
        if (res.user?.role === "admin") {
          router.push("/admin");
        } else if (nextPath) {
          router.push(nextPath);
        } else {
          router.push("/tai-khoan");
        }
      } else if ("mfaRequired" in res && res.mfaRequired) {
        setMfaRequired(true);
      }
    } catch {
      setMessage("Lỗi mạng — thử lại sau");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <h1 className="font-serif text-4xl text-primary">
        {mode === "login" ? "Đăng nhập" : "Tạo tài khoản"}
      </h1>
      <form onSubmit={onSubmit} className="mt-8 space-y-3 rounded-2xl border border-line bg-white p-5">
        {mode === "register" && (
          <div>
            <label htmlFor="lg-name" className="sr-only">Họ tên</label>
            <input id="lg-name" name="name" required autoComplete="name" placeholder="Họ tên" className="w-full rounded-xl border border-line px-3 py-2.5 text-sm" />
          </div>
        )}
        <div>
          <label htmlFor="lg-email" className="sr-only">Email</label>
          <input id="lg-email" name="email" type="email" required autoComplete="email" placeholder="Email" className="w-full rounded-xl border border-line px-3 py-2.5 text-sm" />
        </div>
        <div>
          <label htmlFor="lg-pass" className="sr-only">Mật khẩu</label>
          <input id="lg-pass" name="password" type="password" required autoComplete={mode === "login" ? "current-password" : "new-password"} placeholder="Mật khẩu" className="w-full rounded-xl border border-line px-3 py-2.5 text-sm" />
        </div>
        {mfaRequired && (
          <div>
            <label htmlFor="lg-mfa" className="sr-only">Mã TOTP hoặc recovery</label>
            <input
              id="lg-mfa"
              name="mfaCode"
              required
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value)}
              autoComplete="one-time-code"
              placeholder="Mã 2 lớp (TOTP / recovery)"
              className="w-full rounded-xl border border-line px-3 py-2.5 text-sm"
            />
          </div>
        )}
        <button disabled={pending} className="w-full rounded-full bg-primary py-3 text-sm text-white disabled:opacity-60">
          {pending ? "Đang xử lý…" : mode === "login" ? "Đăng nhập" : "Đăng ký"}
        </button>
        <p role="status" aria-live="polite" className="text-sm text-muted">
          {message || oauthErrMessage}
        </p>
        {oauthProviders.length > 0 && (
          <div className="border-t border-line pt-4">
            <p className="mb-3 text-center text-xs text-muted">Hoặc tiếp tục nhanh bằng</p>
            <div className="grid gap-2">
              {oauthProviders.map((provider) => {
                const href = `/api/auth/oauth/${provider}${nextPath ? `?next=${encodeURIComponent(nextPath)}` : ""}`;
                return (
                  <a
                    key={provider}
                    href={href}
                    className="flex w-full items-center justify-center gap-2 rounded-full border border-line bg-canvas/50 py-2.5 text-sm font-medium text-ink transition hover:border-primary/40 hover:bg-canvas"
                  >
                    {provider === "google" ? "Tiếp tục với Google" : "Tiếp tục với Facebook"}
                  </a>
                );
              })}
            </div>
          </div>
        )}
      </form>
      <button
        className="mt-4 text-sm text-muted underline"
        onClick={() => setMode(mode === "login" ? "register" : "login")}
      >
        {mode === "login" ? "Chưa có tài khoản? Đăng ký" : "Đã có tài khoản? Đăng nhập"}
      </button>
      {mode === "login" && (
        <Link href="/quen-mat-khau" className="mt-3 block text-sm text-muted underline">
          Quên mật khẩu
        </Link>
      )}
    </div>
  );
}
