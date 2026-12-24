import type { Metadata } from "next";

export const metadata: Metadata = { title: "Đặt lại mật khẩu", robots: { index: false } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
