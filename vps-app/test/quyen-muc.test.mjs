// Phân quyền từng mục SALE (APP TỔNG): vé có quyền từng mục (p), cookie kiểu cũ, máy chủ chặn API theo mục.
// Chạy riêng 1 tiến trình (node --test) nên đặt được khoá SSO trước khi nạp máy chủ. Không gọi mạng / Claude thật.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHmac, randomBytes } from "node:crypto";
import { createStore } from "../src/store.js";

const SSO = "khoa-sso-quyen-muc";
process.env.PORTAL_SSO_SECRET = SSO;
const { createApp, SALE_SECTIONS } = await import("../src/server.js");

const REPORT_ID = "1793430041700";
// Không gọi mạng thật: Pancake giả chỉ trả danh sách page (ghi lại token dùng để tải), còn lại 404
const pancakeTokens = [];
const noNetwork = async (input) => {
  const url = new URL(String(input));
  const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
  if (url.pathname === "/api/v1/pages") {
    pancakeTokens.push(url.searchParams.get("access_token"));
    return reply({ categorized: { activated: [{ id: "P1", name: "Shop Một", settings: { page_access_token: "" } }, { id: "P2", name: "Shop Hai", settings: { page_access_token: "tok-2" } }] } });
  }
  return reply({ ok: false }, 404);
};

let dir;
let app;
let base;
let secret;

const ticket = (r, p, n = "Người thử", e = "thu@vd.vn") => {
  const body = Buffer.from(JSON.stringify({ e, n, r, m: "mod_sale", ...(p ? { p } : {}), exp: Math.floor(Date.now() / 1000) + 60, j: randomBytes(6).toString("hex") })).toString("base64url");
  return `${body}.${createHmac("sha256", SSO).update(body).digest("hex")}`;
};
async function login(r, p, n, e) {
  const res = await fetch(`${base}/sso?t=${ticket(r, p, n, e)}`, { redirect: "manual" });
  assert.equal(res.status, 302);
  return res.headers.get("set-cookie").split(";")[0];
}
const get = (cookie, pathname) => fetch(base + pathname, { headers: { cookie } });
const post = (cookie, pathname, body = {}) => fetch(base + pathname, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
const status = async (cookie) => (await (await get(cookie, "/api/status")).json()).perms;
// Cookie tự ký như máy chủ (để dựng cookie kiểu cũ)
const signed = (head) => `sid=${head}.${createHmac("sha256", secret).update(head).digest("hex")}`;
const all = (lv) => Object.fromEntries(SALE_SECTIONS.map((s) => [s, lv]));

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "sale-quyen-muc-"));
  // P1: đang chọn nhưng thiếu token; P2: có token nhưng không chọn → "Chạy báo cáo" không chạy thật (không có page đủ điều kiện)
  await writeFile(path.join(dir, "settings.json"), JSON.stringify({
    autoEnabled: false, pancakeUserToken: "tok-user-cu", telegramToken: "123:good", telegramChatId: "-5", businessContext: "Shop thử",
    pages: [{ id: "P1", name: "Shop Một", enabled: true, pageAccessToken: "" }, { id: "P2", name: "Shop Hai", enabled: false, pageAccessToken: "tok-2" }],
  }));
  const store = await createStore(dir);
  await store.saveReport({ id: REPORT_ID, createdAt: Date.now(), sinceMs: Date.now() - 3600_000, untilMs: Date.now(), periodLabel: "Hôm nay", trigger: "schedule", status: "done",
    pages: [{ id: "P1", name: "Shop Một", stats: { conversations: 1 }, threads: [{ ref: "H1", conversationId: "P1_a", customer: "A" }], unanswered: [], ai: { can_xu_ly_gap: [{ ref: "H1", khach: "A", van_de: "x", ly_do: "" }] } }],
    totals: {} });
  app = await createApp({ dataDir: dir, password: "x", fetchImpl: noNetwork, tickMs: 3600_000 });
  secret = await app.store.getSecret();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => {
  await new Promise((r) => app.server.close(r));
  await rm(dir, { recursive: true, force: true });
});

