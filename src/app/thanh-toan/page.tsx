"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { enabledPayments, siteConfig, type PayFlag } from "@/config/site";
import { useCart } from "@/lib/cart";
import { useAuth } from "@/lib/auth";
import { useFeatures } from "@/lib/features";
import { discountAmount, money, qtyLabel, shippingFee, vietQrUrl } from "@/lib/format";
import { AnalyticsEvents, trackEvent } from "@/lib/analytics";
import { clearBundleId, readBundleId } from "@/components/bundle/AddBundleButton";
import { lineAmount } from "@/types";
import { checkoutFormSchema, fieldErrors } from "@/lib/validators";

type Coupon = { code: string; type: "percent" | "fixed" | "shipping"; value: number; minOrder: number };

const GATEWAY_ERR_LABELS: Record<string, string> = {
  payos_cancel: "Bạn đã huỷ thanh toán trên PayOS. Đơn hàng vẫn được lưu — bạn có thể thanh toán lại trong mục Tài khoản.",
  stripe_cancel: "Bạn đã huỷ thanh toán trên Stripe. Đơn hàng vẫn được lưu — bạn có thể thanh toán lại trong mục Tài khoản.",
  payos: "Không xác nhận được phản hồi từ PayOS. Vui lòng kiểm tra trạng thái đơn trong mục Tài khoản.",
  stripe: "Không xác nhận được phản hồi từ Stripe. Vui lòng kiểm tra trạng thái đơn trong mục Tài khoản.",
  momo: "Chữ ký phản hồi MoMo không hợp lệ.",
  vnpay: "Chữ ký phản hồi VNPay không hợp lệ.",
  failed: "Giao dịch thanh toán chưa hoàn tất. Bạn có thể thử lại trong mục Tài khoản.",
  amount: "Số tiền thanh toán không khớp với giá trị đơn hàng.",
  notfound: "Không tìm thấy đơn hàng tương ứng.",
};

export default function CheckoutPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-6xl px-4 py-10" />}>
      <CheckoutInner />
    </Suspense>
  );
}

