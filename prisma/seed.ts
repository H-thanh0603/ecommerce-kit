import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { siteConfig } from "../src/config/site";
import { articles as defaultArticles, categories as defaultCategories, coupons, orders as defaultOrders, products as defaultProducts, reviews as defaultReviews } from "../src/data/catalog";
import { getPreset, isPresetId } from "../src/presets";

function normVi(raw: string) {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const prisma = new PrismaClient();

function cartesian(groups: { options: string[] }[]) {
  if (!groups.length) return [] as string[];
  return groups
    .reduce<string[][]>((acc, g) => {
      if (!acc.length) return g.options.map((o) => [o]);
      return acc.flatMap((prefix) => g.options.map((o) => [...prefix, o]));
    }, [])
    .map((p) => p.join(" / "));
}

async function main() {
  const isProd = process.env.NODE_ENV === "production";
  // Seed = xóa toàn bộ bảng demo → TUYỆT ĐỐI không chạy bừa trên production.
  if (isProd && process.env.ALLOW_SEED !== "1") {
    throw new Error(
      "Từ chối seed ở production (seed xóa toàn bộ dữ liệu). " +
        "Nếu chắc chắn (lần đầu lập DB trống), đặt ALLOW_SEED=1 rồi chạy lại.",
    );
  }
  const presetArg = process.env.SITE_PRESET || siteConfig.preset;
  const presetId = isPresetId(presetArg) ? presetArg : "fashion";
  const preset = getPreset(presetId);
  const usePresetSeed = presetId !== "fashion";
  const categories = usePresetSeed ? preset.seed.categories : defaultCategories;
  const products = usePresetSeed ? preset.seed.products : defaultProducts;
  const articles = usePresetSeed ? preset.seed.articles : defaultArticles;
  const reviews = usePresetSeed ? preset.seed.reviews : defaultReviews;
  const orders = usePresetSeed ? [] : defaultOrders;

  const adminEmail = process.env.ADMIN_EMAIL || (isProd ? "" : "admin@ekkit.vn");
  const adminPass = process.env.ADMIN_PASSWORD || (isProd ? "" : "admin123");
  if (isProd) {
    if (!adminEmail || !adminPass || adminPass === "admin123") {
      throw new Error(
        "Production yêu cầu ADMIN_EMAIL + ADMIN_PASSWORD mạnh (không dùng được admin123). " +
          "Đặt trong .env rồi chạy lại — seed TỪ CHỐI tạo tài khoản admin mặc định.",
      );
    }
  }

  await prisma.booking.deleteMany();
  await prisma.bookingService.deleteMany();
  await prisma.invoice.deleteMany();
  await prisma.warehouseStock.deleteMany();
  await prisma.warehouse.deleteMany();
  await prisma.couponRedemption.deleteMany();
  await prisma.cartLine.deleteMany();
  await prisma.wishlistItem.deleteMany();
  await prisma.stockMovement.deleteMany();
  await prisma.passwordReset.deleteMany();
  await prisma.mailLog.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.review.deleteMany();
  await prisma.sku.deleteMany();
  await prisma.productImage.deleteMany();
  await prisma.product.deleteMany();
  await prisma.category.deleteMany();
  await prisma.coupon.deleteMany();
  await prisma.article.deleteMany();
  await prisma.lead.deleteMany();
  await prisma.newsletter.deleteMany();
  await prisma.orderCounter.deleteMany();
  await prisma.user.deleteMany();

  const admin = await prisma.user.create({
    data: {
      email: adminEmail,
      name: "Quản trị",
      passwordHash: await bcrypt.hash(adminPass, 10),
      role: "admin",
    },
  });

  const catRows = await Promise.all(
    categories.map((c) =>
      prisma.category.create({
        data: { id: c.id, slug: c.slug, name: c.name, description: c.description, image: c.image },
      }),
    ),
  );
  const catBySlug = new Map(catRows.map((c) => [c.slug, c]));

  const now = new Date();
  const flashEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  for (const p of products) {
    const cat = catBySlug.get(p.category);
    if (!cat) throw new Error(`Thiếu danh mục ${p.category}`);
    const labels = cartesian(p.variants || []);
    const per = labels.length ? Math.max(2, Math.floor(p.stock / labels.length)) : p.stock;
    await prisma.product.create({
      data: {
        id: p.id,
        slug: p.slug,
        name: p.name,
        subtitle: p.subtitle || "",
        description: p.description,
        price: p.price,
        compareAtPrice: p.compareAtPrice,
        tags: p.tags.join(","),
        searchText: normVi([p.name, p.subtitle || "", p.description, p.tags.join(" ")].join(" ")),
        optionsJson: JSON.stringify(p.variants || []),
        rating: p.rating,
        reviewCount: p.reviewCount,
        stock: p.stock,
        sold: p.sold,
        featured: Boolean(p.featured),
        flashSale: Boolean(p.flashSale),
        flashSaleStartsAt: p.flashSale ? new Date(now.getTime() - 86400000) : null,
        flashSaleEndsAt: p.flashSale ? flashEnd : null,
        categoryId: cat.id,
        images: { create: p.images.map((url, sort) => ({ url, sort })) },
        skus: labels.length
          ? { create: labels.map((label) => ({ label, stock: per })) }
          : undefined,
      },
    });
  }

  for (const r of reviews) {
    await prisma.review.create({
      data: {
        id: r.id,
        productId: r.productId,
        author: r.author,
        rating: r.rating,
        content: r.content,
        createdAt: new Date(r.createdAt),
      },
    });
  }

  for (const a of articles) {
    await prisma.article.create({
      data: {
        id: a.id,
        slug: a.slug,
        title: a.title,
        excerpt: a.excerpt,
        cover: a.cover,
        date: a.date,
        minutes: a.minutes,
        body: a.excerpt,
      },
    });
  }

  const ends = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
  for (const c of coupons) {
    await prisma.coupon.create({
      data: {
        code: c.code,
        type: c.type,
        value: c.value,
        minOrder: c.minOrder,
        maxUses: c.code === "WELCOME10" ? 200 : null,
        maxUsesPerUser: c.code === "WELCOME10" ? 1 : null,
        endsAt: c.code === "GIAM50K" ? ends : null,
      },
    });
  }

  let seq = 0;
  for (const o of orders) {
    seq += 1;
    await prisma.order.create({
      data: {
        id: o.id,
        code: o.code,
        seq,
        userId: o.email === admin.email ? admin.id : null,
        customer: o.customer,
        email: o.email,
        phone: o.phone,
        address: o.address,
        note: o.note || "",
        subtotal: o.subtotal,
        shippingFee: o.shippingFee,
        discount: o.discount,
        total: o.total,
        paymentMethod: o.paymentMethod,
        paymentStatus: o.status === "completed" ? "paid" : "unpaid",
        status: o.status,
        createdAt: new Date(o.createdAt),
        items: {
          create: o.items.map((i) => ({
            productId: i.productId,
            slug: i.slug,
            name: i.name,
            image: i.image,
            price: i.price,
            quantity: i.quantity,
            variantLabel: i.variantLabel || "",
          })),
        },
      },
    });
  }
  await prisma.orderCounter.create({ data: { id: "order", value: seq } });

  const wh = await prisma.warehouse.create({
    data: { code: "HCM", name: "Kho TP.HCM", address: "Q.1, TP.HCM", isDefault: true },
  });
  const allProducts = await prisma.product.findMany({ include: { skus: true } });
  for (const p of allProducts) {
    if (p.skus.length) {
      for (const s of p.skus) {
        await prisma.warehouseStock.create({
          data: { warehouseId: wh.id, productId: p.id, skuKey: s.label, stock: s.stock },
        });
      }
    } else {
      await prisma.warehouseStock.create({
        data: { warehouseId: wh.id, productId: p.id, skuKey: "", stock: p.stock },
      });
    }
  }

  await prisma.bookingService.createMany({
    data: preset.bookingServices,
  });

  if (!usePresetSeed) {
    await prisma.product.update({
      where: { id: "p6" },
      data: { unit: "kg", price: 240_000, weightGrams: 1000 },
    });
  }

  console.log("Seed xong.", `preset=${presetId}`, "Admin:", adminEmail, isProd ? "" : "(mật khẩu: ADMIN_PASSWORD trong .env)");
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
