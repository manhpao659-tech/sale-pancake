// APP TỔNG — soát quyền 03/12/2026: phiên SALE vào qua khung hỏi lại quyền ở khung mỗi phút.
// Gỡ quyền ở APP TỔNG → thoát (401); đổi quyền từng mục → áp luôn; khung lỗi / chưa rõ → giữ; cookie cũ không email → như cũ.
// Chạy riêng 1 tiến trình (đặt khoá SSO + PORTAL_URL trước khi nạp máy chủ). Không gọi mạng thật: khung giả qua fetchImpl.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHmac, randomBytes } from "node:crypto";

const SSO = "khoa-sso-quyen-song";
process.env.PORTAL_SSO_SECRET = SSO;
process.env.PORTAL_URL = "http://khung.thu";
process.env.APP_TONG_LOCAL = "1";
const { createApp } = await import("../src/server.js");

const QUYEN = {};
let hoi = 0;
let khungTat = false;
const khungGia = async (input, init = {}) => {
  const url = new URL(String(input));
  const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
  if (url.origin === "http://khung.thu" && url.pathname === "/api/internal/quyen-module") {
    if (khungTat) throw new Error("khung tắt");
    const h = init.headers || {};
    const good = createHmac("sha256", SSO).update(`conn|mod_sale|${h["x-portal-ts"]}`).digest("hex");
    if (h["x-portal-module"] !== "mod_sale" || h["x-portal-sig"] !== good) return reply({}, 403);
    hoi += 1;
    return reply(QUYEN[url.searchParams.get("email")] || { r: "none" });
  }
  return reply({ ok: false }, 404);
};

let dir;
let app;
let base;
const ticket = (r, p, e) => {
  const body = Buffer.from(JSON.stringify({ e, n: "Người thử", r, m: "mod_sale", ...(p ? { p } : {}), exp: Math.floor(Date.now() / 1000) + 60, j: randomBytes(6).toString("hex") })).toString("base64url");
  return `${body}.${createHmac("sha256", SSO).update(body).digest("hex")}`;
};
async function login(r, p, e) {
  const res = await fetch(`${base}/sso?t=${ticket(r, p, e)}`, { redirect: "manual" });
  assert.equal(res.status, 302);
  return res.headers.get("set-cookie").split(";")[0];
}
const perms = async (cookie) => {
  const r = await fetch(`${base}/api/status`, { headers: { cookie } });
  return r.status === 200 ? (await r.json()).perms : r.status;
};

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "sale-quyen-song-"));
  await writeFile(path.join(dir, "settings.json"), JSON.stringify({ autoEnabled: false, pages: [] }));
  app = await createApp({ dataDir: dir, password: "x", fetchImpl: khungGia, tickMs: 3600_000 });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => {
  await new Promise((r) => app.server.close(r));
  await rm(dir, { recursive: true, force: true });
});

test("đổi quyền từng mục ở khung → áp ngay lần hỏi đầu; gỡ quyền → 401", async () => {
  QUYEN["a@x.vn"] = { r: "view", p: { bao_cao: "view", chay_bao_cao: "none", page: "view", cai_dat: "none" } };
  const c = await login("view", { bao_cao: "view", chay_bao_cao: "none", page: "none", cai_dat: "none" }, "A@x.vn");
  assert.deepEqual(await perms(c), { bao_cao: "view", chay_bao_cao: "none", page: "view", cai_dat: "none" });
  QUYEN["a@x.vn"] = { r: "none" };
  // vé mới xoá bộ nhớ đệm → lần hỏi kế tiếp thấy đã gỡ quyền; cookie cũ cũng thoát
  const c2 = await login("view", { bao_cao: "view" }, "a@x.vn");
  assert.equal(await perms(c2), 401);
  assert.equal(await perms(c), 401);
});

test("hỏi khung tối đa 1 lần / phút / người", async () => {
  QUYEN["b@x.vn"] = { r: "edit", p: { bao_cao: "edit", chay_bao_cao: "edit", page: "edit", cai_dat: "edit" } };
  const c = await login("edit", { bao_cao: "edit" }, "b@x.vn");
  const truoc = hoi;
  for (let i = 0; i < 4; i += 1) await perms(c);
  assert.equal(hoi, truoc + 1);
});

test("khung lỗi / chưa rõ → giữ quyền trong vé", async () => {
  QUYEN["c@x.vn"] = { r: "unknown" };
  const c = await login("view", { bao_cao: "view", chay_bao_cao: "none", page: "none", cai_dat: "none" }, "c@x.vn");
  assert.equal((await perms(c)).bao_cao, "view");
  khungTat = true;
  try {
    const c2 = await login("view", { bao_cao: "view", chay_bao_cao: "none", page: "none", cai_dat: "none" }, "d@x.vn");
    assert.equal((await perms(c2)).bao_cao, "view");
  } finally { khungTat = false; }
});

test("admin gốc (vé owner) không có email trong phiên → không hỏi khung", async () => {
  const truoc = hoi;
  const c = await login("owner", null, "goc@x.vn");
  assert.equal((await perms(c)).cai_dat, "edit");
  assert.equal(hoi, truoc);
});
