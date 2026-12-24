import { z } from "zod";
import type { ProductInput } from "@/server/catalog";

const int = (label: string) =>
  z.coerce.number({ message: `${label} không hợp lệ` }).int(`${label} phải là số nguyên`).min(0, `${label} không âm`);
/** "" / null = xóa giá trị; không gửi = giữ nguyên. */
const nullable = <T extends z.ZodType>(inner: T) =>
  z.preprocess((v) => (v === "" ? null : v), inner.nullable()).optional();
const list = (sep: string) =>
  z
    .union([z.array(z.string()), z.string().transform((s) => s.split(sep))])
    .transform((a) => a.map((x) => x.trim()).filter(Boolean));

/**
 * Body POST/PATCH sản phẩm. Trường không gửi → `undefined` → `upsertProduct` giữ nguyên trong DB
 * (KHÔNG điền default ở đây: default ở route từng làm mất biến thể/giá gốc/lịch sale khi sửa).
 */
const productFields = z.object({
  slug: z.string().trim().min(1, "Thiếu đường dẫn").max(160),
  name: z.string().trim().min(1, "Thiếu tên sản phẩm").max(200),
  subtitle: z.string().max(300).nullish().transform((v) => v ?? undefined),
  description: z.string().max(20_000).optional(),
  price: int("Giá").optional(),
  compareAtPrice: nullable(int("Giá gốc")),
  costPrice: nullable(int("Giá vốn")),
  images: list("\n").optional(),
  imageAlts: z.array(z.string().nullish().transform((v) => (v || "").slice(0, 200))).optional(),
  tags: list(",").optional(),
  categorySlug: z.string().optional(),
  stock: int("Tồn").optional(),
  stockWas: int("Tồn").optional(),
  variants: z
    .array(
      z.object({
        id: z.string().max(40).optional(),
        name: z.string().trim().min(1, "Phân loại thiếu tên").max(40),
        options: z
          // " / " là dấu ghép nhãn biến thể ("Đen / S") nên không được nằm trong lựa chọn.
          .array(z.string().trim().min(1).max(40).refine((s) => !s.includes(" / "), 'Lựa chọn không được chứa " / "'))
          .min(1, "Phân loại chưa có lựa chọn"),
      }),
    )
    .max(3, "Tối đa 3 phân loại")
    .transform((gs) => gs.map((g, i) => ({ ...g, id: g.id || `v${i + 1}` })))
    .optional(),
  skus: z
    .array(
      z.object({
        label: z.string(),
        price: nullable(int("Giá biến thể")),
        costPrice: nullable(int("Giá vốn biến thể")),
        stock: int("Tồn biến thể").optional(),
        stockWas: int("Tồn biến thể").optional(),
      }),
    )
    .optional(),
  featured: z.boolean().optional(),
  flashSale: z.boolean().optional(),
  flashSaleStartsAt: nullable(z.coerce.date({ message: "Ngày bắt đầu sale không hợp lệ" })),
  flashSaleEndsAt: nullable(z.coerce.date({ message: "Ngày kết thúc sale không hợp lệ" })),
  published: z.boolean().optional(),
  attrs: z.record(z.string(), z.string()).optional(),
  unit: z.enum(["cai", "kg"]).optional(),
  weightGrams: int("Khối lượng").min(1, "Khối lượng phải lớn hơn 0").optional(),
});

export function parseProductBody(body: unknown): ProductInput {
  const parsed = productFields.safeParse(body);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || "Dữ liệu sản phẩm không hợp lệ");
  return parsed.data as ProductInput;
}
