/**
 * COD Risk Shield — chấm xác suất khách từ chối nhận hàng ("bom hàng") cho đơn COD.
 *
 * Pure, client-safe (không import Prisma) — dùng chung server (chấm điểm) + UI admin (hiển thị).
 *
 * Mô hình: log-odds cộng dồn, giải thích được từng điểm.
 *   logit(p) = logit(p_lịch_sử) + Σ trọng_số_tín_hiệu
 * - p_lịch_sử: hậu nghiệm Beta-Binomial của chính SĐT/email (số đơn từ chối nhận vs hoàn tất),
 *   prior = tỉ lệ bom thực tế của shop (empirical Bayes, co về 10% khi shop ít dữ liệu —
 *   mức VECOM công bố 8–12% đơn COD toàn quốc).
 * - Trọng số tín hiệu (SĐT sai, tên rác, địa chỉ mơ hồ, đặt dồn…) là heuristic có chủ đích,
 *   KHÔNG học từ dữ liệu — ghi rõ để không quảng cáo quá mức. Mọi lý do đều hiện cho admin.
 */

export type CodRiskLevel = "low" | "medium" | "high";

export type CodRiskReason = {
  code: string;
  label: string;
  /** Đóng góp log-odds: dương = tăng rủi ro, âm = giảm. */
  weight: number;
};

export type CodRisk = {
  /** Xác suất ước tính khách từ chối nhận, 0–1. */
  probability: number;
  /** 0–100 để hiển thị. */
  score: number;
  level: CodRiskLevel;
  reasons: CodRiskReason[];
  /** Tổn thất kỳ vọng (VND) = p × phí ship 2 chiều. */
  expectedLoss: number;
  action: string;
};

export type CodRiskHistory = {
  /** Đơn đã đi giao (shipping / có vận đơn) rồi bị huỷ = từ chối nhận. */
  refused: number;
  completed: number;
  /** Huỷ trước khi giao — tín hiệu yếu (khách đổi ý sớm, chưa tốn ship). */
  cancelledEarly: number;
  /** Đơn khác cùng SĐT/email trong ±24h. */
  recent: number;
};

export type CodRiskInput = {
  phone: string;
  customer: string;
  address: string;
  total: number;
  isGuest: boolean;
  history: CodRiskHistory;
  /** Tỉ lệ bom nền của shop (0–1). */
  baseRate: number;
  /** Phí ship một chiều ước tính (VND). */
  shipCost: number;
};

export const DEFAULT_BASE_RATE = 0.1;
/** Độ mạnh prior Beta (số "đơn ảo") khi cập nhật theo lịch sử từng khách. */
const PRIOR_STRENGTH = 4;
export const HIGH_THRESHOLD = 0.35;
export const MEDIUM_THRESHOLD = 0.18;

const W = {
  invalidPhone: 1.5,
  junkName: 1.0,
  vagueAddress: 0.8,
  burstMany: 1.0,
  burstOne: 0.4,
  cancelledEarly: 0.5,
  highValueNew: 0.6,
  veryHighValueNew: 0.9,
  guestNew: 0.3,
} as const;

const logit = (p: number) => Math.log(p / (1 - p));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Chuẩn hoá SĐT VN: bỏ ký tự thừa, +84/84 → 0. Không phải số VN thì trả chuỗi số đã làm sạch. */
export function normalizeVnPhone(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.startsWith("0084") && digits.length === 13) return `0${digits.slice(4)}`;
  if (digits.startsWith("84") && digits.length === 11) return `0${digits.slice(2)}`;
  return digits;
}

/** Các cách ghi cùng 1 SĐT đã từng lưu trong DB (đơn cũ chưa chuẩn hoá). */
export function phoneVariants(raw: string): string[] {
  const n = normalizeVnPhone(raw);
  if (!/^0\d{9}$/.test(n)) return n ? [n, String(raw).trim()].filter((v, i, a) => v && a.indexOf(v) === i) : [];
  const rest = n.slice(1);
  const groups = [`${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}`, `${n.slice(0, 4)}.${n.slice(4, 7)}.${n.slice(7)}`];
  return [n, `+84${rest}`, `84${rest}`, `+84 ${rest}`, ...groups, String(raw).trim()].filter(
    (v, i, a) => v && a.indexOf(v) === i,
  );
}

