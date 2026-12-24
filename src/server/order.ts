import { prisma } from "@/server/db";
import { siteConfig } from "@/config/site";
import { toOrder } from "@/server/map";
import { processPayment } from "@/server/payments";
import { onOrderCreated, onOrderStatusChanged } from "@/server/events";
import { assertCouponTx } from "@/server/coupon";
import { consumeGiftTx } from "@/server/giftcard";
import { openRefundTx } from "@/server/refunds";
import { quoteOrder } from "@/server/pricing";
import { isFeatureOn } from "@/server/settings";
import { defaultWarehouse } from "@/server/warehouse";
import { grantOrderPointsTx, spendPointsTx } from "@/server/membership";
import { productInclude } from "@/server/product-include";
import { ORDER_TRANSITIONS, type CartItem, type OrderStatus } from "@/types";
import { randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";

type OrderFilter = {
  /** Giới hạn theo chủ đơn — dựng bằng `ownOrdersWhere(session)`. */
  owner?: Prisma.OrderWhereInput;
  status?: string;
  q?: string;
};

function orderWhere(filter?: OrderFilter) {
  const and: Prisma.OrderWhereInput[] = [];
  if (filter?.status) and.push({ status: filter.status });
  if (filter?.owner) and.push(filter.owner);
  if (filter?.q) {
    const q = filter.q.trim();
    and.push({
      OR: [
        { code: { contains: q } },
        { customer: { contains: q } },
        { email: { contains: q } },
        { phone: { contains: q } },
      ],
    });
  }
  return and.length ? { AND: and } : undefined;
}

export async function listOrders(
  filter?: OrderFilter,
  opts?: { page?: number; pageSize?: number },
) {
  const paged = opts?.page != null || opts?.pageSize != null;
  const page = Math.max(1, Math.floor(opts?.page ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Math.floor(opts?.pageSize ?? 20) || 20));
  const rows = await prisma.order.findMany({
    where: orderWhere(filter),
    include: { items: true },
    orderBy: { createdAt: "desc" },
    ...(paged ? { skip: (page - 1) * pageSize, take: pageSize } : {}),
  });
  return rows.map(toOrder);
}

/** Tổng số đơn khớp filter — dùng cùng opts phân trang của listOrders. */
export async function countOrders(filter?: OrderFilter) {
  return prisma.order.count({ where: orderWhere(filter) });
}

export async function getOrderByCode(code: string) {
  const row = await prisma.order.findUnique({ where: { code }, include: { items: true } });
  return row ? toOrder(row) : null;
}

/** Chi tiết 1 đơn theo id — dùng cho side panel admin (?order=<id>). */
export async function getOrderById(id: string) {
  const row = await prisma.order.findUnique({ where: { id }, include: { items: true } });
  return row ? toOrder(row) : null;
}

/**
 * Đảo ngược đơn khi hủy: hoàn tồn SKU/product + kho, hoàn điểm đã tiêu,
 * thu hồi lượt dùng coupon (xóa redemption — maxUses đếm từ redemption),
 * hoàn số dư giftcard đã consume. Chỉ gọi trong transaction sau khi đã
 * claim status (idempotent — hủy 2 lần không hoàn 2 lần).
 */
async function cancelOrderReversalTx(tx: Prisma.TransactionClient, orderId: string) {
  const row = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
  if (!row) return;
  const ref = `CAN-${row.code}`;
  for (const line of row.items) {
    if (line.skuId) {
      await tx.sku.update({ where: { id: line.skuId }, data: { stock: { increment: line.quantity } } });
    } else {
      await tx.product.update({ where: { id: line.productId }, data: { stock: { increment: line.quantity } } });
    }
    await tx.product.update({ where: { id: line.productId }, data: { sold: { decrement: line.quantity } } });
    await tx.stockMovement.create({
      data: { productId: line.productId, skuId: line.skuId, delta: line.quantity, reason: "cancel", ref },
    });
    if (row.warehouseId) {
      const skuRow = line.skuId ? await tx.sku.findUnique({ where: { id: line.skuId } }) : null;
      const skuKey = skuRow?.label || line.variantLabel || "";
      await tx.warehouseStock.upsert({
        where: { warehouseId_productId_skuKey: { warehouseId: row.warehouseId, productId: line.productId, skuKey } },
        create: { warehouseId: row.warehouseId, productId: line.productId, skuKey, stock: line.quantity },
        update: { stock: { increment: line.quantity } },
      });
    }
  }
  if (row.pointsUsed > 0 && row.userId) {
    await tx.user.update({ where: { id: row.userId }, data: { points: { increment: row.pointsUsed } } });
  }
  await tx.couponRedemption.deleteMany({ where: { orderId: row.id } });
  const gifts = await tx.giftRedemption.findMany({ where: { orderId: row.id } });
  for (const g of gifts) {
    await tx.giftCard.update({ where: { id: g.giftId }, data: { balance: { increment: g.amount } } });
    await tx.giftRedemption.delete({ where: { id: g.id } });
  }
}

export async function updateOrderStatus(
  id: string,
  status: OrderStatus,
  actorEmail = "",
  /** Cron tự hủy: bỏ qua nếu tiền vừa về giữa lúc quét và lúc hủy. */
  opts?: { onlyIfUnpaid?: boolean },
) {
  const prior = await prisma.order.findUnique({ where: { id }, select: { status: true } });
  if (!prior) throw new Error("Không tìm thấy đơn hàng");
  if (prior.status === status) {
    const same = await prisma.order.findUnique({ where: { id }, include: { items: true } });
    return toOrder(same!);
  }
  // State machine — chặn transition không hợp lệ (vd completed → pending).
  // Đơn completed phải đi luồng trả hàng/hoàn tiền, không hủy trực tiếp.
  if (!ORDER_TRANSITIONS[prior.status as OrderStatus].includes(status)) {
    throw new Error(`Không thể chuyển đơn từ "${prior.status}" sang "${status}"`);
  }
  let row;
  let transitioned = false;
  if (status === "cancelled") {
    // Optimistic claim theo prior.status — 2 admin hủy cùng lúc chỉ 1 lần hoàn tồn,
    // và không ghi đè nếu đơn vừa chuyển sang trạng thái kết thúc khác (vd completed).
    row = await prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: { id, status: prior.status, ...(opts?.onlyIfUnpaid ? { paymentStatus: { not: "paid" } } : {}) },
        data: { status },
      });
      if (claimed.count !== 1) {
        const cur = await tx.order.findUnique({ where: { id }, include: { items: true } });
        if (!cur) return null;
        if (cur.status === status) return cur;
        throw new Error(`Không thể chuyển đơn từ "${cur.status}" sang "${status}"`);
      }
      transitioned = true;
      await cancelOrderReversalTx(tx, id);
      const paid = await tx.order.findUnique({
        where: { id },
        select: { id: true, total: true, paymentMethod: true, paymentStatus: true },
      });
      if (paid?.paymentStatus === "paid") await openRefundTx(tx, paid, "Hủy đơn đã thanh toán");
      return tx.order.findUnique({ where: { id }, include: { items: true } });
    });
  } else if (status === "completed") {
    // Optimistic claim theo prior.status: chống cộng điểm 2 lần & chống ghi đè đơn đã hủy.
    const membershipOn = await isFeatureOn("membership");
    row = await prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: { id, status: prior.status },
        data: { status },
      });
      const cur = await tx.order.findUnique({ where: { id }, include: { items: true } });
      if (!cur) return null;
      if (claimed.count !== 1) {
        if (cur.status === status) return cur;
        throw new Error(`Không thể chuyển đơn từ "${cur.status}" sang "${status}"`);
      }
      transitioned = true;
      if (membershipOn && cur.userId) {
        const g = await grantOrderPointsTx(tx, cur.userId, cur.total);
        if (g.earned > 0) {
          await tx.order.update({ where: { id }, data: { pointsEarned: g.earned } });
        }
      }
      // Fetch lại sau khi ghi pointsEarned — không trả snapshot stale.
      return tx.order.findUnique({ where: { id }, include: { items: true } });
    });
  } else {
    // Conditional update cho mọi transition trung gian (confirmed/shipping):
    // chặn race kiểu cancelled + shipping song song làm sống lại đơn đã hoàn tồn.
    const claimed = await prisma.order.updateMany({
      where: { id, status: prior.status },
      data: { status },
    });
    const cur = await prisma.order.findUnique({ where: { id }, include: { items: true } });
    if (!cur) throw new Error("Không tìm thấy đơn hàng");
    if (claimed.count !== 1) {
      if (cur.status !== status) {
        throw new Error(`Không thể chuyển đơn từ "${cur.status}" sang "${status}"`);
      }
    } else {
      transitioned = true;
    }
    row = cur;
  }
  if (!row) throw new Error("Không tìm thấy đơn hàng");
  const order = toOrder(row);
  if (transitioned) {
    await onOrderStatusChanged(order, status);
    const { logOrderEvent } = await import("@/server/order-events");
    await logOrderEvent(row.id, "status", `Chuyển trạng thái → ${status}`, actorEmail);
    if (actorEmail) {
      const { logAudit } = await import("@/server/audit");
      await logAudit({
        actorEmail,
        action: "order.status",
        entity: "Order",
        entityId: row.code,
        after: status,
      });
    }
  }
  return order;
}

