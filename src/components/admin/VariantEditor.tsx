"use client";

import { useState } from "react";
import { cartesianLabels } from "@/lib/variants";
import type { AdminProduct } from "@/types";

type Group = { id: string; name: string; options: string };
type SkuDraft = { price: string; cost: string; stock: string };
export type VariantPayload = {
  variants: { id: string; name: string; options: string[] }[];
  skus: { label: string; price: number | null; costPrice: number | null; stock: number; stockWas: number }[];
};

const splitOptions = (raw: string) => [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))];
const text = (n?: number | null) => (n == null ? "" : String(n));
const field = "rounded-lg border border-line bg-white px-2 py-1.5";

export function useVariantDraft(product?: AdminProduct) {
  const [groups, setGroups] = useState<Group[]>(
    () => product?.variants?.map((v) => ({ id: v.id, name: v.name, options: v.options.join(", ") })) ?? [],
  );
  const [drafts, setDrafts] = useState<Record<string, SkuDraft>>(() =>
    Object.fromEntries(
      (product?.skus ?? []).map((s) => [
        s.label,
        { price: text(s.price), cost: text(product?.skuCosts?.[s.label]), stock: String(s.stock) },
      ]),
    ),
  );
  const variants = groups
    .map((g) => ({ id: g.id, name: g.name.trim(), options: splitOptions(g.options) }))
    .filter((g) => g.name && g.options.length);
  const labels = cartesianLabels(variants);
  const saved = new Map((product?.skus ?? []).map((s) => [s.label, s.stock]));
  const draftOf = (label: string): SkuDraft => drafts[label] ?? { price: "", cost: "", stock: "0" };
  const payload = (): VariantPayload => ({
    variants,
    skus: labels.map((label) => {
      const d = draftOf(label);
      return {
        label,
        price: d.price === "" ? null : Number(d.price),
        costPrice: d.cost === "" ? null : Number(d.cost),
        stock: Number(d.stock || 0),
        stockWas: saved.get(label) ?? 0,
      };
    }),
  });
  /** Biến thể đang có mà cấu hình mới làm mất. */
  const removed = [...saved.keys()].filter((l) => !labels.includes(l));
  return { groups, setGroups, draftOf, setDrafts, labels, payload, removed };
}

export function VariantEditor({
  draft,
  basePrice,
  baseCost,
  showCost,
}: {
  draft: ReturnType<typeof useVariantDraft>;
  basePrice?: number;
  baseCost?: number | null;
  showCost?: boolean;
}) {
  const { groups, setGroups, draftOf, setDrafts, labels, removed } = draft;
  const setGroup = (i: number, patch: Partial<Group>) =>
    setGroups((cur) => cur.map((g, k) => (k === i ? { ...g, ...patch } : g)));
  const setSku = (label: string, patch: Partial<SkuDraft>) =>
    setDrafts((cur) => ({ ...cur, [label]: { ...draftOf(label), ...patch } }));

  return (
    <fieldset className="grid gap-2 rounded-xl border border-line p-3 text-sm sm:col-span-2">
      <legend className="px-1 font-medium">Phân loại (màu, size…)</legend>
      {groups.map((g, i) => (
        <div key={g.id} className="flex flex-wrap items-center gap-2">
          <input value={g.name} onChange={(e) => setGroup(i, { name: e.target.value })} placeholder="Tên, VD: Màu" aria-label={`Tên phân loại ${i + 1}`} className={`${field} w-32`} />
          <input value={g.options} onChange={(e) => setGroup(i, { options: e.target.value })} placeholder="Lựa chọn, VD: Đen, Trắng" aria-label={`Lựa chọn của phân loại ${i + 1}`} className={`${field} min-w-48 flex-1`} />
          <button type="button" onClick={() => setGroups((cur) => cur.filter((_, k) => k !== i))} aria-label={`Xóa phân loại ${i + 1}`} className="px-2 py-1 text-accent">
            ✕
          </button>
        </div>
      ))}
      {groups.length < 3 && (
        <button
          type="button"
          onClick={() => setGroups((cur) => [...cur, { id: `v${Date.now().toString(36)}`, name: "", options: "" }])}
          className="w-fit rounded-full border border-line px-3 py-1.5 text-xs hover:border-primary"
        >
          + Thêm phân loại
        </button>
      )}
      {labels.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">Biến thể</th>
                <th className="py-1 pr-3 text-right font-normal">Giá riêng (đ), trống = giá chung</th>
                {showCost && <th className="py-1 pr-3 text-right font-normal">Giá vốn (đ)</th>}
                <th className="py-1 text-right font-normal">Tồn</th>
              </tr>
            </thead>
            <tbody>
              {labels.map((label) => {
                const d = draftOf(label);
                return (
                  <tr key={label} className="border-t border-line">
                    <td className="py-1.5 pr-3">{label}</td>
                    <td className="py-1.5 pr-3 text-right">
                      <input type="number" min={0} step={1} value={d.price} onChange={(e) => setSku(label, { price: e.target.value })} placeholder={basePrice ? String(basePrice) : ""} aria-label={`Giá ${label}`} className={`${field} w-32 text-right tabular-nums`} />
                    </td>
                    {showCost && (
                      <td className="py-1.5 pr-3 text-right">
                        <input type="number" min={0} step={1} value={d.cost} onChange={(e) => setSku(label, { cost: e.target.value })} placeholder={text(baseCost)} aria-label={`Giá vốn ${label}`} className={`${field} w-32 text-right tabular-nums`} />
                      </td>
                    )}
                    <td className="py-1.5 text-right">
                      <input type="number" min={0} step={1} value={d.stock} onChange={(e) => setSku(label, { stock: e.target.value })} aria-label={`Tồn ${label}`} className={`${field} w-24 text-right tabular-nums`} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {removed.length > 0 && <p className="text-xs text-accent">Lưu sẽ xóa biến thể: {removed.join(", ")}</p>}
    </fieldset>
  );
}
