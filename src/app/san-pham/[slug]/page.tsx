import type { Metadata } from "next";
import { metaDescription } from "@/lib/seo";
import { tenantAppUrl } from "@/server/tenant-env";
import Link from "next/link";
import { notFound } from "next/navigation";
import { enterTenant, resolveRequestTenant } from "@/server/request-tenant";
import { getProductBySlug, relatedProducts } from "@/server/commerce";
import { money } from "@/lib/format";
import { siteConfig } from "@/config/site";
import { isFeatureOn } from "@/server/settings";
import { AddToCart } from "@/components/product/AddToCart";
import { StickyBuyBar } from "@/components/product/StickyBuyBar";
import { SelectedPrice, VariantSelection } from "@/components/product/VariantSelection";
import { Reviews } from "@/components/product/Reviews";
import { ProductGrid } from "@/components/product/ProductGrid";
import { BreadcrumbJsonLd, ProductJsonLd } from "@/components/seo/JsonLd";
import { ProductGallery } from "@/components/product/ProductGallery";
import { RecentTracker } from "@/lib/recent";
import { IconStar } from "@/components/icons";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  enterTenant(await resolveRequestTenant());
  const { slug } = await params;
  const data = await getProductBySlug(slug);
  if (!data) return { title: "Sản phẩm", robots: { index: false } };
  const { product } = data;
  const description = metaDescription(product.subtitle ? `${product.subtitle}. ${product.description}` : product.description);
  return {
    title: product.name,
    ...(description ? { description } : {}),
    alternates: { canonical: `/san-pham/${product.slug}` },
    openGraph: {
      title: product.name,
      description,
      type: "website",
      locale: "vi_VN",
      url: `/san-pham/${product.slug}`,
      images: product.images.slice(0, 1),
    },
    twitter: { card: "summary_large_image", title: product.name, description, images: product.images.slice(0, 1) },
  };
}

export default async function ProductPage({ params }: Props) {
  enterTenant(await resolveRequestTenant());
  const { slug } = await params;
  const data = await getProductBySlug(slug);
  if (!data) notFound();
  const { product, reviews: productReviews } = data;
  const related = await relatedProducts(product);
  const app = await tenantAppUrl();
  const [reviewsOn, stockBadgeOn, relatedOn] = await Promise.all([
    isFeatureOn("reviews"),
    isFeatureOn("stockBadge"),
    isFeatureOn("relatedProducts"),
  ]);

  return (
    <VariantSelection product={product}>
    <div className="mx-auto max-w-6xl px-4 py-10">
      <ProductJsonLd app={app} product={product} category={product.category} />
      <RecentTracker product={product} />
      <BreadcrumbJsonLd
        app={app}
        trail={[
          { name: "Trang chủ", href: "/" },
          { name: "Sản phẩm", href: "/san-pham" },
          { name: product.name, href: `/san-pham/${product.slug}` },
        ]}
      />
      <p className="text-sm text-muted">
        <Link href="/">Trang chủ</Link> / <Link href="/san-pham">Sản phẩm</Link> / {product.name}
      </p>

      <div className="mt-6 grid gap-10 md:grid-cols-2">
        <ProductGallery images={product.images} alts={product.imageAlts} name={product.name} />
        <div className="md:sticky md:top-28 md:self-start">
          <p className="text-xs uppercase tracking-[0.2em] text-accent">{product.category}</p>
          <h1 className="mt-2 font-serif text-4xl text-primary">{product.name}</h1>
          {product.subtitle && <p className="mt-2 text-muted">{product.subtitle}</p>}
          {reviewsOn && (
            <p className="mt-3 flex items-center gap-1 text-sm">
              <IconStar className="h-4 w-4 text-accent" />
              {product.rating} · {product.reviewCount || productReviews.length} đánh giá
            </p>
          )}
          <SelectedPrice />
          {stockBadgeOn && (
            <p className="mt-2 text-sm text-muted">
              Còn {product.stock} sản phẩm · Đã bán {product.sold}
            </p>
          )}
          <p className="mt-6 leading-relaxed text-muted">{product.description}</p>
          {product.attrs && (
            <dl className="mt-6 divide-y divide-line rounded-2xl border border-line bg-white text-sm">
              {Object.entries(product.attrs).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 px-4 py-2">
                  <dt className="text-muted">{k}</dt>
                  <dd className="text-right font-medium">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="mt-8">
            <AddToCart />
          </div>
          <ul className="mt-8 space-y-1 text-sm text-muted">
            <li>Giao {siteConfig.shipping.estimatedDays}</li>
            <li>Freeship từ {money(siteConfig.shipping.freeFrom)}</li>
            <li>Đổi trả trong 7 ngày</li>
          </ul>
        </div>
      </div>

      <Reviews reviews={productReviews} productId={product.id} />

      {relatedOn && related.length > 0 && (
        <section className="mt-14">
          <h2 className="mb-6 font-serif text-2xl text-primary">Có thể bạn cũng thích</h2>
          <ProductGrid products={related} />
        </section>
      )}

      <StickyBuyBar />
    </div>
    </VariantSelection>
  );
}