export type CheckoutInput = {
  customer: string;
  email: string;
  phone: string;
  address: string;
  note?: string;
  paymentMethod: string;
  couponCode?: string;
  giftCode?: string;
  bundleId?: string;
  items: CartItem[];
  userId?: string;
  innerCity?: boolean;
  ip?: string;
  pointsToUse?: number;
  toDistrictId?: number;
  toWardCode?: string;
  /** Idempotency key — unique trên Order, double-POST không tạo 2 đơn. */
  clientRequestId?: string;
};

export async function nextOrderSeq(tx: Prisma.TransactionClient) {
  const row = await tx.orderCounter.upsert({
    where: { id: "order" },
    create: { id: "order", value: 1 },
    update: { value: { increment: 1 } },
  });
  return row.value;
}

// Mã đơn ngẫu nhiên (không tuần tự) — chống dò counter/enum đơn qua trang công khai.
// Bỏ ký tự dễ nhầm I/L/O/0/1; 8 ký tự ≈ 2^40 tổ hợp, trùng → sinh lại (max 5 lần).
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export async function generateOrderCode(tx: Prisma.TransactionClient) {
  const prefix = siteConfig.orders.codePrefix;
  for (let attempt = 0; attempt < 5; attempt++) {
    const bytes = randomBytes(8);
    let suffix = "";
    for (const b of bytes) suffix += CODE_ALPHABET[b % CODE_ALPHABET.length];
    const code = `${prefix}-${suffix}`;
    const dup = await tx.order.findUnique({ where: { code }, select: { id: true } });
    if (!dup) return code;
  }
  throw new Error("Không sinh được mã đơn — thử lại");
}

