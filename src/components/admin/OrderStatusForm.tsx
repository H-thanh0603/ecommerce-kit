"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ORDER_STATUS_LABELS, ORDER_TRANSITIONS, type OrderStatus } from "@/types";
import { btnPrimary } from "@/components/admin/buttons";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { useOptimisticAction } from "@/lib/use-optimistic-action";

const labelOf = (status: OrderStatus) => ORDER_STATUS_LABELS[status] ?? status;

/** Bước kết thúc có hoàn tồn — phải xác nhận. */
const CONFIRM: Partial<Record<OrderStatus, { title: string; description: string; label: string }>> = {
  cancelled: {
    title: "Huỷ đơn hàng này?",
    description:
      "Khách hàng sẽ thấy đơn chuyển sang trạng thái Đã huỷ và tồn kho sẽ được hoàn lại. Trạng thái Đã huỷ không thể hoàn tác.",
    label: "Xác nhận huỷ đơn",
  },
  returned: {
    title: "Hàng đã về kho?",
    description:
      "Chỉ xác nhận khi đã nhận lại đủ hàng. Tồn kho được cộng lại, đơn đã trả tiền sẽ mở phiếu hoàn. Không thể hoàn tác.",
    label: "Xác nhận đã nhận lại hàng",
  },
};

export function OrderStatusForm({ id, status }: { id: string; status: OrderStatus }) {
  const router = useRouter();
  const [msg, setMsg] = useState("");
  const [asking, setAsking] = useState<OrderStatus | null>(null);

  const { value, pending, error, run } = useOptimisticAction(status, async (next) => {
    const res = await fetch(`/api/orders/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: next }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const m = data.message || "Không cập nhật được trạng thái";
      toast.error(m);
      throw new Error(m);
    }
    const text = `Đã cập nhật: ${labelOf(next)}`;
    setMsg(text);
    toast.success(text);
    router.refresh();
  });

  const options: OrderStatus[] = [value, ...ORDER_TRANSITIONS[value]];

  const advance =
    value === "pending" || value === "confirmed"
      ? { next: "shipping" as const, label: "Chuyển sang đang giao" }
      : value === "shipping"
        ? { next: "completed" as const, label: "Đánh dấu hoàn tất" }
        : value === "returning"
          ? { next: "returned" as const, label: "Đã nhận lại hàng" }
          : null;

  function save(next: OrderStatus) {
    if (next === value || pending) return;
    if (CONFIRM[next]) {
      setAsking(next);
      return;
    }
    setMsg("");
    run(next);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {advance && (
        <button
          type="button"
          disabled={pending}
          onClick={() => save(advance.next)}
          className={btnPrimary}
        >
          {advance.label}
        </button>
      )}
      <label className="text-xs text-muted">
        Trạng thái
        <select
          aria-label="Trạng thái đơn"
          value={value}
          disabled={pending}
          className="ml-2 rounded-full border border-line bg-white px-3 py-1.5 text-sm text-ink"
          onChange={(e) => save(e.target.value as OrderStatus)}
        >
          {options.map((o) => (
            <option key={o} value={o}>
              {labelOf(o)}
            </option>
          ))}
        </select>
      </label>
      {(error || msg) && (
        <p role="status" className={`text-xs ${error ? "text-accent" : "text-muted"}`}>
          {error || msg}
        </p>
      )}
      <ConfirmDialog
        open={asking !== null}
        title={(asking && CONFIRM[asking]?.title) || ""}
        description={(asking && CONFIRM[asking]?.description) || ""}
        confirmLabel={(asking && CONFIRM[asking]?.label) || ""}
        busy={pending}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (!asking) return;
          setAsking(null);
          setMsg("");
          run(asking);
        }}
      />
    </div>
  );
}
