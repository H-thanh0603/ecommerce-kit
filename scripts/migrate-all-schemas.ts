import { execSync } from "node:child_process";
import { platformDb } from "../src/server/platform-db";
import { slugSchema } from "../src/server/tenant";

/**
 * Migrate toàn bộ schema: public + platform + mọi tenant active.
 * Idempotent (T5): đã migrate → prisma migrate deploy skip, chạy 2 lần exit 0.
 * Schema tenant chưa tồn tại (row /platform UI tạo trước) → prisma tự CREATE rồi migrate.
 */
async function main() {
  const base = (process.env.DATABASE_URL || "").split("?")[0];
  if (!base) throw new Error("Thiếu DATABASE_URL");
  const migrate = (schema: string) => {
    console.log(`migrate → ${schema}`);
    execSync("npx prisma migrate deploy", {
      env: { ...process.env, DATABASE_URL: `${base}?schema=${schema}` },
      stdio: "inherit",
    });
  };

  // platform phải có bảng Tenant trước khi đọc danh sách shop — DB mới tinh chưa có gì.
  migrate("public");
  migrate("platform");

  const tenants = await platformDb.tenant.findMany({ where: { active: true }, select: { slug: true } });
  const slugs = tenants.map((t) => {
    const parsed = slugSchema.safeParse(t.slug);
    if (!parsed.success) throw new Error(`Slug tenant sai trong platform DB: ${t.slug}`);
    return parsed.data;
  });
  for (const s of new Set(slugs)) migrate(s);
  await platformDb.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
