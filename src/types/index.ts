export type ProductVariant = {
  id: string;
  name: string;
  options: string[];
};

export type ProductSku = {
  id: string;
  label: string;
  stock: number;
  /** Giá riêng; null = theo giá sản phẩm (đọc qua `skuPrice`). */
  price?: number | null;
};

export type Product = {
  id: string;
  slug: string;
  name: string;
  subtitle?: string;
  description: string;
  price: number;
  compareAtPrice?: number;
  images: string[];
  /** Alt text song song theo index với `images` — ảnh đầu tiên là ảnh chính (rule UI-013). */
  imageAlts?: string[];
  category: string;
  tags: string[];
  rating: number;
  reviewCount: number;
  stock: number;
  sold: number;
  featured?: boolean;
  /** Đang trong khung giờ sale. */
  flashSale?: boolean;
  /** Admin đã bật cờ sale (kể cả chưa tới giờ / đã hết giờ) — form sửa phải đọc cờ này. */
  flashSaleEnabled?: boolean;
  flashSaleStartsAt?: string;
  flashSaleEndsAt?: string;
  published?: boolean;
  variants?: ProductVariant[];
  skus?: ProductSku[];
  attrs?: Record<string, string>;
  unit?: "cai" | "kg";
  weightGrams?: number;
};

/** Sản phẩm kèm giá vốn — CHỈ dùng ở màn admin, không trả ra API công khai. */
export type AdminProduct = Product & { costPrice?: number | null; skuCosts?: Record<string, number | null> };

export type Category = {
  id: string;
  slug: string;
  name: string;
  description: string;
  image: string;
  productCount: number;
};

export type CartItem = {
  productId: string;
  slug: string;
  name: string;
  image: string;
  price: number;
  quantity: number;
  variantLabel?: string;
  skuId?: string;
  unit?: "cai" | "kg";
};

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "shipping"
  | "completed"
  /** Giao thất bại, hàng đang trên đường về — chưa hoàn tồn. */
  | "returning"
  /** Hàng đã về kho — đã hoàn tồn. */
  | "returned"
  | "cancelled";

/**
 * State machine đơn hàng — backend enforce (updateOrderStatus), UI chỉ hiện
 * transition hợp lệ. `completed`/`returned`/`cancelled` là trạng thái kết thúc: đơn đã
 * hoàn tất phải đi luồng trả hàng/hoàn tiền, không hủy trực tiếp.
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ["confirmed", "shipping", "cancelled"],
  confirmed: ["shipping", "cancelled"],
  shipping: ["completed", "returning", "returned", "cancelled"],
  completed: [],
  returning: ["shipping", "returned", "cancelled"],
  returned: [],
  cancelled: [],
};

/** Label tiếng Việt cho OrderStatus — UI luôn hiện chữ, không in mã raw (rule UI-005). */
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: "Chờ xác nhận",
  confirmed: "Đã xác nhận",
  shipping: "Đang giao",
  completed: "Hoàn tất",
  returning: "Đang hoàn hàng",
  returned: "Đã hoàn hàng",
  cancelled: "Đã huỷ",
};

/** Đơn không thành: tồn, điểm, mã giảm, thẻ quà đã trả lại — không tính doanh thu. */
export const VOID_ORDER_STATUSES: OrderStatus[] = ["cancelled", "returned"];

export const isVoidOrder = (status: string) => (VOID_ORDER_STATUSES as string[]).includes(status);

export type Order = {
  id: string;
  code: string;
  customer: string;
  email: string;
  phone: string;
  address: string;
  items: CartItem[];
  subtotal: number;
  shippingFee: number;
  discount: number;
  total: number;
  paymentMethod: string;
  /** Luôn có giá trị — DB default "unpaid", toOrder chuẩn hóa. */
  paymentStatus: string;
  ghnOrderCode?: string;
  ghnStatus?: string;
  couponCode?: string;
  bundleCode?: string;
  status: OrderStatus;
  createdAt: string;
  note?: string;
  pointsUsed?: number;
  pointsEarned?: number;
};

export type Review = {
  id: string;
  productId: string;
  author: string;
  rating: number;
  content: string;
  createdAt: string;
};

export type Article = {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  cover: string;
  date: string;
  minutes: number;
};

/** Vai nhân viên — quyền theo ma trận module (src/lib/admin-permissions.ts). */
export type StaffRole = "kho" | "cskh" | "marketing";

export type UserSession = {
  name: string;
  email: string;
  role: "customer" | "admin" | StaffRole;
  points?: number;
  memberTier?: string;
};

export function lineAmount(price: number, quantity: number, unit?: string) {
  if (unit === "kg") return Math.round((price * quantity) / 1000);
  return price * quantity;
}