/** Method được phép checkout — còn lại (zalopay/unknown/...) reject TRƯỚC transaction. */
const SUPPORTED_PAYMENT_METHODS = new Set(["cod", "bankTransfer", "vnpay", "momo", "vietqr", "payos", "stripe"]);

export async function createOrder(input: CheckoutInput) {
  if (!input.items.length) throw new Error("Giỏ hàng trống");
  // Whitelist TRƯỚC transaction: method lạ (zalopay/unknown/...) bị từ chối
  // trước khi trừ tồn — không bao giờ tạo đơn + trừ tồn cho method không hỗ trợ.
  if (!SUPPORTED_PAYMENT_METHODS.has(input.paymentMethod)) {
    throw new Error("Phương thức thanh toán không hỗ trợ");
  }
  if (input.paymentMethod === "vnpay") {
    const { vnpayConfigured } = await import("@/server/vnpay");
    if (!vnpayConfigured()) throw new Error("Chưa cấu hình VNPay (.env VNPAY_*)");
  }
  if (input.paymentMethod === "momo") {
    const { momoConfigured } = await import("@/server/momo");
    if (!momoConfigured()) throw new Error("Chưa cấu hình MoMo (.env MOMO_*)");
  }
  if (input.paymentMethod === "payos") {
    const { payosConfigured } = await import("@/server/payos");
    if (!payosConfigured()) throw new Error("Chưa cấu hình PayOS (.env PAYOS_*)");
  }
  if (input.paymentMethod === "stripe") {
    const { stripeConfigured } = await import("@/server/stripe");
    if (!stripeConfigured()) throw new Error("Chưa cấu hình Stripe (.env STRIPE_*)");
  }
  const warehouse = (await isFeatureOn("multiWarehouse")) ? await defaultWarehouse() : null;

  const ids = [...new Set(input.items.map((i) => i.productId))];
  const dbProducts = await prisma.product.findMany({
    where: { id: { in: ids }, published: true },
    include: productInclude,
  });
  const byId = new Map(dbProducts.map((p) => [p.id, p]));

  const lines = input.items.map((item) => {
    const p = byId.get(item.productId);
    if (!p) throw new Error(`Sản phẩm không còn bán: ${item.name}`);
    const sku = item.skuId
      ? p.skus.find((s) => s.id === item.skuId)
      : item.variantLabel
        ? p.skus.find((s) => s.label === item.variantLabel)
        : p.skus[0];
    if (p.skus.length) {
      if (!sku) throw new Error(`Chọn biến thể cho ${p.name}`);
      if (sku.stock < item.quantity) throw new Error(`Không đủ tồn kho: ${p.name} (${sku.label})`);
    } else if (p.stock < item.quantity) {
      throw new Error(`Không đủ tồn kho: ${p.name}`);
    }
    return {
      product: p,
      sku,
      quantity: item.quantity,
      variantLabel: sku?.label || item.variantLabel || "",
    };
  });

  const { subtotal, coupon, ship, off, pointsToUse, gift, giftAmount, bundle, bundleDiscount, total } =
    await quoteOrder({
      lines: lines.map((l) => ({
        productId: l.product.id,
        skuId: l.sku?.id,
        price: l.product.price,
        quantity: l.quantity,
        unit: l.product.unit,
        weightGrams: l.product.weightGrams,
      })),
      couponCode: input.couponCode,
      email: input.email,
      userId: input.userId,
      innerCity: input.innerCity,
      toDistrictId: input.toDistrictId,
      toWardCode: input.toWardCode,
      giftCode: input.giftCode,
      bundleId: input.bundleId,
      pointsToUse: input.pointsToUse,
    });

  const order = await prisma.$transaction(async (tx) => {
    const seq = await nextOrderSeq(tx);
    const code = await generateOrderCode(tx);

    for (const line of lines) {
      if (line.sku) {
        const updated = await tx.sku.updateMany({
          where: { id: line.sku.id, stock: { gte: line.quantity } },
          data: { stock: { decrement: line.quantity } },
        });
        if (updated.count !== 1) throw new Error(`Không đủ tồn kho: ${line.product.name}`);
      } else {
        const updated = await tx.product.updateMany({
          where: { id: line.product.id, stock: { gte: line.quantity } },
          data: { stock: { decrement: line.quantity }, updatedAt: new Date() },
        });
        if (updated.count !== 1) throw new Error(`Không đủ tồn kho: ${line.product.name}`);
      }
      await tx.product.update({
        where: { id: line.product.id },
        data: { sold: { increment: line.quantity }, updatedAt: new Date() },
      });
      await tx.stockMovement.create({
        data: {
          productId: line.product.id,
          skuId: line.sku?.id,
          delta: -line.quantity,
          reason: "order",
          ref: code,
        },
      });
      if (warehouse) {
        const { decrementWarehouseTx } = await import("@/server/warehouse");
        const w = await decrementWarehouseTx(tx, warehouse.id, line.product.id, line.sku?.label || "", line.quantity);
        if (w === "insufficient") throw new Error(`Không đủ tồn kho ${warehouse.name}: ${line.product.name}`);
      }
    }

    const created = await tx.order.create({
      data: {
        code,
        seq,
        userId: input.userId,
        customer: input.customer,
        email: input.email,
        phone: input.phone,
        address: input.address,
        innerCity: Boolean(input.innerCity),
        note: input.note || "",
        subtotal,
        shippingFee: ship,
        discount: off + bundleDiscount,
        total,
        paymentMethod: input.paymentMethod,
        paymentStatus: input.paymentMethod === "vnpay" ? "pending" : "unpaid",
        status: "pending",
        couponCode: coupon?.code,
        bundleCode: bundle?.name || "",
        pointsUsed: pointsToUse,
        warehouseId: warehouse?.id,
        clientRequestId: input.clientRequestId || null,
        items: {
          create: lines.map((l) => ({
            productId: l.product.id,
            skuId: l.sku?.id,
            slug: l.product.slug,
            name: l.product.name,
            image: l.product.images[0]?.url || "",
            price: l.product.price,
            quantity: l.quantity,
            variantLabel: l.variantLabel,
          })),
        },
      },
      include: { items: true },
    });

    if (coupon) {
      await assertCouponTx(tx, coupon.id, subtotal, input.email, input.userId);
      await tx.couponRedemption.create({
        data: {
          couponId: coupon.id,
          userId: input.userId,
          email: input.email,
          orderId: created.id,
        },
      });
    }

    if (pointsToUse > 0 && input.userId) {
      await spendPointsTx(tx, input.userId, pointsToUse);
    }

    if (gift && giftAmount > 0) {
      await consumeGiftTx(tx, gift.gift.id, created.id, giftAmount);
    }

    if (input.userId) {
      await tx.cartLine.deleteMany({ where: { userId: input.userId } });
    }

    return created;
  });

  const mapped = toOrder(order);
  await onOrderCreated(mapped);
  const { logOrderEvent } = await import("@/server/order-events");
  await logOrderEvent(order.id, "created", `Ghi đơn ${mapped.code} · ${mapped.paymentMethod} · ${mapped.total}đ`);
  const { alertLowStock } = await import("@/server/shop-stats");
  await alertLowStock(lines.map((l) => ({ productId: l.product.id, skuId: l.sku?.id })));
  let payUrl: string | undefined;
  // Đơn đã commit (trừ tồn) — mọi lỗi/thất bại build payUrl đều giữ pending
  // cho thử lại (needsRetry), KHÔNG throw sau commit (throw cũng không hoàn
  // tồn, chỉ làm client tưởng mất đơn). Áp dụng mọi method, kể cả cod/bankTransfer.
  try {
    const pay = await processPayment(input.paymentMethod, { code: mapped.code, total: mapped.total, ip: input.ip });
    if (!pay.ok) return Object.assign(mapped, { payUrl: undefined, needsRetry: true });
    payUrl = pay.payUrl;
  } catch {
    return Object.assign(mapped, { payUrl: undefined, needsRetry: true });
  }
  return Object.assign(mapped, { payUrl });
}

