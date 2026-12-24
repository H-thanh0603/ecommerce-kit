import { prisma } from "@/server/db";
import { parseJson, toArticle, toCategory, toProduct, toReview } from "@/server/map";
import { normVi } from "@/lib/format";
import { cartesianLabels } from "@/lib/variants";
import { Prisma } from "@prisma/client";
import { unstable_cache, revalidateTag } from "next/cache";
import { getTenantSchema, runWithTenant } from "@/server/tenant-context";
import { VOID_ORDER_STATUSES, type Product } from "@/types";

const productInclude = { category: true, images: true, skus: true } as const;

/**
 * Full-text search qua cột GENERATED search_tsv (tsvector searchText + slug,
 * GIN index — BE-011): mọi token phải khớp, khớp cả tiền tố ("thu" → "thun").
 * Không dấu tự động đúng vì searchText đã qua normVi. Cap 500 id — đủ cho 1
 * trang kết quả có filter giá/sort phía sau, không mở rộng vô hạn.
 */
export async function matchProductIds(q: string, limit = 500): Promise<string[]> {
  const tokens = normVi(q).split(" ").filter(Boolean).slice(0, 8);
  if (!tokens.length) return [];
  const tsquery = tokens.map((t) => `${t}:*`).join(" & ");
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT "id" FROM "Product" WHERE "search_tsv" @@ to_tsquery('simple', ${tsquery}) LIMIT ${limit}`,
  );
  return rows.map((r) => r.id);
}

export async function listCategories() {
  const schema = getTenantSchema();
  let l = loaders.get(schema);
  if (!l) {
    l = makeCategoriesLoader(schema);
    loaders.set(schema, l);
  }
  return l();
}

const makeCategoriesLoader = (schema: string) =>
  unstable_cache(
    async () =>
      // runWithTenant: unstable_cache re-invoke ngoài request context vẫn query đúng schema
      runWithTenant(schema, async () => {
        const rows = await prisma.category.findMany({
          include: { _count: { select: { products: { where: { published: true } } } } },
          orderBy: { name: "asc" },
        });
        return rows.map(toCategory);
      }),
    ["categories", schema],
    { tags: [`catalog:${schema}`], revalidate: 60 },
  );

const loaders = new Map<string, ReturnType<typeof makeCategoriesLoader>>();

export async function listProducts(opts?: {
  q?: string;
  cat?: string;
  sort?: string;
  featured?: boolean;
  flashSale?: boolean;
  ids?: string[];
  includeUnpublished?: boolean;
  minPrice?: number;
  maxPrice?: number;
  page?: number;
  pageSize?: number;
}) {
  const page = Math.max(1, opts?.page || 1);
  const pageSize = opts?.ids?.length
    ? Math.max(opts.ids.length, 1)
    : Math.min(48, Math.max(1, opts?.pageSize || 24));
  const where: Prisma.ProductWhereInput = {
    published: opts?.includeUnpublished ? undefined : true,
  };
  if (opts?.cat) where.category = { slug: opts.cat };
  if (opts?.minPrice != null || opts?.maxPrice != null) {
    where.price = {
      ...(opts?.minPrice != null ? { gte: opts.minPrice } : {}),
      ...(opts?.maxPrice != null ? { lte: opts.maxPrice } : {}),
    };
  }
  if (opts?.featured) where.featured = true;
  if (opts?.ids?.length) where.id = { in: opts.ids };
  if (opts?.flashSale) {
    const now = new Date();
    where.flashSale = true;
    where.AND = [
      { OR: [{ flashSaleStartsAt: null }, { flashSaleStartsAt: { lte: now } }] },
      { OR: [{ flashSaleEndsAt: null }, { flashSaleEndsAt: { gte: now } }] },
    ];
  }
  if (opts?.q) {
    const ids = await matchProductIds(opts.q);
    if (!ids.length) return { items: [], total: 0, page, pageSize, pages: 0 };
    where.id = { in: ids };
  }

  let orderBy: Prisma.ProductOrderByWithRelationInput = { createdAt: "desc" };
  if (opts?.sort === "price-asc") orderBy = { price: "asc" };
  if (opts?.sort === "price-desc") orderBy = { price: "desc" };
  if (opts?.sort === "popular") orderBy = { sold: "desc" };

  const [rows, total] = await Promise.all([
    prisma.product.findMany({
      where,
      include: productInclude,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.product.count({ where }),
  ]);
  return { items: rows.map(toProduct), total, page, pageSize, pages: Math.ceil(total / pageSize) };
}

export async function getProductBySlug(slug: string) {
  const row = await prisma.product.findUnique({
    where: { slug },
    include: {
      ...productInclude,
      reviews: { where: { status: "approved" }, orderBy: { createdAt: "desc" } },
    },
  });
  if (!row) return null;
  return { product: toProduct(row), reviews: row.reviews.map(toReview) };
}

export async function getProductById(id: string) {
  const row = await prisma.product.findUnique({ where: { id }, include: productInclude });
  return row ? toProduct(row) : null;
}

export async function relatedProducts(product: Product, limit = 4) {
  const rows = await prisma.product.findMany({
    where: { published: true, id: { not: product.id }, category: { slug: product.category } },
    include: productInclude,
    take: limit,
  });
  return rows.map(toProduct);
}

export async function listArticles() {
  const rows = await prisma.article.findMany({ orderBy: { date: "desc" } });
  return rows.map(toArticle);
}

export async function getArticle(slug: string) {
  const row = await prisma.article.findUnique({ where: { slug } });
  return row ? { ...toArticle(row), body: row.body } : null;
}

export async function listArticlesAdmin() {
  return prisma.article.findMany({ orderBy: { date: "desc" } });
}

export async function upsertArticle(data: {
  id?: string;
  slug: string;
  title: string;
  excerpt?: string;
  cover?: string;
  body?: string;
  date?: string;
  minutes?: number;
}) {
  const slug = data.slug.trim().toLowerCase().replace(/\s+/g, "-");
  if (!slug || !data.title.trim()) throw new Error("Thiếu tiêu đề hoặc đường dẫn");
  const payload = {
    slug: slug.slice(0, 80),
    title: data.title.trim().slice(0, 160),
    excerpt: (data.excerpt || "").slice(0, 300),
    cover: (data.cover || "").slice(0, 500),
    body: data.body || "",
    date: data.date || new Date().toISOString().slice(0, 10),
    minutes: Math.max(1, Math.round(data.minutes || 3)),
  };
  const row = data.id
    ? await prisma.article.update({ where: { id: data.id }, data: payload })
    : await prisma.article.create({ data: payload });
  revalidateTag(`catalog:${getTenantSchema()}`, "max");
  return row;
}

export async function deleteArticle(id: string) {
  await prisma.article.delete({ where: { id } });
  revalidateTag(`catalog:${getTenantSchema()}`, "max");
}

export async function addReview(data: {
  productId: string;
  userId?: string;
  author: string;
  rating: number;
  content: string;
}) {
  if (data.rating < 1 || data.rating > 5) throw new Error("Điểm 1–5");
  if (!data.content.trim()) throw new Error("Nhập nội dung");
  // Đánh giá mới chờ duyệt — chỉ hiện sau khi admin bấm Duyệt.
  const review = await prisma.review.create({
    data: {
      productId: data.productId,
      userId: data.userId,
      author: data.author,
      rating: data.rating,
      content: data.content.trim(),
      status: "pending",
    },
  });
  const agg = await prisma.review.aggregate({
    where: { productId: data.productId, status: "approved" },
    _avg: { rating: true },
    _count: true,
  });
  await prisma.product.update({
    where: { id: data.productId },
    data: {
      rating: Number((agg._avg.rating || 0).toFixed(1)),
      reviewCount: agg._count,
    },
  });
  return toReview(review);
}

/** Số liệu thật toàn catalog — cho hero stats trang chủ. */
export async function getCatalogStats() {
  const [productCount, agg, reviewCount] = await Promise.all([
    prisma.product.count({ where: { published: true } }),
    prisma.product.aggregate({
      where: { published: true },
      _sum: { sold: true },
      _avg: { rating: true },
    }),
    prisma.review.count({ where: { status: "approved" } }),
  ]);
  return {
    productCount,
    sold: agg._sum.sold || 0,
    ratingAvg: Number((agg._avg.rating || 0).toFixed(1)),
    reviewCount,
  };
}

/** Review đã duyệt, rating cao — testimonial trang chủ. */
export async function listTopReviews(limit = 6) {
  const rows = await prisma.review.findMany({
    where: { status: "approved", rating: { gte: 4 } },
    orderBy: [{ rating: "desc" }, { createdAt: "desc" }],
    take: limit,
    include: { product: { select: { name: true, slug: true } } },
  });
  return rows.map((r) => ({
    ...toReview(r),
    productName: r.product.name,
    productSlug: r.product.slug,
  }));
}

export async function listPendingReviews() {
  return prisma.review.findMany({
    where: { status: "pending" },
    orderBy: { createdAt: "desc" },
    include: { product: { select: { name: true, slug: true } } },
  });
}

export async function approveReview(id: string) {
  const review = await prisma.review.update({ where: { id }, data: { status: "approved" } });
  const agg = await prisma.review.aggregate({
    where: { productId: review.productId, status: "approved" },
    _avg: { rating: true },
    _count: true,
  });
  await prisma.product.update({
    where: { id: review.productId },
    data: { rating: Number((agg._avg.rating || 0).toFixed(1)), reviewCount: agg._count },
  });
  return toReview(review);
}

export async function deleteReview(id: string) {
  const review = await prisma.review.delete({ where: { id } });
  const agg = await prisma.review.aggregate({
    where: { productId: review.productId, status: "approved" },
    _avg: { rating: true },
    _count: true,
  });
  await prisma.product.update({
    where: { id: review.productId },
    data: { rating: Number((agg._avg.rating || 0).toFixed(1)), reviewCount: agg._count },
  });
}

export type ProductInput = {
  id?: string;
  slug: string;
  name: string;
  subtitle?: string;
  description?: string;
  price?: number;
  compareAtPrice?: number | null;
  costPrice?: number | null;
  images?: string[];
  /** Alt text song song theo index với images ("" nếu trống) — phục vụ SEO/a11y. */
  imageAlts?: string[];
  tags?: string[];
  categorySlug?: string;
  /** Tồn của SP không biến thể. SP có biến thể quản tồn theo từng SKU nên bỏ qua khi sửa. */
  stock?: number;
  /** Tồn lúc mở form: chỉ áp phần CHÊNH LỆCH, đơn bán ra trong lúc đang sửa không bị cộng ngược lại. */
  stockWas?: number;
  featured?: boolean;
  flashSale?: boolean;
  flashSaleStartsAt?: Date | null;
  flashSaleEndsAt?: Date | null;
  published?: boolean;
  variants?: Product["variants"];
  /** Giá riêng / tồn theo nhãn biến thể ("Đen / S"). Nhãn không gửi = giữ nguyên. */
  skus?: { label: string; price?: number | null; costPrice?: number | null; stock?: number; stockWas?: number }[];
  attrs?: Record<string, string>;
  unit?: "cai" | "kg";
  weightGrams?: number;
};

const MAX_SKUS = 100;

/** Tạo biến thể còn thiếu, xóa biến thể không còn trong cấu hình. Biến thể đang có giữ nguyên tồn và giá. */
async function syncSkusTx(tx: Prisma.TransactionClient, productId: string, labels: string[], initialStock: number) {
  const gone = await tx.sku.findMany({ where: { productId, label: { notIn: labels } }, select: { id: true, label: true } });
  if (gone.length) {
    // Xóa biến thể đang nằm trong đơn chưa xong thì hủy đơn sẽ hoàn tồn sai chỗ.
    const busy = await tx.orderItem.findFirst({
      where: { skuId: { in: gone.map((g) => g.id) }, order: { status: { notIn: ["completed", ...VOID_ORDER_STATUSES] } } },
      select: { variantLabel: true, order: { select: { code: true } } },
    });
    if (busy) throw new Error(`Biến thể "${busy.variantLabel}" đang nằm trong đơn ${busy.order.code} chưa xong — xử lý đơn trước khi xóa`);
    await tx.sku.deleteMany({ where: { id: { in: gone.map((g) => g.id) } } });
  }
  // SP mới: chia đều tồn ban đầu cho các SKU. SP cũ: SKU mới bắt đầu từ 0.
  const initial = Math.floor(initialStock / Math.max(1, labels.length));
  await tx.sku.createMany({ data: labels.map((label) => ({ productId, label, stock: initial })), skipDuplicates: true });
  await tx.warehouseStock.deleteMany({ where: { productId, skuKey: { notIn: labels.length ? labels : [""] } } });
}

/** Admin chỉnh tồn: cộng/trừ chênh lệch, không cho âm, ghi sổ kho và đồng bộ kho mặc định. */
async function adjustStockTx(tx: Prisma.TransactionClient, productId: string, sku: { id: string; label: string } | null, delta: number) {
  if (!delta) return;
  const enough = { stock: { gte: -delta } };
  const change = { stock: { increment: delta } };
  const hit = sku
    ? await tx.sku.updateMany({ where: { id: sku.id, ...enough }, data: change })
    : await tx.product.updateMany({ where: { id: productId, ...enough }, data: change });
  if (hit.count !== 1) throw new Error(`Tồn${sku ? ` "${sku.label}"` : ""} vừa thay đổi do có đơn mới — tải lại trang rồi sửa`);
  await tx.stockMovement.create({ data: { productId, skuId: sku?.id, delta, reason: "adjust", ref: "admin" } });
  const wh = await tx.warehouseStock.findFirst({
    where: { productId, skuKey: sku?.label ?? "", warehouse: { isDefault: true } },
    select: { id: true, stock: true },
  });
  if (wh) await tx.warehouseStock.update({ where: { id: wh.id }, data: { stock: Math.max(0, wh.stock + delta) } });
}

/**
 * Tạo / sửa sản phẩm. Khi SỬA (có `id`): trường `undefined` = GIỮ NGUYÊN giá trị trong DB —
 * form/Excel chỉ gửi vài trường không được phép xóa biến thể, giá gốc, lịch flash sale, đơn vị, ảnh.
 * Muốn xóa thì gửi tường minh (`null`, `[]`, `{}`).
 */
export async function upsertProduct(data: ProductInput) {
  const current = data.id
    ? await prisma.product.findUnique({ where: { id: data.id }, include: { skus: true } })
    : null;
  if (data.id && !current) throw new Error("Không tìm thấy sản phẩm");
  if (!data.slug.trim() || !data.name.trim()) throw new Error("Thiếu tên hoặc đường dẫn sản phẩm");
  if (!current && data.price === undefined) throw new Error("Thiếu giá sản phẩm");
  for (const [label, n] of [["Giá", data.price], ["Tồn", data.stock], ["Giá gốc", data.compareAtPrice], ["Giá vốn", data.costPrice]] as const) {
    if (n != null && (!Number.isSafeInteger(n) || n < 0)) throw new Error(`${label} không hợp lệ`);
  }

  let categoryId = current?.categoryId;
  if (!current || data.categorySlug !== undefined) {
    const category = await prisma.category.findUnique({ where: { slug: data.categorySlug || "" } });
    if (!category) throw new Error("Danh mục không tồn tại");
    categoryId = category.id;
  }

  const labels = data.variants ? cartesianLabels(data.variants) : [];
  if (labels.length > MAX_SKUS) throw new Error(`Tối đa ${MAX_SKUS} biến thể mỗi sản phẩm`);
  if (new Set(labels).size !== labels.length) throw new Error("Phân loại có lựa chọn trùng nhau");
  const hadSkus = Boolean(current?.skus.length);
  const hasSkus = data.variants ? labels.length > 0 : hadSkus;
  const text = {
    subtitle: data.subtitle ?? current?.subtitle ?? "",
    description: data.description ?? current?.description ?? "",
    tags: data.tags?.join(",") ?? current?.tags ?? "",
    attrsJson: data.attrs ? JSON.stringify(data.attrs) : (current?.attrsJson ?? "{}"),
  };
  const attrs = parseJson<Record<string, string>>(text.attrsJson, {});
  // Prisma bỏ qua key `undefined` khi update, dùng default của schema khi create.
  const payload = {
    slug: data.slug,
    name: data.name,
    ...text,
    price: data.price,
    compareAtPrice: data.compareAtPrice,
    costPrice: data.costPrice,
    optionsJson: data.variants ? JSON.stringify(data.variants) : undefined,
    searchText: normVi(
      [data.name, text.subtitle, text.description, text.tags.split(",").join(" "), Object.entries(attrs).map(([k, v]) => `${k} ${v}`).join(" ")].join(" "),
    ),
    // SP mới ghi thẳng; SP cũ điều chỉnh tồn trong transaction bên dưới (theo chênh lệch).
    stock: current ? undefined : data.stock,
    featured: data.featured,
    flashSale: data.flashSale,
    flashSaleStartsAt: data.flashSaleStartsAt,
    flashSaleEndsAt: data.flashSaleEndsAt,
    published: data.published,
    unit: data.unit,
    weightGrams: data.weightGrams,
  };

  const row = await prisma.$transaction(async (tx) => {
    const saved = current
      ? await tx.product.update({ where: { id: current.id }, data: { ...payload, categoryId } })
      : await tx.product.create({
          data: {
            id: `p-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
            ...payload,
            price: data.price!,
            categoryId: categoryId!,
          },
        });

    if (data.images) {
      await tx.productImage.deleteMany({ where: { productId: saved.id } });
      const alts = data.imageAlts || [];
      await tx.productImage.createMany({
        data: data.images.map((url, sort) => ({ productId: saved.id, url, sort, alt: alts[sort] || "" })),
      });
    }

    if (data.variants) await syncSkusTx(tx, saved.id, labels, current ? 0 : (data.stock ?? 0));
    for (const s of data.skus ?? []) {
      const sku = await tx.sku.findUnique({ where: { productId_label: { productId: saved.id, label: s.label } } });
      if (!sku) throw new Error(`Không có biến thể "${s.label}"`);
      await tx.sku.update({ where: { id: sku.id }, data: { price: s.price, costPrice: s.costPrice } });
      if (s.stock !== undefined) await adjustStockTx(tx, saved.id, sku, s.stock - (s.stockWas ?? sku.stock));
    }
    if (current && !hasSkus) {
      if (hadSkus) {
        // Bỏ phân loại: gộp về 1 dòng tồn của sản phẩm.
        const merged = data.stock ?? current.skus.reduce((n, k) => n + k.stock, 0);
        await tx.product.update({ where: { id: saved.id }, data: { stock: merged } });
      } else if (data.stock !== undefined) {
        await adjustStockTx(tx, saved.id, null, data.stock - (data.stockWas ?? current.stock));
      }
    }

    return tx.product.findUniqueOrThrow({ where: { id: saved.id }, include: productInclude });
  });

  revalidateTag(`catalog:${getTenantSchema()}`, "max");
  // Đồng bộ dòng tồn kho còn thiếu cho kho mặc định (không chặn lưu SP nếu kho lỗi).
  try {
    const { ensureWarehouseStock } = await import("@/server/warehouse");
    await ensureWarehouseStock(row.id);
  } catch {
    /* bỏ qua */
  }
  return toProduct(row);
}