test("chỉ xem Báo cáo: xem được báo cáo, không bấm Đã xử lý, không vào Page / Cài đặt / chạy báo cáo", async () => {
  const c = await login("view", { bao_cao: "view", chay_bao_cao: "none", page: "none", cai_dat: "none" });
  assert.deepEqual(await status(c), { bao_cao: "view", chay_bao_cao: "none", page: "none", cai_dat: "none" });
  assert.equal((await get(c, "/api/reports")).status, 200);
  assert.equal((await get(c, `/api/reports/${REPORT_ID}`)).status, 200);
  assert.equal((await get(c, "/api/settings")).status, 403);
  assert.equal((await post(c, "/api/urgent/handled", { pageId: "P1", conversationId: "P1_a", done: true })).status, 403);
  assert.equal((await post(c, "/api/run", { range: "today" })).status, 403);
  assert.equal((await post(c, "/api/telegram/send", { reportId: REPORT_ID })).status, 403);
});

test("sửa Báo cáo + xem Page: bấm Đã xử lý được; Page chỉ đọc; chạy báo cáo / Cài đặt bị chặn", async () => {
  const c = await login("edit", { bao_cao: "edit", chay_bao_cao: "none", page: "view", cai_dat: "none" });
  assert.deepEqual(await status(c), { bao_cao: "edit", chay_bao_cao: "none", page: "view", cai_dat: "none" });
  const marked = await post(c, "/api/urgent/handled", { pageId: "P1", conversationId: "P1_a", done: true });
  assert.equal(marked.status, 200);
  assert.equal((await marked.json()).handled.by, "Người thử");
  await post(c, "/api/urgent/handled", { pageId: "P1", conversationId: "P1_a", done: false });

  // Màn Page: chỉ nhận danh sách page, không lộ cài đặt khác (lịch, Telegram, giới thiệu shop…)
  const s = await (await get(c, "/api/settings")).json();
  assert.deepEqual(s.pages.map((p) => p.id), ["P1", "P2"]);
  assert.equal(s.schedules, undefined);
  assert.equal(s.telegramChatId, undefined);
  assert.equal(s.businessContext, undefined);
  assert.equal(JSON.stringify(s).includes("tok-2"), false, "không lộ token page");

  const page403 = await post(c, "/api/settings", { pages: [{ id: "P1", enabled: false }] });
  assert.equal(page403.status, 403);
  assert.match((await page403.json()).error, /chỉ có quyền xem/);
  assert.equal((await post(c, "/api/pages/token", { pageId: "P1", token: "t" })).status, 403);
  assert.equal((await post(c, "/api/pages/load", {})).status, 403);
  assert.equal((await post(c, "/api/settings", { autoEnabled: true })).status, 403);
  assert.equal((await post(c, "/api/run", { range: "today" })).status, 403);
  assert.equal((await post(c, "/api/telegram/test", {})).status, 403);
  assert.equal((await post(c, "/api/claude/test", {})).status, 403);
  // API chưa xếp mục → mặc định cần sửa Cài đặt
  assert.equal((await post(c, "/api/chua-co", {})).status, 403);
  assert.equal((await app.store.getSettings()).pages.find((p) => p.id === "P1").enabled, true, "không đổi gì");
});

test("chỉ xem Cài đặt: đọc được cài đặt (không có danh sách page), không lưu được, không xem báo cáo", async () => {
  const c = await login("view", { bao_cao: "none", chay_bao_cao: "none", page: "none", cai_dat: "view" });
  const s = await (await get(c, "/api/settings")).json();
  assert.equal(s.businessContext, "Shop thử");
  assert.deepEqual(s.schedules, [{ time: "08:00", range: "yesterday" }]);
  assert.deepEqual(s.pages, [], "không có quyền mục Page → không thấy danh sách page");
  assert.equal((await post(c, "/api/settings", { businessContext: "đổi" })).status, 403);
  assert.equal((await get(c, "/api/reports")).status, 403);
  assert.equal((await app.store.getSettings()).businessContext, "Shop thử");
});

