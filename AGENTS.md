# AGENTS.md — làm việc với khung ecommerce-kit

> Quy ước cho agent (người + AI) khi sửa repo này. Đọc file này trước khi code.

**Trước khi làm UI admin / API / logic tiền-tồn, đọc thêm [docs/PRODUCT_ENGINEERING_RULES.md](docs/PRODUCT_ENGINEERING_RULES.md)** —
bộ rule có ID (DATA/UI/BE/DB/SEC/AI) về biểu đồ, bảng, idempotency, state machine, audit…

## Lệnh

```bash
npm run dev                 # chạy local (Postgres ek)
npm test                    # vitest (DB thật Postgres (ek), test phải idempotent)
npx tsc --noEmit            # kiểm tra kiểu
npm run build               # build production (E2E chạy trên build này, KHÔNG chạy trên dev)
E2E_URL=http://localhost:3100 npm run test:e2e
npx prisma migrate dev --name <ten>   # đổi schema (public) — chạy migrate:all để phủ tenant
npm run migrate:all         # migrate mọi schema: public + platform + mọi tenant active
npm run tenant:create <slug> <ten> <host1,host2>   # shop mới: row + CREATE SCHEMA + migrate + seed
npm run platform:admin <email> <password≥8>        # super-admin cho /platform
set -a; . ./.env; set +a; npm run bench            # benchmark COD risk + dự báo nhập (schema tạm 30k đơn, tự xoá)
```

Nhật ký đợt nâng cấp gần nhất + số đo + còn tồn: `docs/PROGRESS.md`.

## Kiến trúc

- `src/config/site.ts` — default cấu hình (brand/theme/flags). DB `SiteSetting` ghi đè lúc chạy.
  Quy ước hiệu lực: **tiền + tồn + ship + mail đọc DB ngay** (`isFeatureOn`, `getEffectiveSiteConfig`);
  **ẩn/hiện giao diện đọc file lúc build** (`isEnabled`, `isModuleOn`).
  Server KHÔNG gọi `isEnabled`/`isModuleOn` (client-only) — luôn dùng `isFeatureOn` (DB, hiệu lực ngay).
- Lõi chia 4 module, KHÔNG thêm logic chéo:
  - `src/server/catalog.ts` — danh mục/SP/bài viết/review (đọc + CRUD)
  - `src/server/coupon.ts` — mã giảm giá
  - `src/server/cart.ts` — giỏ/wishlist (đồng bộ user)
  - `src/server/order.ts` — đơn/checkout (transaction trừ tồn SKU + kho, coupon, ship, điểm)
  - `src/server/commerce.ts` — facade re-export, không viết logic mới ở đây
- Module phụ mỗi cái 1 file `src/server/<ten>.ts`: `payments`, `vnpay`, `momo`, `shipping` (GHN),
  `membership`, `warehouse`, `invoice`, `booking`, `excel`, `mail`, `settings`, `storage`, `auth`,
  `cod-risk` (chống bom hàng — thuật toán pure ở `src/lib/cod-risk.ts`), `restock` (dự báo nhập — pure ở `src/lib/forecast.ts`).
- Thuật toán thuần (không Prisma) đặt ở `src/lib/<ten>.ts` để UI client import được + test không cần DB;
  phần đọc DB ở `src/server/<ten>.ts`.
- Thanh toán mới = thêm `PaymentProvider` vào `src/server/payments.ts` (xem `momo.ts` làm mẫu:
  `buildXxxPayUrl` + `verifyXxx` + `handleXxxIpn` pure + route `ipn`/`return` + test).
- Type dùng chung client-an-toàn đặt ở `src/config/site.ts` (`EffectiveSite`) và `src/types/`.
  KHÔNG import module chứa Prisma vào component client (build sẽ vỡ).
- Multi-tenant (schema-per-tenant Postgres): Host → schema qua ALS (`src/server/tenant-context.ts`,
  `tenant.ts`); bảng platform (`Tenant`, `TenantDomain`, `PlatformAdmin`) nằm schema `platform`,
  truy cập qua `src/server/platform-db.ts`. Module `platform` KHÔNG nằm trong 4 file lõi —
  không viết logic commerce ở đó, cũng không đưa tenant/platform vào `commerce.ts`.

## Phân quyền admin

- Server page `/admin/<x>` đọc DB trực tiếp → dòng sau `enterTenant(...)` phải là
  `if (!(await requireStaff("/admin/<x>"))) notFound();` (test `admin-area-guard.test.ts` đọc source bắt thiếu).
  Proxy cũng chặn nhân viên ngoài vai theo `canAccessAdminArea`. Trang mới cho nhân viên → thêm vào `ROLE_PATHS`.

## Quy tắc test

- Test DB phải tự dọn (email/code duy nhất theo timestamp, xóa sau test) và nạp lại tồn
  (`restock()` trong `commerce-order.test.ts`) vì DB Postgres (ek) dùng chung.
  Vitest chạy các file song song → mỗi file test checkout dùng 1 SP riêng
  (p1: commerce-order, p2: giftcard, p10: cod-risk-guard) để không giành tồn nhau.
- Nhiều test dùng chung SĐT `0900000000` → test liên quan lịch sử SĐT (COD risk) phải sinh SĐT riêng theo timestamp.
- Test bắt hit webhook / mail phải lọc theo payload của chính test (file khác tạo đơn song song cũng bắn event).
- Đọc ngày giờ bằng raw SQL: so với `${date.toISOString()}::timestamp` và đọc `EXTRACT(EPOCH ...)` — DB dev đặt
  TimeZone `Asia/Ho_Chi_Minh`, bind `Date` trực tiếp lệch 7 giờ (xem `restock.ts` + test biên cửa sổ).
- Session JWT tự ký (debug/curl) phải có `tenantSlug` (`"public"` cho shop gốc) — thiếu là `getSession()` trả null.
- Logic tiền/tồn/webhook bắt buộc có test: coupon, guard hết hàng, IPN (dùng store giả),
  VAT, gift card, returns.
- E2E (`e2e/`) chạy trên production build + Chrome hệ thống (`channel: "chrome"`),
  chặn ảnh remote, `workers: 1`.
- KHÔNG ghi ngày giờ bằng raw SQL (định dạng thời gian mỗi DB khác nhau) —
  Prisma tự serialize đúng. Cần backdate trong test thì set tay qua Prisma update
  (`prisma.xxx.update({ data: { updatedAt: old } })` — xem `abandoned.test.ts`).

## Khi thêm module theo khách

1. Thêm flag vào `site.features` + đăng ký `src/lib/modules.ts`.
2. Tạo `src/server/<ten>.ts` riêng, không đụng 4 file lõi.
3. Cài đặt runtime (nếu có) vào `SiteSetting` qua `src/server/settings.ts` + form `/admin/cai-dat`.
4. Viết test cho mọi nhánh tiền/tồn.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