function CheckoutInner() {
  const { items, subtotal, clear } = useCart();
  const { user } = useAuth();
  const features = useFeatures();
  const router = useRouter();
  const searchParams = useSearchParams();
  const gatewayErrKey = searchParams.get("err");
  const gatewayOrderCode = searchParams.get("code");
  const gatewayErrMsg = gatewayErrKey ? GATEWAY_ERR_LABELS[gatewayErrKey] || "Thanh toán chưa hoàn tất." : "";
  const [methods, setMethods] = useState<{ key: string; label: string }[]>(enabledPayments());
  const [bank, setBank] = useState(siteConfig.payments.bankTransfer);
  const [method, setMethod] = useState(methods[0]?.key || "cod");
  const [code, setCode] = useState("");
  const [applied, setApplied] = useState<Coupon | null>(null);
  const [couponMsg, setCouponMsg] = useState("");
  const [gift, setGift] = useState("");
  const [bundleId, setBundleId] = useState("");
  const [error, setError] = useState("");
  const [codBlocked, setCodBlocked] = useState(false);
  const [pending, setPending] = useState(false);
  const [innerCity, setInnerCity] = useState(false);
  const [usePoints, setUsePoints] = useState(false);
  const [pointsBalance, setPointsBalance] = useState<number | null>(null);
  // Idempotency key — giữ nguyên khi retry (double-click/reload không tạo 2 đơn).
  const [clientRequestId] = useState(
    () =>
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `rid-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );
  const [buyer, setBuyer] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [buyerAddress, setBuyerAddress] = useState("");
  const [fieldErrs, setFieldErrs] = useState<Record<string, string>>({});
  const [savedAddr, setSavedAddr] = useState<Array<{ id: string; label: string; name: string; phone: string; address: string }>>([]);

  useEffect(() => {
    // localStorage — đọc deferred để không setState đồng bộ trong effect body.
    const id = requestAnimationFrame(() => setBundleId(readBundleId()));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    fetch("/api/shop")
      .then((r) => r.json())
      .then((j) => {
        if (!j.payments) return;
        const list = Object.entries(j.payments as Record<string, PayFlag>)
          .filter(([, v]) => v?.enabled)
          .map(([key, v]) => ({ key, ...v }));
        if (list.length) {
          setMethods(list);
          setMethod((cur) => (list.some((m) => m.key === cur) ? cur : list[0].key));
        }
        if (j.payments.bankTransfer) setBank(j.payments.bankTransfer);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetch("/api/addresses")
      .then((r) => r.json())
      .then((j) => {
        if (Array.isArray(j.addresses) && j.addresses.length) {
          setSavedAddr(j.addresses);
          const d = j.addresses[0];
          setBuyer(d.name);
          setBuyerPhone(d.phone);
          setBuyerAddress(d.address);
        }
      })
      .catch(() => {});
    // Điểm thành viên — đọc kèm effect này (cùng lifecycle user) tránh thêm hook lỗi lint.
    if (user && features.on("membership")) {
      fetch("/api/member")
        .then((r) => r.json())
        .then((j) => setPointsBalance(typeof j.member?.points === "number" ? j.member.points : 0))
        .catch(() => setPointsBalance(null));
    }
  }, [user]);

  const shipRaw = shippingFee(subtotal, { innerCity });
  const ship = applied?.type === "shipping" ? 0 : shipRaw;
  const off = useMemo(() => discountAmount(subtotal, applied || undefined), [applied, subtotal]);
  const total = Math.max(0, subtotal + ship - off);

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center">
        {gatewayErrMsg && (
          <div role="alert" className="mb-8 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-left text-sm text-amber-950">
            <p className="font-medium">{gatewayErrMsg}</p>
            <div className="mt-3 flex flex-wrap gap-3">
              {gatewayOrderCode && (
                <Link
                  href={`/dat-hang-thanh-cong?code=${encodeURIComponent(gatewayOrderCode)}`}
                  className="rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-white"
                >
                  Xem đơn {gatewayOrderCode}
                </Link>
              )}
              <Link
                href="/tai-khoan"
                className="rounded-full border border-line bg-white px-4 py-1.5 text-xs font-medium text-ink"
              >
                Vào lịch sử đơn hàng
              </Link>
            </div>
          </div>
        )}
        <h1 className="font-serif text-3xl text-primary">Chưa có sản phẩm để thanh toán</h1>
        <Link href="/san-pham" className="mt-6 inline-block rounded-full bg-primary px-6 py-2.5 text-sm text-white">
          Tiếp tục mua sắm
        </Link>
      </div>
    );
  }

  const applyCoupon = async () => {
    const res = await fetch("/api/coupons", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, subtotal, email: user?.email }),
    });
    const data = await res.json();
    if (!res.ok) return setCouponMsg(data.message || "Mã không tồn tại");
    if (subtotal < data.coupon.minOrder) {
      return setCouponMsg(`Đơn tối thiểu ${money(data.coupon.minOrder)}`);
    }
    setApplied(data.coupon);
    setCouponMsg("");
  };

  const place = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      trackEvent(AnalyticsEvents.BeginCheckout, {
        method,
        items: items.length,
        subtotal,
        coupon: applied?.code,
      });
      const form = new FormData(e.currentTarget);
      // Client validation trước khi gọi API — dùng cùng schema với ràng buộc server.
      const check = checkoutFormSchema.safeParse({
        name: String(form.get("name") || ""),
        phone: String(form.get("phone") || ""),
        email: String(form.get("email") || ""),
        address: String(form.get("address") || ""),
      });
      if (!check.success) {
        const errs = fieldErrors(check.error);
        setFieldErrs(errs);
        return setError(Object.values(errs)[0] || "Kiểm tra lại thông tin nhận hàng");
      }
      setFieldErrs({});
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer: String(form.get("name") || ""),
          email: String(form.get("email") || ""),
          phone: String(form.get("phone") || ""),
          address: String(form.get("address") || ""),
          note: String(form.get("note") || ""),
          paymentMethod: method,
          couponCode: applied?.code,
          giftCode: gift.trim() || undefined,
          bundleId: bundleId || undefined,
          innerCity,
          pointsToUse: usePoints && pointsBalance ? Math.min(pointsBalance, 100) : undefined,
          clientRequestId,
          items,
        }),
      });
      const data = await res.json();
      if (res.status === 409 && data.code === "COD_PREPAY_REQUIRED") {
        // Server yêu cầu trả trước: ẩn COD, tự chọn phương thức trả trước đầu tiên để khách bấm lại 1 lần.
        const prepaid = methods.find((m) => m.key !== "cod");
        setCodBlocked(true);
        if (prepaid) setMethod(prepaid.key);
        return setError(data.message);
      }
      if (!res.ok) return setError(data.message || "Không đặt được hàng");
      trackEvent(AnalyticsEvents.Purchase, {
        orderNumber: data.order?.number,
        method,
        total: data.order?.total,
      });
      clear();
      clearBundleId();
      // Lưu địa chỉ vào sổ cho lần sau (khách đăng nhập, best-effort).
      if (user) {
        fetch("/api/addresses", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: String(form.get("name") || ""),
            phone: String(form.get("phone") || ""),
            address: String(form.get("address") || ""),
          }),
        }).catch(() => {});
      }
      if (data.payUrl) {
        window.location.href = data.payUrl;
        return;
      }
      router.push(`/dat-hang-thanh-cong?code=${data.order.code}`);
    } catch {
      setError("Lỗi mạng — thử lại");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="font-serif text-4xl text-primary">Thanh toán</h1>
      {gatewayErrMsg && (
        <div role="alert" className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          {gatewayErrMsg}
          {gatewayOrderCode && (
            <Link
              href={`/dat-hang-thanh-cong?code=${encodeURIComponent(gatewayOrderCode)}`}
              className="ml-2 font-medium underline"
            >
              Xem đơn {gatewayOrderCode}
            </Link>
          )}
        </div>
      )}
      <form onSubmit={place} className="mt-8 grid gap-8 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <section className="rounded-2xl border border-line bg-white p-5">
            <h2 className="font-medium">Thông tin nhận hàng</h2>
            {savedAddr.length > 0 && (
              <select
                className="mt-3 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm"
                defaultValue={0}
                onChange={(e) => {
                  const a = savedAddr[Number(e.target.value)];
                  if (a) {
                    setBuyer(a.name);
                    setBuyerPhone(a.phone);
                    setBuyerAddress(a.address);
                  }
                }}
              >
                {savedAddr.map((a, i) => (
                  <option key={a.id} value={i}>
                    {a.label}: {a.name} · {a.address}
                  </option>
                ))}
              </select>
            )}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <input required name="name" value={buyer || user?.name || ""} onChange={(e) => setBuyer(e.target.value)} placeholder="Họ tên" className="w-full rounded-xl border border-line px-3 py-2.5 text-sm" />
                {fieldErrs.name && <p className="mt-1 text-xs text-red-600">{fieldErrs.name}</p>}
              </div>
              <div>
                <input required name="phone" value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} placeholder="Số điện thoại" className="w-full rounded-xl border border-line px-3 py-2.5 text-sm" />
                {fieldErrs.phone && <p className="mt-1 text-xs text-red-600">{fieldErrs.phone}</p>}
              </div>
              <div className="sm:col-span-2">
                <input required type="email" name="email" defaultValue={user?.email || ""} placeholder="Email" className="w-full rounded-xl border border-line px-3 py-2.5 text-sm" />
                {fieldErrs.email && <p className="mt-1 text-xs text-red-600">{fieldErrs.email}</p>}
              </div>
              <div className="sm:col-span-2">
                <input required name="address" value={buyerAddress} onChange={(e) => setBuyerAddress(e.target.value)} placeholder="Địa chỉ" className="w-full rounded-xl border border-line px-3 py-2.5 text-sm" />
                {fieldErrs.address && <p className="mt-1 text-xs text-red-600">{fieldErrs.address}</p>}
              </div>
              <textarea name="note" placeholder="Ghi chú đơn hàng" className="rounded-xl border border-line px-3 py-2.5 text-sm sm:col-span-2" rows={3} />
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" checked={innerCity} onChange={(e) => setInnerCity(e.target.checked)} />
                Tôi ở nội thành (phí {money(siteConfig.shipping.innerCityFee)} thay vì {money(siteConfig.shipping.defaultFee)} nếu chưa đạt freeship {money(siteConfig.shipping.freeFrom)})
              </label>
              {features.on("membership") && user && pointsBalance !== null && pointsBalance > 0 && (
                <label className="flex items-center gap-2 text-sm sm:col-span-2">
                  <input type="checkbox" checked={usePoints} onChange={(e) => setUsePoints(e.target.checked)} />
                  Dùng {Math.min(pointsBalance, 100)} điểm (−{money(Math.min(pointsBalance, 100) * 10)} · số dư {pointsBalance})
                </label>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-white p-5">
            <h2 className="font-medium">Phương thức thanh toán</h2>
            <div className="mt-4 space-y-2">
              {methods.filter((m) => !(codBlocked && m.key === "cod")).map((m) => (
                <label key={m.key} className="flex items-center gap-3 rounded-xl border border-line px-3 py-3 text-sm">
                  <input
                    type="radio"
                    name="payment"
                    checked={method === m.key}
                    onChange={() => setMethod(m.key)}
                  />
                  {m.label}
                </label>
              ))}
            </div>
            {method === "bankTransfer" && (
              <div className="mt-3 rounded-xl bg-canvas p-3 text-sm text-muted">
                <Image
                  src={vietQrUrl({
                    shortCode: bank.shortCode,
                    accountNumber: bank.accountNumber,
                    accountName: bank.accountName,
                    amount: total,
                    addInfo: `DH ${buyer} ${buyerPhone}`.trim().slice(0, 25) || "Thanh toan don hang",
                  })}
                  alt="VietQR chuyển khoản"
                  width={176}
                  height={176}
                  className="mx-auto rounded-lg bg-white p-2"
                  loading="lazy"
                />
                <p className="mt-2 text-center font-medium text-ink">{money(total)}</p>
                <p>{bank.bank}</p>
                <p>{bank.accountName}</p>
                <p>{bank.accountNumber}</p>
                <p className="mt-1">Nội dung: Tên + SĐT</p>
              </div>
            )}
          </section>
        </div>

        <aside className="h-fit rounded-2xl border border-line bg-white p-5">
          <h2 className="font-medium">Đơn hàng</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {items.map((i) => (
              <li key={i.productId + i.variantLabel} className="flex justify-between gap-3">
                <span>
                  {i.name}{i.variantLabel ? ` (${i.variantLabel})` : ""} {qtyLabel(i.quantity, i.unit)}
                </span>
                <span className="shrink-0 tabular-nums">{money(lineAmount(i.price, i.quantity, i.unit))}</span>
              </li>
            ))}
          </ul>
          {features.on("coupons") && (
            <div className="mt-4 flex gap-2">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Mã giảm giá"
                className="flex-1 rounded-full border border-line px-3 py-2 text-sm"
              />
              <button type="button" onClick={applyCoupon} className="rounded-full border border-line px-3 text-sm">
                Áp dụng
              </button>
            </div>
          )}
          {couponMsg && <p role="status" className="mt-2 text-xs text-accent">{couponMsg}</p>}
          {applied && <p className="mt-2 text-xs text-primary">Đã áp dụng {applied.code}</p>}
          <div className="mt-4 flex gap-2">
            <input
              value={gift}
              onChange={(e) => setGift(e.target.value)}
              placeholder="Thẻ quà tặng (nếu có)"
              className="flex-1 rounded-full border border-line px-3 py-2 text-sm"
            />
          </div>
          <p className="-mt-2 text-[11px] text-muted">Thẻ quà trừ vào tổng lúc ghi đơn.</p>
          {bundleId && <p className="mt-2 text-xs text-primary">Combo áp dụng — giảm giá tính lúc ghi đơn.</p>}
          <div className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span>Tạm tính</span>
              <span>{money(subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span>Vận chuyển</span>
              <span>{ship === 0 ? "Miễn phí" : money(ship)}</span>
            </div>
            {off > 0 && (
              <div className="flex justify-between">
                <span>Giảm giá</span>
                <span>-{money(off)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-line pt-3 text-base font-medium">
              <span>Tổng</span>
              <span>{money(total)}</span>
            </div>
          </div>
          {error && (
            <p role="alert" className="mt-3 text-xs text-accent">
              {error}
            </p>
          )}
          <button disabled={pending} className="mt-5 w-full rounded-full bg-primary py-3 text-sm text-white disabled:opacity-60">
            {pending ? "Đang ghi đơn…" : "Đặt hàng"}
          </button>
          <p className="mt-3 text-xs text-muted">
            Thanh toán khi nhận hàng hoặc chuyển khoản ngân hàng — thông tin tài khoản hiện sau khi đặt hàng.
          </p>
        </aside>
      </form>
    </div>
  );
}
