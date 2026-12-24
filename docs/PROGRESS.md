# PROGRESS — đợt 2026-12-24

Đợt trước (2026-11-30) giữ nguyên bên dưới.

## Đã làm

- **Dữ liệu sản phẩm:** sửa sản phẩm không còn làm mất biến thể, giá gốc, hạn sale; Excel đúng cột.
  Admin quản lý biến thể, giá riêng, giá vốn; sửa tồn chỉ áp phần chênh lệch (`adjustStockTx`).
- **Đơn hàng:** thêm `returning` (chưa cộng tồn) và `returned` (đã cộng tồn). Lọc doanh thu bằng `VOID_ORDER_STATUSES`,
  không so tay với `"cancelled"`. Đơn COD / chuyển khoản không còn tự hủy sau 24h. Khách chỉ thấy đơn vãng lai sau khi xác minh email.
- **Thanh toán:** mọi cổng chốt tiền qua `payment-settle.ts`; tiền về đơn đã đóng thì mở phiếu hoàn và báo shop;
  mỗi lần trả một mã giao dịch; mỗi shop một bộ khóa (`tenantEnv`, hậu tố `__<SLUG>`); server chặn phương thức đã tắt.
- **GHN:** webhook `/api/shipping/ghn/webhook`; vận đơn do shop trả phí ship vì tổng đơn đã gồm ship.
- **Báo cáo lãi:** `/admin/loi-nhuan`. Giá vốn chụp vào `OrderItem.costPrice` lúc bán. `toProduct` cố ý không có giá vốn
  vì nó ra API công khai; màn admin dùng `withCosts`.
- **SEO:** sitemap đủ sản phẩm theo từng shop, title / canonical / noindex từng trang.
- **CI / Docker:** migrate đủ public + platform trên DB trống, image build được.

## Chưa kiểm chứng

- Chưa gọi sandbox thật của VNPay, MoMo, PayOS, Stripe, SePay, GHN; mới test bằng phản hồi giả theo tài liệu của họ.
- GHN: mất / hỏng hàng và giao một phần chỉ báo shop, không tự sửa đơn. Tạo vận đơn vẫn phải gõ tay mã quận / phường.

---

# PROGRESS — đợt nâng cấp 2026-11-30

Nhật ký làm việc + quyết định + số đo cho đợt này. Đọc cùng `docs/AUDIT_REPORT.md` (audit 09/2026)
và `docs/PRODUCT_ENGINEERING_RULES.md`. Đợt sau nối tiếp ở mục **Còn tồn**.

## 1. Baseline đo được trước khi sửa (HEAD `796e742`)

| Kiểm tra | Kết quả |
|---|---|
| `npx tsc --noEmit` | sạch |
| `npx vitest run` | **201/202** — `tenant-api.test.ts` đỏ (test còn tìm `requireAdmin()` sau khi layout đổi sang `requireStaff()`) |
| `npm run lint` | **6 error** (`react-hooks/set-state-in-effect`) + 8 warning |
| E2E (`playwright`, build prod) | **2 đỏ**: palette ⌘K (overlay không có `role="dialog"`), gợi ý tìm kiếm (`#d-search` không còn tồn tại) |
| `npm audit --omit=dev` | **1 critical** (`next` 16.3.8: 2 lỗ RCE không cần đăng nhập — GHSA-2464-fhr4-w9xw, GHSA-673q-mjm6-r5xr) + 4 high + 2 moderate |
| Phân quyền | Nhân viên `marketing` mở thẳng `/admin/khach-hang`, `/admin/don-hang` **xem được toàn bộ PII khách** (server page đọc DB trực tiếp, chỉ layout check `requireStaff()` không theo vai) |

## 2. Đã làm

### 2.1 Tính năng đặc trưng: COD Risk Shield — chống "bom hàng"

**Vấn đề thật:** VECOM công bố 8–12% đơn COD bị từ chối nhận (tới ~20% vùng xa); mỗi đơn bom mất phí ship 2 chiều
+ chi phí quảng cáo (ví dụ The Data Way: shop 400 đơn/tháng ≈ 3,4 triệu đ/tháng). Kit cũ không có công cụ nào cho việc này.

