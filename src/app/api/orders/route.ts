import { NextResponse } from "next/server";
import { z } from "zod";
import { createOrder, listOrders } from "@/server/commerce";
import { getSession } from "@/server/auth";
import { ownOrdersWhere } from "@/server/email-verification";
import { isFeatureOn } from "@/server/settings";
import { clientKey, rateLimit } from "@/server/rate-limit";
import { withTenantHandler } from "@/server/request-tenant";
import { publicError } from "@/server/errors";
import { assessCheckoutCodRisk } from "@/server/cod-risk";
import { isValidVnMobile, normalizeVnPhone } from "@/lib/cod-risk";

const itemSchema = z.object({
  productId: z.string(),
  slug: z.string(),
  name: z.string(),
  image: z.string(),
  price: z.number(),
  quantity: z.number().int().positive(),
  variantLabel: z.string().optional(),
  skuId: z.string().optional(),
});

const checkoutSchema = z.object({
  customer: z.string().min(2),
  email: z.string().email(),
  phone: z.string().min(8),
  address: z.string().min(6),
  note: z.string().optional(),
  paymentMethod: z.string(),
  couponCode: z.string().optional(),
  giftCode: z.string().optional(),
  bundleId: z.string().optional(),
  innerCity: z.boolean().optional(),
  pointsToUse: z.number().int().min(0).max(1_000_000).optional(),
  /** Idempotency key phía client — double-POST không tạo 2 đơn. */
  clientRequestId: z.string().min(8).max(64).optional(),
  items: z.array(itemSchema).min(1),
});

/** Shop chỉ bật COD thì không chặn — khách không còn đường thanh toán khác. */
async function hasPrepaidMethod() {
  const { getEffectiveSiteConfig } = await import("@/server/settings");
  const { payments } = await getEffectiveSiteConfig();
  return Object.entries(payments).some(([k, v]) => k !== "cod" && v.enabled);
}

async function getHandler(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ orders: [] });
  const url = new URL(req.url);
  const page = Math.max(1, Number(url.searchParams.get("page") || 1) || 1);
  // Chặn unbounded list: tối đa 50 đơn/lần gọi, client đi ?page= để xem tiếp.
  const orders =
    session.role === "admin"
      ? await listOrders(undefined, { page, pageSize: 50 })
      : await listOrders({ owner: ownOrdersWhere(session) }, { page, pageSize: 50 });
  return NextResponse.json({ orders, emailVerified: Boolean(session.emailVerified) });
}

async function postHandler(req: Request) {
  if (!(await rateLimit(clientKey(req, "checkout"), 10, 60_000)).ok) {
    return NextResponse.json({ message: "Thử lại sau" }, { status: 429 });
  }
  const session = await getSession();
  if (!session && !(await isFeatureOn("guestCheckout"))) {
    return NextResponse.json({ message: "Cần đăng nhập để đặt hàng" }, { status: 401 });
  }
  const parsed = checkoutSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: "Thiếu thông tin đặt hàng" }, { status: 400 });
  }
  // Idempotency: client gửi lại cùng clientRequestId → trả đơn cũ, không tạo mới.
  const rid = parsed.data.clientRequestId;
  if (rid) {
    const { prisma } = await import("@/server/db");
    const { toOrder } = await import("@/server/map");
    const dup = await prisma.order.findUnique({ where: { clientRequestId: rid }, include: { items: true } });
    if (dup) return NextResponse.json({ order: toOrder(dup), idempotent: true });
  }
  // Lưu SĐT VN dạng chuẩn 0xxxxxxxxx — tra lịch sử khách (COD risk, CSKH) không lệch định dạng.
  const phone = isValidVnMobile(parsed.data.phone) ? normalizeVnPhone(parsed.data.phone) : parsed.data.phone.trim();
  // COD Risk Shield: đơn COD rủi ro cao phải trả trước. Không lộ lý do cho client (chống lách / dò lịch sử SĐT).
  if (parsed.data.paymentMethod === "cod" && (await isFeatureOn("codRiskGuard")) && (await hasPrepaidMethod())) {
    const risk = await assessCheckoutCodRisk({ ...parsed.data, phone, userId: session?.id });
    if (risk.level === "high") {
      return NextResponse.json(
        {
          code: "COD_PREPAY_REQUIRED",
          message: "Đơn này cần thanh toán trước. Vui lòng chọn chuyển khoản / VietQR hoặc ví điện tử — đơn vẫn được giữ nguyên.",
        },
        { status: 409 },
      );
    }
  }
  try {
    const order = await createOrder({
      ...parsed.data,
      phone,
      userId: session?.id,
      ip: req.headers.get("x-forwarded-for")?.split(",")[0] || "127.0.0.1",
    });
    return NextResponse.json({ order, payUrl: order.payUrl, needsRetry: (order as { needsRetry?: boolean }).needsRetry });
  } catch (e) {
    // Race: unique clientRequestId vừa bị POST khác thắng → trả đơn đã tạo.
    if (rid && /unique|Unique/i.test(String(e))) {
      const { prisma } = await import("@/server/db");
      const { toOrder } = await import("@/server/map");
      const dup = await prisma.order.findUnique({ where: { clientRequestId: rid }, include: { items: true } });
      if (dup) return NextResponse.json({ order: toOrder(dup), idempotent: true });
    }
    return NextResponse.json({ message: publicError(e, "Không đặt được hàng") }, { status: 400 });
  }
}

export const GET = withTenantHandler(getHandler);
export const POST = withTenantHandler(postHandler);
