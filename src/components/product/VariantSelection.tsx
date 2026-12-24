"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { money } from "@/lib/format";
import { defaultPicked, resolveSelection, skuPrice } from "@/lib/variants";
import type { Product, ProductSku } from "@/types";

type Selection = {
  product: Product;
  picked: Record<string, string>;
  pick: (groupId: string, option: string) => void;
  label?: string;
  sku?: ProductSku;
  stock: number;
  price: number;
};

const Ctx = createContext<Selection | null>(null);

/** Lựa chọn phân loại dùng chung cho giá, nút mua và thanh mua mobile trên trang sản phẩm. */
export function VariantSelection({ product, children }: { product: Product; children: React.ReactNode }) {
  const [picked, setPicked] = useState<Record<string, string>>(() => defaultPicked(product));
  const value = useMemo<Selection>(() => {
    const { label, sku } = resolveSelection(product, picked);
    return {
      product,
      picked,
      pick: (groupId, option) => setPicked((p) => ({ ...p, [groupId]: option })),
      label,
      sku,
      stock: sku?.stock ?? (product.skus?.length ? 0 : product.stock),
      price: skuPrice(product, sku),
    };
  }, [product, picked]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useVariantSelection() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useVariantSelection phải nằm trong VariantSelection");
  return ctx;
}

export function SelectedPrice() {
  const { product, price } = useVariantSelection();
  return (
    <div className="mt-4 flex items-end gap-3" aria-live="polite">
      <p className="text-3xl font-medium tabular-nums">{money(price)}</p>
      {product.compareAtPrice && product.compareAtPrice > price ? (
        <p className="pb-1 text-muted line-through tabular-nums">{money(product.compareAtPrice)}</p>
      ) : null}
    </div>
  );
}
