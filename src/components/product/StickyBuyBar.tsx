"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useCart } from "@/lib/cart";
import { money } from "@/lib/format";
import { AnalyticsEvents, trackEvent } from "@/lib/analytics";
import { useVariantSelection } from "@/components/product/VariantSelection";

/**
 * Thanh mua cố định dưới màn hình mobile (chuẩn TMĐT VN):
 * giá + tồn + "Thêm vào giỏ" + "Mua ngay" (thêm giỏ rồi nhảy sang thanh toán).
 * Dùng đúng biến thể khách đang chọn trên trang.
 */
export function StickyBuyBar() {
  const { product, label: variantLabel, sku, stock, price } = useVariantSelection();
  const { add } = useCart();
  const router = useRouter();
  const [msg, setMsg] = useState("");
  const step = product.unit === "kg" ? 100 : 1;

  const addNow = () => {
    if (stock < step) {
      setMsg("Sản phẩm đã hết hàng");
      return false;
    }
    add(product, step, variantLabel, sku?.id);
    trackEvent(AnalyticsEvents.AddToCart, {
      productId: product.id,
      slug: product.slug,
      qty: step,
      price,
      variant: variantLabel,
    });
    return true;
  };

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 backdrop-blur md:hidden">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-base font-medium">{money(price)}</p>
          <p className="text-xs text-muted">{variantLabel ? `${variantLabel} · ` : ""}{stock > 0 ? `Còn ${stock}` : "Hết hàng"}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              if (addNow()) setMsg("Đã thêm vào giỏ hàng");
            }}
            disabled={stock < step}
            className="rounded-full border border-primary px-4 py-2.5 text-sm text-primary disabled:opacity-50"
          >
            Thêm vào giỏ
          </button>
          <button
            onClick={() => {
              if (addNow()) router.push("/thanh-toan");
            }}
            disabled={stock < step}
            className="rounded-full bg-primary px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50"
          >
            Mua ngay
          </button>
        </div>
      </div>
      {msg && (
        <p role="status" className="px-4 pb-2 text-xs text-primary">
          {msg}
        </p>
      )}
    </div>
  );
}
