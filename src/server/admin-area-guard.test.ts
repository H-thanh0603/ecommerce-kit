import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "./session";
import { proxy } from "@/proxy";

/** Server page admin đọc DB trực tiếp (không qua API đã chặn) → phải tự gọi requireStaff(<đúng path>). */
describe("admin area guard", () => {
  it("mọi server page /admin/<x> gọi requireStaff('/admin/<x>') trước khi đọc dữ liệu", () => {
    const root = "src/app/admin";
    const offenders: string[] = [];
    for (const dir of fs.readdirSync(root)) {
      const file = path.join(root, dir, "page.tsx");
      if (!fs.existsSync(file)) continue;
      const src = fs.readFileSync(file, "utf8");
      if (/^\s*["']use client["']/.test(src)) continue;
      if (!src.includes(`requireStaff("/admin/${dir}")`)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  async function hit(role: string, pathname: string) {
    const token = await signSession({ id: "u1", name: "N", email: "n@x.vn", role: role as never });
    const req = new NextRequest(`http://localhost${pathname}`, { headers: { cookie: `${SESSION_COOKIE}=${token}` } });
    return proxy(req);
  }

  it("proxy: marketing mở /admin/khach-hang (PII) → chuyển về trang của vai", async () => {
    const res = await hit("marketing", "/admin/khach-hang");
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/admin/san-pham");
  });

  it("proxy: kho vào /admin/don-hang được; admin vào mọi trang", async () => {
    expect((await hit("kho", "/admin/don-hang")).headers.get("location")).toBeNull();
    expect((await hit("admin", "/admin/khach-hang")).headers.get("location")).toBeNull();
  });
});
