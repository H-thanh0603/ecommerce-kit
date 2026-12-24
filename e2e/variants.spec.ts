import { expect, test } from "@playwright/test";
import { ensureE2EProduct, unpublishProduct } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.route(/images\.unsplash\.com|plus\.unsplash\.com/, (r) => r.abort());
});

/** Admin thêm phân loại + giá riêng → khách chọn đúng biến thể thấy đúng giá, giỏ tính đúng tiền. */
test("bien the: admin dat gia rieng, khach thay gia va gio tinh dung", async ({ page }) => {
  const product = await ensureE2EProduct(page, "variant");
  await page.goto(`/admin/san-pham?edit=${product.id}`);
  await page.getByRole("button", { name: "+ Thêm phân loại" }).click();
  await page.getByLabel("Tên phân loại 1").fill("Size");
  await page.getByLabel("Lựa chọn của phân loại 1").fill("Nhỏ, Lớn");
  await page.getByLabel("Tồn Nhỏ").fill("5");
  await page.getByLabel("Giá Lớn").fill("150000");
  await page.getByLabel("Tồn Lớn").fill("3");
  await page.getByRole("button", { name: "Lưu sản phẩm" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Đã lưu" })).toBeVisible();
  // Form mở lại đúng dữ liệu vừa lưu
  await expect(page.getByLabel("Giá Lớn")).toHaveValue("150000");
  await expect(page.getByLabel("Tồn Lớn")).toHaveValue("3");

  await page.goto(`/san-pham/${product.slug}`);
  const main = page.locator("main");
  await expect(main.getByText("99.000", { exact: false }).first()).toBeVisible();
  await main.getByRole("button", { name: "Lớn", exact: true }).click();
  await expect(main.getByText("150.000", { exact: false }).first()).toBeVisible();
  await main.getByRole("button", { name: "Thêm vào giỏ" }).first().click();
  await page.waitForFunction(() => (localStorage.getItem("atelier.cart.v1") || "").includes("150000"), { timeout: 10_000 });
  await page.goto("/thanh-toan");
  await expect(page.locator("aside").getByText(/E2E variant \(Lớn\)/)).toBeVisible();
  await expect(page.locator("aside").getByText("150.000", { exact: false }).first()).toBeVisible();
  await unpublishProduct(page, product);
});
