#!/usr/bin/env tsx
/**
 * Tách dự án khách mới từ khung (giao hàng 48h):
 *   npm run new:project -- ten-khach --preset spa --brand "Tên Shop" [--tagline "..."] [--description "..."] [--prefix SPA] [--hero <url>] [--dir ../ten-khach]
 *
 * Việc script làm:
 * 1. Copy toàn repo (trừ .git/node_modules/.next/dev.db/.env) sang thư mục đích
 * 2. Đổi package.json + package-lock.json name
 * 3. Áp preset ngành (--preset fnb|spa|clinic|tech|fashion) vào src/config/site.ts
 *    (preset, brand, theme, shipping, features, home, SEO, tài khoản nhận CK, mã đơn)
 * 4. Sinh .env mới từ .env.example với AUTH_SECRET ngẫu nhiên + SITE_PRESET
 * 5. git init ở thư mục đích & in checklist bàn giao 48h
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getPreset, isPresetId, PRESET_IDS } from "../src/presets";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = new Set([".git", "node_modules", ".next", ".env", "dev.db", "tsconfig.tsbuildinfo", "coverage"]);

function arg(flag: string, fallback: string) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

/** Bỏ dấu tiếng Việt + in hoa — dùng cho tên tài khoản ngân hàng (không nhận dấu). */
function asciiUpper(s: string) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toUpperCase();
}

const name = process.argv[2];
if (!name || name.startsWith("--")) {
  console.error(
    `Dùng: npm run new:project -- <ten-khach> [--preset ${PRESET_IDS.join("|")}] [--brand "Tên Shop"] [--tagline "..."] [--description "..."] [--prefix EK] [--hero <url>] [--dir ../ten-khach]`,
  );
  process.exit(1);
}

const presetFlag = arg("--preset", "fashion");
if (!isPresetId(presetFlag)) {
  console.error(`Preset không hợp lệ: "${presetFlag}". Hỗ trợ: ${PRESET_IDS.join(", ")}`);
  process.exit(1);
}
const preset = getPreset(presetFlag);

const brand = arg("--brand", presetFlag === "fashion" ? name : preset.brand.name);
const tagline = arg("--tagline", preset.brand.tagline);
const description = arg("--description", preset.brand.description);
const hero = arg("--hero", preset.home.image);
const target = resolve(arg("--dir", join(ROOT, "..", name)));

if (existsSync(target)) {
  console.error(`Thư mục đích đã tồn tại: ${target}`);
  process.exit(1);
}

mkdirSync(target, { recursive: true });
cpSync(ROOT, target, {
  recursive: true,
  filter: (src) => {
    const base = src.split("/").pop() || "";
    return !SKIP.has(base);
  },
});

