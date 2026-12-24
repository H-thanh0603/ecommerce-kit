import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { prisma } from "./db";
import { getProductById, upsertProduct } from "./catalog";
import { exportProductsXlsx, importProductsXlsx } from "./excel";

const uid = Date.now();
const slug = `xl-${uid}`;
let id = "";
let category = "";

const file = async (rows: unknown[][]) => {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("products").addRows(rows);
  return Buffer.from(await wb.xlsx.writeBuffer());
};

beforeAll(async () => {
  category = (await prisma.category.findFirstOrThrow()).slug;
  const p = await upsertProduct({
    slug, name: "Áo sơ mi", subtitle: "phụ đề", description: "mô tả", price: 350_000, compareAtPrice: 400_000,
    images: ["/x.jpg"], tags: ["a", "b"], categorySlug: category, stock: 10, unit: "cai",
    variants: [{ id: "size", name: "Size", options: ["S", "M"] }],
  });
  id = p.id;
});

afterAll(async () => {
  const where = { slug: { startsWith: `xl-${uid}` } };
  await prisma.warehouseStock.deleteMany({ where: { product: where } });
  await prisma.product.deleteMany({ where });
});

describe("nhập / xuất Excel", () => {
  it("xuất rồi đọc lại đúng cột, nhập lại không đổi sản phẩm", async () => {
    const before = await getProductById(id);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await exportProductsXlsx()) as unknown as ArrayBuffer);
    const rows = wb.worksheets[0].getSheetValues() as unknown[][];
    // Chỉ nhập lại dòng của test này — không ghi đè SP mà file test khác đang dùng.
    const result = await importProductsXlsx(await file([rows[1].slice(1), rows.find((r) => r?.[2] === slug)!.slice(1)]));
    expect(result).toEqual({ imported: 1, errors: [] });
    expect(await getProductById(id)).toEqual(before);
  });

  it("chỉ đổi cột có trong file, ô trống giữ nguyên; đọc được công thức", async () => {
    const result = await importProductsXlsx(
      await file([["Slug", "Name", "Price", "Description"], [slug, "Áo mới", { formula: "100000*3", result: 300_000 }, null]]),
    );
    expect(result.errors).toEqual([]);
    expect(await getProductById(id)).toMatchObject({
      name: "Áo mới", price: 300_000, compareAtPrice: 400_000, description: "mô tả", images: ["/x.jpg"], stock: 10,
    });
  });

  it("dòng lỗi được báo số dòng, dòng đúng vẫn được tạo", async () => {
    const result = await importProductsXlsx(
      await file([
        ["slug", "name", "price", "stock", "category", "published"],
        [`xl-${uid}-a`, "SP mới", 120_000, 5, category, 0],
        [`xl-${uid}-b`, "Sai giá", "abc", 5, category, 1],
        [`xl-${uid}-c`, "Sai danh mục", 1000, 5, "khong-co", 1],
      ]),
    );
    expect(result.imported).toBe(1);
    expect(result.errors.map((e) => e.row)).toEqual([3, 4]);
    expect(await prisma.product.findUnique({ where: { slug: `xl-${uid}-a` } })).toMatchObject({ price: 120_000, stock: 5, published: false });
    expect(await prisma.product.count({ where: { slug: { in: [`xl-${uid}-b`, `xl-${uid}-c`] } } })).toBe(0);
  });

  it("thiếu cột bắt buộc → báo rõ", async () => {
    await expect(importProductsXlsx(await file([["ten", "gia"], ["a", 1]]))).rejects.toThrow(/Thiếu cột slug/);
  });
});
