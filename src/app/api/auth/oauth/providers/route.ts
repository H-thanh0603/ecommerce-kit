import { NextResponse } from "next/server";
import { listEnabledOAuthProviders } from "@/server/oauth";

/** Trả danh sách nhà cung cấp OAuth đang có khóa env — không lộ secret (SEC-002). */
export async function GET() {
  return NextResponse.json({ providers: listEnabledOAuthProviders() });
}