- `src/lib/cod-risk.ts` (pure, client-safe): xác suất bom = log-odds cộng dồn, **mọi điểm đều có lý do hiển thị**.
  - Lịch sử khách: hậu nghiệm **Beta-Binomial** (số đơn từ chối nhận vs hoàn tất của SĐT/email), prior = tỉ lệ bom
    thực của shop co về 10% bằng **empirical Bayes** khi shop ít dữ liệu.
  - Tín hiệu: SĐT sai đầu số di động VN, tên rác, địa chỉ mơ hồ, đặt dồn 24h, thói quen huỷ sớm, khách mới + đơn giá trị cao, khách vãng lai.
  - Trọng số tín hiệu là **heuristic có chủ đích, chưa học từ dữ liệu** — ghi rõ, không quảng cáo là "AI".
  - "Bom" = đơn huỷ **sau khi đã đi giao** (có vận đơn GHN hoặc từng chuyển `→ shipping` trong OrderEvent).
- `src/server/cod-risk.ts`: chấm batch (số query cố định, không N+1), chấm lúc checkout (giá lấy từ DB), hàng đợi "cần gọi xác nhận".
- UI admin: badge rủi ro trên danh sách đơn (chỉ đơn chưa giao), panel chi tiết có thanh xác suất + lý do + **tổn thất kỳ vọng**
  (p × phí ship 2 chiều) + nút `tel:` / Zalo; dashboard có khối "Gọi xác nhận trước khi giao" xếp theo tổn thất kỳ vọng.
- Checkout guard (flag `codRiskGuard`, **mặc định OFF**): đơn COD rủi ro cao → `409 COD_PREPAY_REQUIRED`, client ẩn COD và tự chọn
  phương thức trả trước, giữ nguyên form. Không lộ lý do (chống lách / dò lịch sử SĐT người khác). Shop chỉ bật COD thì không chặn.
- SĐT VN được chuẩn hoá `0xxxxxxxxx` khi ghi đơn mới (route, không đụng `order.ts`); đơn cũ vẫn khớp qua `phoneVariants`.

### 2.2 Dự báo nhập hàng (thay ngưỡng tồn cố định)

Dashboard cũ báo "dưới 15" trong khi code dùng ngưỡng 5 — và ngưỡng cố định không biết SP nào bán nhanh.

- `src/lib/forecast.ts`: **Croston + hiệu chỉnh Syntetos–Boylan (SBA)** — chuẩn cho cầu lác đác của shop nhỏ (nhiều ngày 0 đơn);
  tồn an toàn `Z·σ·√L` (95%), điểm đặt hàng, lượng gợi ý order-up-to (lead + 14 ngày), phân loại hết / gấp / đến lúc đặt / tồn chết / tồn nhiều.
- `/admin/nhap-hang`: KPI (cần đặt, **vốn đọng theo giá bán**), lọc, chọn thời gian hàng về 3/7/14/30 ngày, **CSV đặt hàng nhà cung cấp**
  (`/api/restock`, BOM UTF-8, chặn CSV formula injection). Dashboard dùng dự báo khi bật flag `restockForecast`.
- Giới hạn ghi trên UI: ngày hết hàng làm cầu bị kiểm duyệt (dự báo thấp hơn thực), chưa có mùa vụ, theo SP chưa theo SKU.

### 2.3 Bảo mật

- **Next 16.3.8 → 16.4.6** (bản vá non-major, phát hành 2026-11-09 — đã qua 7 ngày): đóng 2 critical RCE + 1 high DoS + 6 moderate.
- **Lỗ phân quyền nhân viên**: proxy chặn nhân viên vào trang ngoài vai (redirect về trang của vai) + mỗi server page admin tự
  `requireStaff("/admin/<trang>")` (defense in depth). Test đọc source bắt mọi server page mới phải có guard; test proxy đã xác nhận đỏ trước khi sửa.

### 2.4 Chất lượng