// 1. package.json + package-lock.json
const pkgPath = join(target, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
pkg.name = name.toLowerCase().replace(/[^a-z0-9-_]/g, "-");
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
try {
  const lockPath = join(target, "package-lock.json");
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  lock.name = pkg.name;
  if (lock.packages?.[""]) lock.packages[""].name = pkg.name;
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
} catch {
  console.warn("Không tìm thấy/đọc được package-lock.json — bỏ qua bước đồng bộ lockfile.");
}

// 2. Rebrand + áp preset vào src/config/site.ts
const sitePath = join(target, "src/config/site.ts");
let site = readFileSync(sitePath, "utf8");
site = site.replace('preset: "fashion",', `preset: ${JSON.stringify(preset.id)},`);
site = site.replace('name: "Ekkit",', `name: ${JSON.stringify(brand)},`);
site = site.replace('logoText: "Ekkit",', `logoText: ${JSON.stringify(brand.slice(0, 40))},`);
site = site.replace("hello@ekkit.vn", `hello@${pkg.name}.vn`);
site = site.replace("admin@ekkit.vn", `admin@${pkg.name}.vn`);
site = site.replace('tagline: "Chọn chậm. Dùng lâu.",', `tagline: ${JSON.stringify(tagline)},`);
const desc = JSON.stringify(description);
site = site.replace('"Cửa hàng trực tuyến bán sản phẩm chọn lọc — thời trang, nhà cửa và lifestyle."', desc);
site = site.replace('"Mua sắm thời trang, nhà cửa và lifestyle. Giao hàng toàn quốc, đổi trả 7 ngày."', desc);
site = site.replace('titleTemplate: "%s · Ekkit",', `titleTemplate: "%s · ${brand}",`);
site = site.replace('defaultTitle: "Ekkit — Cửa hàng trực tuyến",', `defaultTitle: "${brand} — ${preset.industry}",`);
site = site.replace('accountName: "CONG TY EKKIT",', `accountName: "CONG TY ${asciiUpper(brand)}",`);

// Màu theme theo preset
for (const [k, hex] of Object.entries(preset.theme)) {
  site = site.replace(new RegExp(`(${k}:\\s*)"#[0-9a-fA-F]{6}"`), `$1${JSON.stringify(hex)}`);
}

// Shipping theo preset
site = site.replace(/freeFrom:\s*\d[\d_]*,/, `freeFrom: ${preset.shipping.freeFrom},`);
site = site.replace(/defaultFee:\s*\d[\d_]*,/, `defaultFee: ${preset.shipping.defaultFee},`);
site = site.replace(/innerCityFee:\s*\d[\d_]*,/, `innerCityFee: ${preset.shipping.innerCityFee},`);
site = site.replace(/estimatedDays:\s*"[^"]*",/, `estimatedDays: ${JSON.stringify(preset.shipping.estimatedDays)},`);

// Feature flags theo preset
for (const [k, v] of Object.entries(preset.features)) {
  site = site.replace(new RegExp(`(${k}:\\s*)(true|false),`), `$1${String(Boolean(v))},`);
}

// Home block & hero preset
site = site.replace('eyebrow: "Cửa hàng chọn lọc",', `eyebrow: ${JSON.stringify(preset.home.eyebrow)},`);
site = site.replace('imageAlt: "Cửa hàng",', `imageAlt: ${JSON.stringify(preset.home.imageAlt)},`);
site = site.replace('heroPreset: "webgl",', `heroPreset: ${JSON.stringify(preset.home.heroPreset ?? "openhero")},`);
site = site.replace(
  /blocks:\s*\[[^\]]+\],/,
  `blocks: ${JSON.stringify(preset.home.blocks)},`,
);
if (hero) {
  site = site.replace(/image: "https:\/\/images\.unsplash\.com\/[^"]+"/, `image: ${JSON.stringify(hero)}`);
}

// Tiền tố mã đơn
const prefix =
  (
    arg("--prefix", "") ||
    name.replace(/[^a-z0-9]+/g, " ").trim().split(" ")[0] ||
    "EK"
  )
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, 4) || "EK";
site = site.replace('codePrefix: "EK",', `codePrefix: ${JSON.stringify(prefix)},`);
writeFileSync(sitePath, site);

// 3. .env mới với AUTH_SECRET ngẫu nhiên + SITE_PRESET
const example = readFileSync(join(ROOT, ".env.example"), "utf8");
const secret = randomBytes(48).toString("hex");
let env = example.replace(/^AUTH_SECRET=.*$/m, `AUTH_SECRET="${secret}"`);
if (/^SITE_PRESET=/m.test(env)) {
  env = env.replace(/^SITE_PRESET=.*$/m, `SITE_PRESET="${preset.id}"`);
} else {
  env = `SITE_PRESET="${preset.id}"\n` + env;
}
writeFileSync(join(target, ".env"), env);

// 4. git init
try {
  execSync("git init", { cwd: target, stdio: "ignore" });
} catch {
  console.warn("Không chạy được git init — hãy tự `git init` trong thư mục đích.");
}

console.log(`Xong: ${target}`);
console.log(`- preset ngành: ${preset.id} (${preset.industry}) · Schema: ${preset.schemaType}`);
console.log(`- package name: ${pkg.name}`);
console.log(`- brand: ${brand}`);
console.log(`- tiền tố mã đơn: ${prefix}- (dùng chung cho mã đơn + dò nội dung CK SePay/PayOS)`);
console.log(`- AUTH_SECRET: đã sinh ngẫu nhiên`);
console.log(`- git: đã init`);
console.log(`Checklist giao hàng 48h trong ${target}:`);
console.log(`  1. Đổi ADMIN_PASSWORD & DATABASE_URL trong .env`);
console.log(`  2. npm install && npx prisma migrate deploy && npx tsx prisma/seed.ts`);
console.log(`  3. Mở /admin/cai-dat đổi hotline, địa chỉ, STK nhận VietQR/PayOS/Stripe`);
console.log(`  4. Điền Google/Facebook OAuth & cổng thanh toán trong .env nếu khách dùng`);
console.log(`  5. Chạy npx tsc --noEmit && npm test && npm run build trước khi bàn giao`);
