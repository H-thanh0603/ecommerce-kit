import type { Metadata } from "next";
import { VerifyEmail } from "@/components/account/VerifyEmail";

export const metadata: Metadata = { title: "Xác minh email", robots: { index: false } };

export default function VerifyEmailPage() {
  return <VerifyEmail />;
}
