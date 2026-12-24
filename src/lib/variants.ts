import type { Product, ProductSku, ProductVariant } from "@/types";

/** Tên các biến thể theo tổ hợp phân loại, đúng thứ tự khai báo: "Đen / S", "Đen / M"… */
export function cartesianLabels(groups: Pick<ProductVariant, "options">[]): string[] {
  if (!groups.length) return [];
  return groups
    .reduce<string[][]>((acc, g) => (acc.length ? acc.flatMap((p) => g.options.map((o) => [...p, o])) : g.options.map((o) => [o])), [])
    .map((p) => p.join(" / "));
}

/** Giá bán của 1 biến thể: giá riêng nếu có, không thì giá sản phẩm. Mọi chỗ tính tiền đi qua đây. */
export function skuPrice(product: { price: number }, sku?: { price?: number | null } | null): number {
  return sku?.price ?? product.price;
}

/** Khoảng giá hiển thị ở thẻ sản phẩm / dữ liệu SEO. */
export function priceRange(product: Pick<Product, "price" | "skus">): { min: number; max: number } {
  const prices = product.skus?.length ? product.skus.map((s) => skuPrice(product, s)) : [product.price];
  return { min: Math.min(...prices), max: Math.max(...prices) };
}

/** Biến thể khớp lựa chọn; chưa chọn nhóm nào thì lấy lựa chọn đầu của nhóm đó. */
export function resolveSelection(
  product: Pick<Product, "variants" | "skus">,
  picked: Record<string, string> = {},
): { label?: string; sku?: ProductSku } {
  if (!product.variants?.length) return { sku: product.skus?.[0] };
  const label = product.variants.map((v) => picked[v.id] || v.options[0]).join(" / ");
  return { label, sku: product.skus?.find((s) => s.label === label) };
}

/** Lựa chọn mặc định khi mở trang: biến thể đầu tiên còn hàng (hết sạch thì tổ hợp đầu). */
export function defaultPicked(product: Pick<Product, "variants" | "skus">): Record<string, string> {
  const inStock = product.skus?.find((s) => s.stock > 0);
  if (!inStock || !product.variants?.length) return {};
  const parts = inStock.label.split(" / ");
  if (parts.length !== product.variants.length) return {};
  return Object.fromEntries(product.variants.map((v, i) => [v.id, parts[i]]));
}
