import type { Metadata } from "next";

export const metadata: Metadata = { title: "Đăng nhập", robots: { index: false } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
