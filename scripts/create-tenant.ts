import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { createTenant } from "../src/server/platform-db";
import { parseHost, slugSchema } from "../src/server/tenant";
import { getPreset, isPresetId, PRESET_IDS } from "../src/presets";

/**
 * Tạo tenant: platform row → CREATE SCHEMA → migrate deploy → seed → cấu hình preset + brand.
 * Idempotent (T5): slug/domain đã có → createTenant reject, exit 1 (fail sạch).
 */
const argv = process.argv.slice(2);
const presetIdx = argv.indexOf("--preset");
const presetFlag = presetIdx >= 0 ? argv[presetIdx + 1] : undefined;
const positional = argv.filter((_, i) => i !== presetIdx && i !== presetIdx + 1);
const [slug, name, hostsArg] = positional;
if (!slug || !name || !hostsArg) {
  console.error(`Usage: tsx scripts/create-tenant.ts <slug> <ten> <host1,host2> [--preset ${PRESET_IDS.join("|")}]`);
  process.exit(1);
}
if (presetFlag && !isPresetId(presetFlag)) {
  console.error(`Preset "${presetFlag}" không hợp lệ. Chọn: ${PRESET_IDS.join(", ")}`);
  process.exit(1);
}
const preset = presetFlag ? getPreset(presetFlag) : null;
// Slug thành tên schema SQL — chèn thẳng vào CREATE SCHEMA/DATABASE_URL,
// dùng cùng slugSchema với platform (chống SQL injection qua argv).
const parsed = slugSchema.safeParse(slug);
if (!parsed.success) {
  console.error(`Slug "${slug}" không hợp lệ (slugSchema): chỉ a-z/số/gạch dưới, 2–41 ký tự`);
  process.exit(1);
}
const base = (process.env.DATABASE_URL || "").split("?")[0];
if (!base) {
  console.error("Thiếu DATABASE_URL");
  process.exit(1);
}

async function main() {
  await createTenant({ slug, name, hosts: hostsArg.split(",").map(parseHost) });
  const root = new PrismaClient({ datasources: { db: { url: base } } });
  await root.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${slug}"`);
  await root.$disconnect();
  execSync("npx prisma migrate deploy", {
    env: { ...process.env, DATABASE_URL: `${base}?schema=${slug}` },
    stdio: "inherit",
  });
  execSync("npx tsx prisma/seed.ts", {
    env: {
      ...process.env,
      DATABASE_URL: `${base}?schema=${slug}`,
      ...(preset ? { SITE_PRESET: preset.id } : {}),
    },
    stdio: "inherit",
  });
  // Seed không ghi SiteSetting — homepage đọc brand/theme/home từ đó; set theo tenant & preset
  // (không qua saveSiteSettings: next/cache ngoài runtime Next).
  const tenantDb = new PrismaClient({ datasources: { db: { url: `${base}?schema=${slug}` } } });
  const settings: Array<[string, unknown]> = [
    [
      "brand",
      preset
        ? { ...preset.brand, name, logoText: name.slice(0, 40) }
        : { name, logoText: name.slice(0, 40) },
    ],
  ];
  if (preset) {
    settings.push(
      ["theme", preset.theme],
      ["home", preset.home],
      ["shipping", preset.shipping],
      ["features", preset.features],
    );
  }
  for (const [key, value] of settings) {
    const serialized = JSON.stringify(value);
    await tenantDb.siteSetting.upsert({
      where: { key },
      create: { key, value: serialized },
      update: { value: serialized },
    });
  }
  await tenantDb.$disconnect();
  console.log(`OK tenant ${slug}${preset ? ` (preset=${preset.id})` : ""} — domain: ${hostsArg}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