- Lint: 6 error → **0** (đổi sang state suy ra lúc render: kết quả tìm gắn với `term`, không setState đồng bộ trong effect — đồng thời hết nháy kết quả cũ).
- A11y: palette ⌘K và dialog tìm kiếm có `role="dialog"` + `aria-modal` + nhãn.
- Sửa 2 E2E lệch markup + 1 unit test lệch RBAC; sửa test webhook flaky (đếm mọi hit trên endpoint toàn cục trong khi file khác tạo đơn song song).
- Index mới (migration `20261130100000_order_risk_indexes`): `Order(phone)`, `Order(paymentMethod, status, createdAt)`; đã `migrate:all`.

## 3. Quyết định (và vì sao)

| Quyết định | Lý do |
|---|---|
| Chấm rủi ro bằng thống kê giải thích được, **không dùng LLM** | Cần chạy mỗi checkout (≈10ms, 0 đồng), quyết định có lý do kiểm toán được, không gửi PII ra ngoài. LLM không thêm giá trị cho bài toán đếm lịch sử + quy tắc. |
| Không lưu điểm rủi ro vào `Order` | Lịch sử khách thay đổi sau khi đặt (đơn khác bị bom) → điểm tính lúc xem luôn đúng hiện tại; tránh migration cột + backfill. Đổi lại: không lọc/sort theo rủi ro ở DB (dùng hàng đợi dashboard). |
| Guard checkout mặc định OFF | Chặn COD là chính sách kinh doanh; shop tự bật ở `/admin/cai-dat` sau khi xem điểm chấm trên đơn thật. |
| Croston–SBA thay vì trung bình động / ML | Chuẩn học thuật cho intermittent demand (Croston 1972; Syntetos & Boylan 2005), O(n), không cần huấn luyện, chạy được cho shop vài chục đơn/tháng. |
| Forecast đọc bằng 1 JOIN raw (`$queryRaw`) | Prisma relation lồng tách thành 2 query + `IN` hàng chục nghìn id. Ngày giờ so bằng chuỗi ISO ép `::timestamp` + đọc epoch → **không phụ thuộc TimeZone session** (DB dev đặt `Asia/Ho_Chi_Minh`; bản ngây thơ mất 1 ngày bán — test biên cửa sổ bắt được, đã xác nhận đỏ). |
| Cache tỉ lệ bom nền 10 phút / tenant | Tỉ lệ 365 ngày đổi rất chậm; bỏ 2 count khỏi mỗi checkout. |
| Không nâng Prisma 7 / đổi exceljs | Advisory còn lại nằm ở toolchain Prisma (build-time) và `exceljs→uuid` (moderate); fix là breaking/major — cần đợt riêng có test migration. |

Nghiên cứu đã dùng: số liệu VECOM qua Tuổi Trẻ/NLĐ (07/2025) và The Data Way (08/2026); Croston (1972), Syntetos & Boylan (2005).
Danh mục `fluyeporlaweb/ai-agent-tools` đã xem (MCP server, coding agent, browser automation…) — không tích hợp công cụ nào vào
sản phẩm vì hai tính năng là thuật toán thống kê tất định; phía quy trình đã dùng Playwright + Chrome hệ thống để kiểm UI thật.

## 4. Số đo

`npm run bench` (schema Postgres tạm, tự xoá) — 30.000 đơn · 7.500 khách · 300 SP · 21.429 OrderEvent, máy dev local:

| Thao tác | Trước tối ưu p50 / p95 | Sau p50 / p95 |
|---|---|---|
| `assessCheckoutCodRisk` (mỗi checkout COD) | 243 / 484 ms | **9 / 13 ms** |
| `assessCodRiskForOrders` (20 đơn / trang admin) | 101 / 390 ms | **27 / 55 ms** |
| `codConfirmQueue` (quét 100 đơn mở, dashboard) | 115 / 390 ms | **77 / 155 ms** |
| `restockPlans` (56 ngày, 300 SP) | 302 / 375 ms | **100 / 260 ms** |

DB dev hiện tại (512 đơn): 19 / 29 / 5 ms. Trang admin trên build prod (curl, có cookie): `/admin` 0,35s · `/admin/don-hang` 0,21s · `/admin/nhap-hang` 0,08s.

## 5. Kiểm chứng cuối

