"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export function VerifyEmail() {
  const [state, setState] = useState<{ done: boolean; ok: boolean; message: string }>({
    done: false,
    ok: false,
    message: "Đang xác minh…",
  });

  useEffect(() => {
    let alive = true;
    const token = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("token") || "";
    fetch("/api/auth/verify-email", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then(async (r) => ({ ok: r.ok, message: String((await r.json()).message) }))
      .catch(() => ({ ok: false, message: "Lỗi mạng — mở lại link để thử lại." }))
      .then((r) => {
        if (alive) setState({ done: true, ...r });
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="font-serif text-4xl text-primary">Xác minh email</h1>
      <p role="status" aria-live="polite" className="mt-4 text-sm text-muted">{state.message}</p>
      {state.done && (
        <Link
          href={state.ok ? "/tai-khoan" : "/dang-nhap"}
          className="mt-6 inline-block rounded-full bg-primary px-5 py-2.5 text-sm text-white"
        >
          {state.ok ? "Xem đơn của tôi" : "Đăng nhập"}
        </Link>
      )}
    </div>
  );
}
