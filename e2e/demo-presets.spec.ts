import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route(/images\.unsplash\.com|plus\.unsplash\.com/, (r) => r.abort());
});

test("thu vien /demo hien du 5 mau nganh va dieu huong duoc", async ({ page }) => {
  await page.goto("/demo");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("5 giao diện");
  for (const id of ["fnb", "spa", "clinic", "tech", "fashion"]) {
    await expect(page.locator(`a[href="/demo/${id}"]`).first()).toBeVisible();
  }
});

test("cac trang /demo/[preset] hien dung CTA nganh, showcase va JSON-LD", async ({ page }) => {
  const cases = [
    { id: "fnb", cta: "Xem thực đơn", showcase: "Menu Signature", schema: '"@type":"Restaurant"' },
    { id: "spa", cta: "Đặt lịch liệu trình", showcase: "Bảng giá niêm yết", schema: '"@type":"BeautySalon"' },
    { id: "clinic", cta: "Đặt lịch khám ngay", showcase: "Đội ngũ chuyên môn", schema: '"@type":"MedicalClinic"' },
    { id: "tech", cta: "Xem toàn bộ gear", showcase: "Tiêu chuẩn tuyển chọn phần cứng", schema: '"@type":"Store"' },
  ];

  for (const c of cases) {
    await page.goto(`/demo/${c.id}`);
    await expect(page.getByRole("link", { name: c.cta }).first()).toBeVisible();
    await expect(page.getByText(c.showcase, { exact: true })).toBeVisible();
    const ldScripts = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(ldScripts.some((txt) => txt.includes(c.schema))).toBe(true);
  }
});

test("/thanh-toan hien thong bao khi quay ve tu cong PayOS huy", async ({ page }) => {
  await page.goto("/thanh-toan?err=payos_cancel&code=EK-TEST99");
  // Next chèn sẵn 1 route announcer cũng có role="alert" → lọc theo nội dung.
  await expect(page.getByRole("alert").filter({ hasText: "PayOS" })).toBeVisible();
  await expect(page.getByRole("link", { name: /EK-TEST99/ })).toBeVisible();
});
