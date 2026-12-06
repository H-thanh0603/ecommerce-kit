import { defaultHome, siteConfig } from "@/config/site";
import { articles, categories, products, reviews } from "@/data/catalog";
import type { IndustryPreset } from "@/presets/types";

const productMap = new Map(products.map((p) => [p.id, p]));

export const fashionPreset: IndustryPreset = {
  id: "fashion",
  name: "Ekkit Lifestyle",
  industry: "Thời trang & Lifestyle",
  summary: "Cửa hàng thời trang chọn lọc, đồ gia dụng tối giản — sẵn biến thể size/màu, combo và flash sale.",
  pitchPoints: [
    "Biến thể size/màu + tồn kho theo từng SKU",
    "Flash sale đếm ngược + combo giá gói",
    "Chống bom hàng COD + dự báo nhập hàng",
  ],
  schemaType: "Store",
  brand: { ...siteConfig.brand },
  theme: { ...siteConfig.theme },
  shipping: { ...siteConfig.shipping },
  home: { ...defaultHome, heroPreset: "editorial" },
  features: {
    booking: false,
    sellByWeight: false,
    compare: false,
    productVariants: true,
    flashSale: true,
    bundles: true,
    codRisk: true,
  },
  copy: {
    marquee: [
      "Freeship đơn từ 500.000₫",
      "Đổi trả miễn phí trong 7 ngày",
      "COD & VietQR gạch đơn tự động",
      "Chất liệu chọn lọc, sản xuất lô nhỏ",
    ],
    perks: [
      { title: "Giao hàng toàn quốc", desc: "Freeship cho đơn từ 500.000₫" },
      { title: "Đổi trả 7 ngày", desc: "Hỗ trợ đổi size tận nhà nhanh gọn" },
      { title: "Thanh toán linh hoạt", desc: "COD, VietQR, PayOS hoặc thẻ" },
    ],
    primaryCta: { label: "Mua sắm ngay", href: "/san-pham" },
    secondaryCta: { label: "Xem combo tiết kiệm", href: "/combo" },
    categoriesHeading: "Danh mục",
    featuredHeading: "Đáng nhìn tuần này",
    popularHeading: "Bán chạy nhất",
    popularSubheading: "Xếp theo số lượng đã bán thật trong cửa hàng.",
    reviewsHeading: "Khách nói gì sau khi mua",
    comboTitle: "Combo đi cùng nhau — rẻ hơn mua lẻ",
    comboSubtitle: "Giá gói đã trừ sẵn phần chênh, đóng hộp chỉnh chu.",
    journalHeading: "Journal",
  },
  showcase: {
    kind: "lookbook",
    eyebrow: "Chất liệu & Phom dáng",
    heading: "Ít món hơn, mặc bền hơn qua nhiều mùa",
    subheading: "Mỗi thiết kế thử giặt thực tế trước khi lên kệ — giữ phom, dễ phối và dễ bảo quản.",
    ctaLabel: "Khám phá bộ sưu tập",
    ctaHref: "/san-pham",
    pillars: [
      { title: "Linen & Cotton tự nhiên", detail: "Thoáng khí cho khí hậu nóng ẩm, đã xử lý giặt mềm giảm nhăn." },
      { title: "Đo chuẩn form Việt", detail: "Bảng size chuẩn S–XL, hỗ trợ đổi size trong 7 ngày không mất phí." },
      { title: "Đóng gói quà tặng sẵn", detail: "Hộp kraft tối giản, kèm thiệp viết tay theo yêu cầu." },
    ],
  },
  bookingServices: [
    { name: "Tư vấn chọn hàng 30 phút", durationMin: 30, price: 0 },
    { name: "Styling tại cửa hàng 60 phút", durationMin: 60, price: 150_000 },
  ],
  seed: {
    categories,
    products,
    articles,
    reviews: reviews.map((r) => {
      const p = productMap.get(r.productId);
      return {
        ...r,
        productName: p?.name ?? "Sản phẩm",
        productSlug: p?.slug ?? "",
      };
    }),
  },
};