test("sửa Page (không có Cài đặt): bật/tắt page, dán token được; lưu ô Cài đặt kèm theo bị chặn", async () => {
  const c = await login("edit", { bao_cao: "none", chay_bao_cao: "none", page: "edit", cai_dat: "none" });
  const r = await post(c, "/api/settings", { pages: [{ id: "P1", enabled: false }] });
  assert.equal(r.status, 200);
  const s = await r.json();
  assert.equal(s.pages.find((p) => p.id === "P1").enabled, false);
  assert.equal(s.schedules, undefined, "trả về chỉ phần Page");
  // Gửi kèm ô của Cài đặt → cả yêu cầu bị chặn, không lưu nửa vời
  assert.equal((await post(c, "/api/settings", { pages: [{ id: "P1", enabled: true }], autoEnabled: true })).status, 403);
  assert.equal((await app.store.getSettings()).pages.find((p) => p.id === "P1").enabled, false);
  assert.equal((await app.store.getSettings()).autoEnabled, false);
  assert.equal((await post(c, "/api/settings", {})).status, 403, "không gửi gì → coi như Cài đặt");

  const t = await post(c, "/api/pages/token", { pageId: "P1", token: "tok-1" });
  assert.equal(t.status, 200);
  assert.equal((await t.json()).pages.find((p) => p.id === "P1").hasToken, true);
  await app.store.saveSettings({ pages: (await app.store.getSettings()).pages.map((p) => ({ ...p, enabled: p.id === "P1", pageAccessToken: p.id === "P1" ? "" : p.pageAccessToken })) });
  assert.equal((await post(c, "/api/telegram/chats", {})).status, 403);
});

test("sửa Chạy & gửi báo cáo: qua được chặn quyền ở /api/run, gửi Telegram (không chạy / gửi thật)", async () => {
  const c = await login("edit", { bao_cao: "none", chay_bao_cao: "edit", page: "none", cai_dat: "none" });
  const run = await post(c, "/api/run", { range: "today" });
  assert.equal(run.status, 200);
  assert.equal((await run.json()).started, false, "không có page đủ điều kiện → không chạy thật");
  assert.equal((await post(c, "/api/telegram/send", { reportId: "khong-co" })).status, 404, "qua được chặn quyền, dừng ở chỗ không có báo cáo");
  assert.equal((await get(c, "/api/reports")).status, 403);
  assert.equal((await post(c, "/api/urgent/handled", { pageId: "P1", conversationId: "P1_a", done: true })).status, 403);
  // Chỉ xem mục này → không chạy được
  const v = await login("view", { bao_cao: "view", chay_bao_cao: "view", page: "none", cai_dat: "none" });
  assert.equal((await post(v, "/api/run", { range: "today" })).status, 403);
});

test("vé lạ: mục vượt quyền cả mảng bị hạ xuống; mọi mục 'Không' thì /api/status 403; admin gốc bỏ qua p", async () => {
  // Vé ghi quyền mảng "xem" nhưng mục Page "sửa" (dữ liệu lệch) → chỉ xem
  const c = await login("view", { bao_cao: "none", chay_bao_cao: "none", page: "edit", cai_dat: "lung-tung" });
  assert.deepEqual(await status(c), { bao_cao: "none", chay_bao_cao: "none", page: "view", cai_dat: "none" });
  assert.equal((await post(c, "/api/settings", { pages: [{ id: "P1", enabled: false }] })).status, 403);

  const none = await login("view", all("none"));
  const st = await get(none, "/api/status");
  assert.equal(st.status, 403);
  assert.match((await st.json()).error, /chưa được cấp quyền mục nào/);

  const owner = await login("owner", all("none"));
  assert.deepEqual(await status(owner), all("edit"));
  assert.equal(owner.slice(4).split(".").length, 4, "admin gốc: cookie kiểu cũ (không có mã mục)");
});

