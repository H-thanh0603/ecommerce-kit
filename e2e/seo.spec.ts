import { expect, test } from "@playwright/test";
import { ensureE2EProduct, unpublishProduct } from "./helpers";

/** Đọc HTML server trả về (thứ máy tìm kiếm thấy), không chạy JS. */
test("seo: moi trang co title rieng, trang rieng tu noindex, san pham co canonical + sitemap", async ({ page }) => {
  const html = async (path: string) => (await page.request.get(path)).text();
  const title = (h: string) => /<title>([^<]*)<\/title>/.exec(h)?.[1] ?? "";

  const open = ["/", "/san-pham", "/tin-tuc", "/lien-he", "/chinh-sach", "/combo"];
  const closed = ["/gio-hang", "/thanh-toan", "/dang-nhap", "/quen-mat-khau", "/yeu-thich", "/so-sanh"];
  const titles: string[] = [];
  for (const path of open) {
    const h = await html(path);
    titles.push(title(h));
    expect(h, path).toContain('rel="canonical"');
    expect(h, path).not.toContain('content="noindex');
  }
  for (const path of closed) {
    const h = await html(path);
    titles.push(title(h));
    expect(h, path).toContain('content="noindex');
  }
  expect(new Set(titles).size, titles.join(" | ")).toBe(titles.length);
  expect(await html("/san-pham?q=abc")).toContain('content="noindex');

  const product = await ensureE2EProduct(page, "seo");
  const h = await html(`/san-pham/${product.slug}`);
  expect(title(h)).toContain(product.name);
  expect(h).toMatch(new RegExp(`rel="canonical" href="[^"]*/san-pham/${product.slug}"`));
  expect(h).toContain('name="description" content="Sản phẩm test tự động"');
  expect(await html("/sitemap.xml")).toContain(`/san-pham/${product.slug}<`);
  expect(await html("/robots.txt")).toMatch(/Sitemap: https?:\/\/.+\/sitemap\.xml/);
  await unpublishProduct(page, product);
  expect(await html("/sitemap.xml")).not.toContain(product.slug);
});