/** Đơn pending quá N giờ (khách bỏ ngang ở trang gateway) → cron auto-cancel + hoàn tồn. */
export const PENDING_AUTO_CANCEL_HOURS = 24;

/**
 * Chỉ các cổng chuyển hướng: không trả tiền ngay = bỏ ngang. COD chờ shop gọi xác nhận, chuyển khoản/VietQR
 * chờ đối soát — đơn hợp lệ, quá 24h (cuối tuần, lễ) cũng KHÔNG được tự hủy.
 */
export const REDIRECT_PAYMENT_METHODS = ["vnpay", "momo", "payos", "stripe"];

export async function cancelStalePendingOrders(
  olderThanHours = PENDING_AUTO_CANCEL_HOURS,
  opts?: { onlyIds?: string[] },
) {
  const cutoff = new Date(Date.now() - olderThanHours * 3_600_000);
  const stale = await prisma.order.findMany({
    where: {
      status: "pending",
      paymentMethod: { in: REDIRECT_PAYMENT_METHODS },
      paymentStatus: { not: "paid" },
      createdAt: { lt: cutoff },
      ...(opts?.onlyIds?.length ? { id: { in: opts.onlyIds } } : {}),
    },
    select: { id: true, code: true },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  let cancelled = 0;
  for (const o of stale) {
    try {
      const row = await updateOrderStatus(o.id, "cancelled", "auto-expire", { onlyIfUnpaid: true });
      if (row.status === "cancelled") cancelled += 1;
    } catch (e) {
      // 1 đơn lỗi (vừa được trả tiền / admin vừa xử lý) không chặn các đơn còn lại.
      console.error(`[auto-expire] ${o.code}:`, e instanceof Error ? e.message : e);
    }
  }
  return { checked: stale.length, cancelled };
}
