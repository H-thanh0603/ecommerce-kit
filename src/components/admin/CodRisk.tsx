import { COD_RISK_LABELS, type CodRisk } from "@/lib/cod-risk";
import { money } from "@/lib/format";

/** Không hook, không Prisma — dùng được trong cả server page lẫn client OrderPanel. */

const tone: Record<CodRisk["level"], string> = {
  low: "bg-stone-100 text-stone-600",
  medium: "bg-amber-100 text-amber-900",
  high: "bg-red-100 text-red-800",
};

const bar: Record<CodRisk["level"], string> = {
  low: "bg-stone-400",
  medium: "bg-amber-500",
  high: "bg-red-600",
};

export function CodRiskBadge({ risk }: { risk: CodRisk }) {
  const top = risk.reasons.find((r) => r.weight > 0);
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs tabular-nums ${tone[risk.level]}`}
      title={top ? `${top.label} · ${risk.action}` : risk.action}
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${bar[risk.level]}`} />
      {COD_RISK_LABELS[risk.level]} · {risk.score}%
    </span>
  );
}

export function CodRiskDetail({ risk }: { risk: CodRisk }) {
  return (
    <section className="mt-4 rounded-xl border border-line p-3 text-sm" aria-label="Rủi ro bom hàng COD">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] uppercase tracking-[0.16em] text-muted">Rủi ro bom hàng (COD)</p>
        <CodRiskBadge risk={risk} />
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-canvas" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={risk.score} aria-label="Xác suất từ chối nhận">
        <div className={`h-full ${bar[risk.level]}`} style={{ width: `${risk.score}%` }} />
      </div>
      <p className="mt-2 font-medium">{risk.action}</p>
      <p className="text-xs text-muted">
        Tổn thất kỳ vọng nếu giao ngay: <span className="tabular-nums">{money(risk.expectedLoss)}</span> (phí ship 2 chiều × xác suất)
      </p>
      {risk.reasons.length > 0 ? (
        <ul className="mt-2 space-y-1 text-xs">
          {risk.reasons.map((r) => (
            <li key={r.code} className="flex justify-between gap-3">
              <span>{r.label}</span>
              <span className={`tabular-nums ${r.weight > 0 ? "text-red-700" : "text-green-700"}`}>
                {r.weight > 0 ? "▲" : "▼"} {Math.abs(r.weight).toFixed(1)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-muted">Không có tín hiệu bất thường — ước tính theo tỉ lệ nền của shop.</p>
      )}
    </section>
  );
}