export async function setProductPublished(id: string, published: boolean) {
  await prisma.product.update({ where: { id }, data: { published } });
  revalidateTag(`catalog:${getTenantSchema()}`, "max");
}

export async function deleteProduct(id: string) {
  const used = await prisma.orderItem.count({ where: { productId: id } });
  if (used) {
    await setProductPublished(id, false);
    return { hidden: true };
  }
  await prisma.product.delete({ where: { id } });
  revalidateTag(`catalog:${getTenantSchema()}`, "max");
  return { deleted: true };
}

export async function upsertCategory(data: {
  id?: string;
  slug: string;
  name: string;
  description?: string;
  image?: string;
}) {
  const payload = {
    slug: data.slug,
    name: data.name,
    description: data.description || "",
    image: data.image || "",
  };
  const row = data.id
    ? await prisma.category.update({ where: { id: data.id }, data: payload })
    : await prisma.category.create({ data: payload });
  revalidateTag(`catalog:${getTenantSchema()}`, "max");
  return toCategory(row);
}

export async function deleteCategory(id: string) {
  const n = await prisma.product.count({ where: { categoryId: id } });
  if (n) throw new Error("Danh mục còn sản phẩm");
  await prisma.category.delete({ where: { id } });
  revalidateTag(`catalog:${getTenantSchema()}`, "max");
}
