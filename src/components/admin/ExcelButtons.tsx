"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { btnGhost } from "@/components/admin/buttons";

type ImportResult = { imported: number; errors: { row: number; message: string }[] };

export function ExcelButtons() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [errors, setErrors] = useState<ImportResult["errors"]>([]);

  const onFile = async (file: File) => {
    setBusy(true);
    setErrors([]);
    setMsg("Đang nhập…");
    try {
      const fd = new FormData();
      fd.set("file", file);
      const res = await fetch("/api/excel", { method: "POST", body: fd });
      const data = (await res.json()) as ImportResult & { message?: string };
      if (!res.ok) {
        setMsg(data.message || "Nhập thất bại");
        return;
      }
      setErrors(data.errors);
      setMsg(`Đã lưu ${data.imported} sản phẩm${data.errors.length ? `, ${data.errors.length} dòng lỗi` : ""}`);
      router.refresh();
    } catch {
      setMsg("Lỗi mạng — thử lại sau");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex gap-3">
        <a href="/api/excel" className={btnGhost}>
          Xuất Excel
        </a>
        <label className={`${btnGhost} cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`}>
          {busy ? "Đang nhập…" : "Nhập Excel"}
          <input
            type="file"
            accept=".xlsx"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = ""; // chọn lại cùng file vẫn kích hoạt
              if (file) void onFile(file);
            }}
          />
        </label>
      </div>
      <p role="status" aria-live="polite" className="text-sm text-muted empty:hidden">{msg}</p>
      {errors.length > 0 && (
        <ul className="max-h-40 overflow-y-auto text-left text-xs text-accent">
          {errors.map((e) => (
            <li key={e.row}>Dòng {e.row}: {e.message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
