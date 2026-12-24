import { getProductBySlug, listProducts, upsertProduct } from "@/server/commerce";
import { publicError } from "@/server/errors";
import { withCosts } from "@/server/profit";
import { parseProductBody } from "@/server/product-input";

// exceljs — thay xlsx (CVE) — admin-only route đã requireAdmin + size limit.
async function excel() {
  return import("exceljs");
}

export async function exportProductsXlsx() {
  const ExcelJS = await excel();
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("products");
  sheet.columns = [
    { header: "id", key: "id" },
    { header: "slug", key: "slug" },
    { header: "name", key: "name" },
    { header: "subtitle", key: "subtitle" },
    { header: "description", key: "description" },
    { header: "price", key: "price" },
    { header: "cost", key: "cost" },
    { header: "stock", key: "stock" },
    { header: "category", key: "category" },
    { header: "tags", key: "tags" },
    { header: "unit", key: "unit" },
    { header: "published", key: "published" },
  ];
  // Export đủ toàn bộ catalog — listProducts cap pageSize 48 nên phải lặp trang.
  const pageSize = 48;
  for (let page = 1; ; page++) {
    const { items, pages } = await listProducts({ includeUnpublished: true, page, pageSize });
    for (const p of await withCosts(items)) {
      sheet.addRow({
        id: p.id,
        slug: p.slug,
        name: p.name,
        subtitle: p.subtitle || "",
        description: p.description,
        price: p.price,
        cost: p.costPrice ?? "",
        stock: p.stock,
        category: p.category,
        tags: p.tags.join(","),
        unit: p.unit || "cai",
        published: p.published ? 1 : 0,
      });
    }
    if (page >= pages) break;
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export type ImportResult = { imported: number; errors: { row: number; message: string }[] };

/** Ô Excel có thể là chuỗi, số, công thức, rich text, link — quy về chuỗi hiển thị. */
function cellText(value: unknown): string {
  if (value == null) return "";
  if (typeof value !== "object") return String(value).trim();
  const v = value as { result?: unknown; text?: unknown; richText?: { text: string }[] };
  if (v.richText) return v.richText.map((r) => r.text).join("").trim();
  if (v.text !== undefined) return cellText(v.text);
  if ("result" in v) return cellText(v.result);
  return "";
}

/**
 * Nhập sản phẩm theo `slug`: có rồi → cập nhật, chưa có → tạo mới.
 * Cột thiếu hoặc ô trống = GIỮ NGUYÊN dữ liệu hiện có (ảnh, biến thể, lịch sale không nằm trong file).
 * Từng dòng độc lập: dòng lỗi được báo lại, không chặn các dòng khác.
 */
export async function importProductsXlsx(buf: Buffer): Promise<ImportResult> {
  const ExcelJS = await excel();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const sheet = wb.worksheets[0];
  if (!sheet) throw new Error("File không có trang tính nào");
  // `eachCell` trả số cột 1-based — cùng hệ với `row.getCell`, không tự cộng trừ chỉ số.
  const cols = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, col) => cols.set(cellText(cell.value).toLowerCase(), col));
  if (!cols.has("slug") || !cols.has("name")) throw new Error("Thiếu cột slug hoặc name ở dòng tiêu đề");

  const result: ImportResult = { imported: 0, errors: [] };
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const get = (name: string) => {
      const col = cols.get(name);
      return (col && cellText(row.getCell(col).value)) || undefined;
    };
    const slug = get("slug");
    const name = get("name");
    if (!slug && !name) continue;
    try {
      const published = get("published")?.toLowerCase();
      const input = parseProductBody({
        slug,
        name,
        subtitle: get("subtitle"),
        description: get("description"),
        price: get("price"),
        costPrice: get("cost"),
        stock: get("stock"),
        categorySlug: get("category"),
        tags: get("tags"),
        unit: get("unit"),
        published: published === undefined ? undefined : !["0", "false"].includes(published),
      });
      const existing = await getProductBySlug(input.slug);
      await upsertProduct({ ...input, id: existing?.product.id });
      result.imported += 1;
    } catch (e) {
      result.errors.push({ row: r, message: publicError(e, "Không lưu được dòng này") });
    }
  }
  return result;
}