| Kiểm tra | Kết quả |
|---|---|
| `npx tsc --noEmit` | sạch |
| `npx vitest run` | **232/232** (58 file; 3 lần liên tiếp xanh) — +30 test mới |
| `npm run lint` | **0 error**, 6 warning (e2e helper không dùng, `window.location` có chủ đích) |
| `npm run build` | OK (Next 16.4.6) |
| E2E build prod | **16/16** (lần chạy nguội đầu tiên 2 test checkout timeout — chạy lại 16/16 trong 19,5s) |
| Browser thật (Chrome) | dashboard, panel đơn, `/admin/nhap-hang` desktop + 390px (bảng vừa màn hình), checkout guard: COD bị ẩn → tự chọn chuyển khoản, form giữ nguyên, không lỗi console |
| `npm audit --omit=dev` | **0 critical** (trước: 1), 4 high (toolchain Prisma), 2 moderate (exceljs/uuid) |

## 6. Tự chấm (thang 100 — có lý do, không làm tròn lên)

| Tiêu chí | Max | Trước | Sau | Căn cứ |
|---|---:|---:|---:|---|
| Giá trị thực tế | 20 | 13 | 16 | Đánh đúng 2 khoản lỗ đo được của shop VN (bom hàng, hết/đọng hàng). Chưa có số liệu shop thật chứng minh mức giảm. |
| Tính năng & khác biệt | 20 | 12 | 16 | Rộng nhưng giống Haravan/Sapo; nay có chấm rủi ro giải thích được + guard trả trước + dự báo SBA + CSV đặt hàng. |
| UI/UX | 15 | 10 | 11 | Trang mới theo design system, mobile đã kiểm, a11y dialog. Chưa audit UX toàn bộ storefront. |
| Hiệu năng | 10 | 7 | 8 | Đo ở 30k đơn, index + cache có số trước/sau. Chưa chạy Lighthouse đợt này. |
| Kiến trúc & code | 10 | 7 | 8 | Lint 0 error, pure/DB tách đôi, module riêng không đụng 4 file lõi. |
| Bảo mật | 10 | 5 | 8 | Đóng 2 RCE critical + lỗ PII nhân viên. Còn advisory toolchain Prisma / exceljs. |
| Độ ổn định | 10 | 6 | 8 | Từ 1 unit + 2 E2E đỏ, 1 test flaky → toàn xanh. E2E lần nguội còn timeout. |
| Triển khai & thương mại | 5 | 3 | 4 | Có `bench`, migration, flag bật/tắt từng module để bán theo gói. |
| **Tổng** | **100** | **63** | **79** | Chưa đạt 90 — xem mục 7. |

## 7. Còn tồn (ưu tiên giảm dần)

1. **Hiệu chỉnh trọng số COD Risk từ dữ liệu thật** (logistic regression khi shop có ≥ 500 đơn COD đã kết thúc) + đo precision/recall; hiện là heuristic.
2. **Trạng thái "giao thất bại / hoàn hàng" riêng** trong state machine — hiện "bom" suy ra từ `shipping → cancelled`; webhook GHN nên ghi lý do.
3. Danh sách chặn SĐT thủ công + lọc/sort đơn theo rủi ro ở DB (cần lưu điểm snapshot).
4. Dự báo theo SKU + giá vốn (schema chưa có `costPrice` → "vốn đọng" đang tính theo giá bán).
5. Nâng Prisma 7 (đóng 4 high toolchain) — đợt riêng, chạy `migrate:all` + toàn bộ test tenant.
6. E2E lần chạy nguội: thêm warm-up hoặc tăng timeout bước add-to-cart.
7. Lighthouse budget (`lighthouse-budget.json`) chưa chạy lại; storefront chưa audit UX toàn bộ.

## 8. Chi phí vận hành của phần mới

Không thêm dịch vụ, không gọi AI, không thêm dependency runtime. Chạy trên Postgres sẵn có: 2 index trên `Order`,
~10ms truy vấn mỗi checkout COD (chỉ khi bật guard), ~100ms mỗi lần mở dashboard/trang dự báo ở quy mô 30k đơn.