/** Đầu số di động VN hiện hành (Viettel/Vina/Mobi/Vietnamobile/Gmobile/iTel/Reddi). */
export function isValidVnMobile(raw: string): boolean {
  return /^0(3[2-9]|5[25689]|7[06-9]|8[1-9]|9\d)\d{7}$/.test(normalizeVnPhone(raw));
}

export function isJunkName(raw: string): boolean {
  const s = String(raw || "").trim().toLowerCase();
  if (s.length < 2) return true;
  if (!/\p{L}/u.test(s) || /\d/.test(s)) return true;
  if (/^(.)\1+$/u.test(s.replace(/\s/g, ""))) return true;
  return /^(test|tester|abc|asd|qwe|xxx|aaa|no ?name|khong|ko|null|undefined)\b/u.test(s);
}

export function isVagueAddress(raw: string): boolean {
  const s = String(raw || "").trim();
  if (s.length < 15) return true;
  const parts = s.split(/[,;\-–]/).map((p) => p.trim()).filter(Boolean);
  return !/\d/.test(s) && parts.length < 3;
}

const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

export function scoreCodRisk(input: CodRiskInput): CodRisk {
  const p0 = clamp(Number.isFinite(input.baseRate) ? input.baseRate : DEFAULT_BASE_RATE, 0.02, 0.4);
  const h = input.history;
  const reasons: CodRiskReason[] = [];
  const add = (code: string, label: string, weight: number) => reasons.push({ code, label, weight: round2(weight) });

  const decided = h.refused + h.completed;
  let x = logit(p0);
  if (decided > 0) {
    const pc = (h.refused + p0 * PRIOR_STRENGTH) / (decided + PRIOR_STRENGTH);
    const delta = logit(pc) - logit(p0);
    if (h.refused > 0) {
      add("history_refused", `Đã từ chối nhận ${h.refused}/${decided} đơn trước`, delta);
    } else {
      add("history_trusted", `Khách quen: nhận thành công ${h.completed} đơn`, delta);
    }
    x += delta;
  }
  if (!isValidVnMobile(input.phone)) add("invalid_phone", "SĐT không đúng đầu số di động VN", W.invalidPhone);
  if (isJunkName(input.customer)) add("junk_name", "Tên người nhận bất thường", W.junkName);
  if (isVagueAddress(input.address)) add("vague_address", "Địa chỉ quá ngắn / thiếu số nhà, thôn, phường", W.vagueAddress);
  if (h.recent >= 2) add("burst", `${h.recent} đơn khác cùng SĐT/email trong 24h`, W.burstMany);
  else if (h.recent === 1) add("burst", "Có 1 đơn khác cùng SĐT/email trong 24h", W.burstOne);
  if (h.cancelledEarly >= 2) add("cancel_habit", `Đã huỷ ${h.cancelledEarly} đơn trước khi giao`, W.cancelledEarly);
  if (h.completed === 0) {
    if (input.total >= 5_000_000) add("high_value_new", `Khách mới, đơn giá trị cao (${vnd(input.total)})`, W.veryHighValueNew);
    else if (input.total >= 2_000_000) add("high_value_new", `Khách mới, đơn giá trị cao (${vnd(input.total)})`, W.highValueNew);
    if (input.isGuest && decided === 0) add("guest_new", "Khách vãng lai, chưa có lịch sử mua", W.guestNew);
  }
  for (const r of reasons) if (r.code !== "history_refused" && r.code !== "history_trusted") x += r.weight;

  const probability = round2(clamp(sigmoid(x), 0.01, 0.97));
  const level: CodRiskLevel =
    probability >= HIGH_THRESHOLD ? "high" : probability >= MEDIUM_THRESHOLD ? "medium" : "low";
  reasons.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  return {
    probability,
    score: Math.round(probability * 100),
    level,
    reasons,
    expectedLoss: Math.round((probability * 2 * Math.max(0, input.shipCost)) / 1000) * 1000,
    action:
      level === "high"
        ? "Gọi xác nhận hoặc yêu cầu chuyển khoản/cọc trước khi giao"
        : level === "medium"
          ? "Gọi hoặc nhắn Zalo xác nhận trước khi giao"
          : "Giao bình thường",
  };
}

export const COD_RISK_LABELS: Record<CodRiskLevel, string> = {
  low: "Rủi ro thấp",
  medium: "Cần xác nhận",
  high: "Rủi ro cao",
};
