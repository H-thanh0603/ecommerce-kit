import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Đặt lịch",
  description: "Chọn dịch vụ, ngày và giờ phù hợp. Đặt lịch trực tuyến, không cần gọi điện.",
  alternates: { canonical: "/dat-lich" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
