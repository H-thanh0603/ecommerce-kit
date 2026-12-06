import type {
  EffectiveBrand,
  EffectiveFeatures,
  EffectiveHome,
  EffectiveShipping,
  EffectiveTheme,
} from "@/config/site";
import type { Article, Category, Product, Review } from "@/types";

export type IndustryPresetId = "fashion" | "fnb" | "spa" | "clinic" | "tech";

export type SchemaOrgType =
  | "Store"
  | "Restaurant"
  | "BeautySalon"
  | "MedicalClinic";

export type PresetBookingService = {
  name: string;
  durationMin: number;
  price: number;
};

export type PresetReview = Review & {
  productName: string;
  productSlug: string;
};

export type PresetShowcase =
  | {
      kind: "menu";
      eyebrow: string;
      heading: string;
      subheading: string;
      ctaLabel: string;
      ctaHref: string;
      items: Array<{
        name: string;
        desc: string;
        price: number;
        tag?: string;
        href: string;
      }>;
    }
  | {
      kind: "treatments";
      eyebrow: string;
      heading: string;
      subheading: string;
      ctaLabel: string;
      ctaHref: string;
      items: Array<{
        name: string;
        duration: string;
        desc: string;
        price: number;
        badge?: string;
      }>;
    }
  | {
      kind: "specialists";
      eyebrow: string;
      heading: string;
      subheading: string;
      ctaLabel: string;
      ctaHref: string;
      doctors: Array<{
        name: string;
        title: string;
        specialty: string;
        experience: string;
        schedule: string;
        image: string;
      }>;
    }
  | {
      kind: "specs";
      eyebrow: string;
      heading: string;
      subheading: string;
      ctaLabel: string;
      ctaHref: string;
      highlights: Array<{
        label: string;
        value: string;
        detail: string;
      }>;
    }
  | {
      kind: "lookbook";
      eyebrow: string;
      heading: string;
      subheading: string;
      ctaLabel: string;
      ctaHref: string;
      pillars: Array<{
        title: string;
        detail: string;
      }>;
    };

export type PresetCopy = {
  marquee: string[];
  perks: Array<{ title: string; desc: string }>;
  primaryCta: { label: string; href: string };
  secondaryCta: { label: string; href: string };
  categoriesHeading: string;
  featuredHeading: string;
  popularHeading: string;
  popularSubheading: string;
  reviewsHeading: string;
  comboTitle: string;
  comboSubtitle: string;
  journalHeading: string;
};

export type IndustryPreset = {
  id: IndustryPresetId;
  /** Tên hiển thị trong thư viện mẫu và CLI */
  name: string;
  /** Nhãn ngành ngắn (VD: "F&B / Cafe") */
  industry: string;
  /** Mô tả 1 câu dùng trên trang showcase /demo */
  summary: string;
  /** Điểm ăn tiền khi bán gói 48h cho khách */
  pitchPoints: string[];
  /** Schema.org @type cho JSON-LD chuẩn SEO ngành */
  schemaType: SchemaOrgType;
  brand: EffectiveBrand;
  theme: EffectiveTheme;
  shipping: EffectiveShipping;
  home: EffectiveHome;
  features: Partial<EffectiveFeatures>;
  copy: PresetCopy;
  showcase: PresetShowcase;
  bookingServices: PresetBookingService[];
  seed: {
    categories: Category[];
    products: Product[];
    articles: Article[];
    reviews: PresetReview[];
  };
};
