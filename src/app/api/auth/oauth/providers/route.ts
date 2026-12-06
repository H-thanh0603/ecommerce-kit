import { NextResponse } from "next/server";
import { listEnabledOAuthProviders } from "@/server/oauth";
import { withTenantHandler } from "@/server/request-tenant";

/** Trả danh sách nhà cung cấp OAuth đang có khóa env — không lộ secret (SEC-002). */
async function getHandler() {
  return NextResponse.json({ providers: listEnabledOAuthProviders() });
}

export const GET = withTenantHandler(getHandler);