test("cookie / vé kiểu cũ: mọi mục theo quyền cả mảng; sửa mã mục trong cookie → mất đăng nhập", async () => {
  const exp = Date.now() + 3600_000;
  // "hạn.ký" (bản rất cũ) và "hạn.edit.ký" (đăng nhập mật khẩu chung) = toàn quyền
  const veryOld = signed(`${exp}`);
  const password = signed(`${exp}.edit`);
  for (const c of [veryOld, password]) {
    assert.deepEqual(await status(c), all("edit"));
    assert.equal((await post(c, "/api/settings", {})).status, 200);
  }
  // "hạn.view.ký" và "hạn.view.who.ký" (vé xem trước bản này) = xem mọi mục, không sửa gì
  const viewOld = signed(`${exp}.view`);
  const viewWho = signed(`${exp}.view.${Buffer.from("Lan").toString("base64url")}`);
  for (const c of [viewOld, viewWho]) {
    assert.deepEqual(await status(c), all("view"));
    assert.equal((await get(c, "/api/settings")).status, 200);
    assert.equal((await post(c, "/api/settings", { pages: [] })).status, 403);
  }
  // Vé APP TỔNG chưa có p (khung chưa cập nhật) → theo quyền cả mảng; vé có email → cookie thêm mã mục (theo quyền cả mảng)
  // + email (6 phần, để hỏi lại quyền ở khung mỗi phút — soát quyền 03/12/2026)
  const oldTicket = await login("edit");
  assert.equal(oldTicket.slice(4).split(".").length, 6);
  assert.equal(oldTicket.slice(4).split(".")[3], "eeee");
  assert.deepEqual(await status(oldTicket), all("edit"));

  // Vé có p → cookie 6 phần; sửa mã mục / mã lạ / email → chữ ký sai → 401
  const c = await login("edit", { bao_cao: "view", chay_bao_cao: "none", page: "none", cai_dat: "none" });
  const parts = c.slice(4).split(".");
  assert.equal(parts.length, 6);
  assert.equal(parts[3], "vnnn");
  assert.equal(Buffer.from(parts[4], "base64url").toString(), "thu@vd.vn");
  for (const code of ["eeee", "xyz"]) {
    const forged = `sid=${[parts[0], parts[1], parts[2], code, parts[4], parts[5]].join(".")}`;
    assert.equal((await get(forged, "/api/status")).status, 401);
  }
  const doiEmail = `sid=${[parts[0], parts[1], parts[2], parts[3], Buffer.from("khac@vd.vn").toString("base64url"), parts[5]].join(".")}`;
  assert.equal((await get(doiEmail, "/api/status")).status, 401);
  // Vé không có tên / email: phần who để trống, mã mục vẫn đọc đúng
  const noName = await login("edit", { bao_cao: "edit", chay_bao_cao: "edit", page: "edit", cai_dat: "view" }, "", "");
  const np = noName.slice(4).split(".");
  assert.equal(np.length, 5);
  assert.equal(np[2], "");
  assert.deepEqual(await status(noName), { bao_cao: "edit", chay_bao_cao: "edit", page: "edit", cai_dat: "view" });
});

test("tải lại danh sách page: sửa Page chỉ dùng token đang có; đổi token Pancake cần sửa Cài đặt, trong APP TỔNG thì bỏ qua token gửi lên", async () => {
  const pageOnly = await login("edit", { bao_cao: "none", chay_bao_cao: "none", page: "edit", cai_dat: "none" });
  const full = await login("edit", all("edit"));
  const load = (c, body) => post(c, "/api/pages/load", body);
  pancakeTokens.length = 0;

  // Chạy riêng (không có PORTAL_URL): chỉ sửa Page → tải lại bằng token đang có được, gửi token mới bị chặn
  assert.equal((await load(pageOnly, {})).status, 200);
  const blocked = await load(pageOnly, { userToken: "tok-ke-gian" });
  assert.equal(blocked.status, 403);
  assert.match((await blocked.json()).error, /chưa được cấp quyền/);
  assert.deepEqual(pancakeTokens, ["tok-user-cu"], "token lạ không được gọi sang Pancake");
  assert.equal((await app.store.getSettings()).pancakeUserToken, "tok-user-cu");
  // Sửa được Cài đặt → đổi token được
  assert.equal((await load(full, { userToken: "tok-user-moi" })).status, 200);
  assert.equal((await app.store.getSettings()).pancakeUserToken, "tok-user-moi");

  // Trong APP TỔNG (token do Cài đặt › Hệ thống quản lý): token gửi lên bị bỏ qua, kể cả người toàn quyền
  process.env.PORTAL_URL = "http://127.0.0.1:9";
  try {
    pancakeTokens.length = 0;
    for (const c of [pageOnly, full]) assert.equal((await load(c, { userToken: "tok-ke-gian" })).status, 200);
    assert.deepEqual(pancakeTokens, ["tok-user-moi", "tok-user-moi"]);
    assert.equal((await app.store.getSettings()).pancakeUserToken, "tok-user-moi");
  } finally {
    delete process.env.PORTAL_URL;
  }
});
