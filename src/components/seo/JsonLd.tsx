import { priceRange } from "@/lib/variants";
import type { Product } from "@/types";

/**
 * `app` = URL gốc của shop đang chạy (`tenantAppUrl()`), tính ở page/layout rồi truyền xuống:
 * component con render ngoài scope tenant nên không tự đọc được.
 */
const absolute = (app: string, url: string) => (url.startsWith("/") ? `${app}${url}` : url);

/** Escape `<` để `</script>` trong dữ liệu admin không breakout khỏi thẻ script. */
function jsonLdScript(data: unknown) {
  return { __html: JSON.stringify(data).replace(/</g, "\\u003c") };
}

export function OrganizationJsonLd({
  app,
  name,
  description,
  schemaType = "Organization",
  phone,
  address,
  openingHours,
}: {
  app: string;
  name: string;
  description: string;
  schemaType?: "Organization" | "Store" | "Restaurant" | "BeautySalon" | "MedicalClinic";
  phone?: string;
  address?: string;
  openingHours?: string;
}) {
  const json: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": schemaType,
    name,
    description,
    url: app,
  };
  if (phone) json.telephone = phone;
  if (address) {
    json.address = {
      "@type": "PostalAddress",
      streetAddress: address,
      addressCountry: "VN",
    };
  }
  if (openingHours) json.openingHours = openingHours;
  return <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(json)} />;
}

export function ProductJsonLd({ app, product, category }: { app: string; product: Product; category: string }) {
  const { min, max } = priceRange(product);
  const json = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.description,
    image: product.images.slice(0, 4).map((i) => absolute(app, i)),
    category,
    offers: {
      ...(min === max
        ? { "@type": "Offer", price: min }
        : { "@type": "AggregateOffer", lowPrice: min, highPrice: max, offerCount: product.skus?.length }),
      priceCurrency: "VND",
      availability: product.stock > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      url: `${app}/san-pham/${product.slug}`,
    },
    ...(product.rating > 0 && product.reviewCount > 0
      ? { aggregateRating: { "@type": "AggregateRating", ratingValue: product.rating, reviewCount: product.reviewCount } }
      : {}),
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(json)} />;
}

export function BreadcrumbJsonLd({ app, trail }: { app: string; trail: Array<{ name: string; href: string }> }) {
  const json = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map((t, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: t.name,
      item: `${app}${t.href}`,
    })),
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(json)} />;
}
