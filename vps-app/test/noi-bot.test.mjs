// Nối bot vào máy chủ SALE: webhook (mã bí mật), API Chạy bot, khoá bot không lọt xuống trình duyệt
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "../src/server.js";

let app, base, cookie, dir;
const noNetwork = async () => { throw new Error("không gọi mạng trong test"); };
before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "noi-bot-"));
  app = await createApp({ dataDir: dir, password: "mk", fetchImpl: noNetwork, tickMs: 3600_000 });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  const r = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "mk" }) });
  cookie = r.headers.get("set-cookie").split(";")[0];
});
after(async () => { await new Promise((r) => app.server.close(r)); await rm(dir, { recursive: true, force: true }); });
const goi = (p, body) => fetch(`${base}${p}`, body ? { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) } : { headers: { cookie } });

test("trạng thái bot: có URL webhook cho người sửa Cài đặt, chưa có khoá, số liệu 0", async () => {
  const r = await (await goi("/api/bot/trang-thai")).json();
  assert.equal(r.bat, true);
  assert.equal(r.co_khoa, false);
  assert.match(r.webhook_url, /\/api\/bot\/webhook\/[\w-]{20,}$/);
  assert.equal(r.so_lieu.h24.hoi_thoai, 0);
  assert.deepEqual(r.hoi_thoai, []);
});

test("API key: sai dạng bị từ chối; đúng thì chỉ trả 4 ký tự cuối; không lọt ra /api/settings", async () => {
  assert.equal((await goi("/api/bot/cai-dat", { api_key: "abc" })).status, 400);
  const oat = await goi("/api/bot/cai-dat", { api_key: "sk-ant-oat01-" + "y".repeat(60) });   // token gói Claude ≠ API key
  assert.equal(oat.status, 400);
  assert.match((await oat.json()).error, /token gói Claude/);
  const k = "sk-ant-api03-" + "x".repeat(40) + "Q9zZ";
  const r = await (await goi("/api/bot/cai-dat", { api_key: k })).json();
  assert.equal(r.co_khoa, true);
  assert.equal(r.khoa_cuoi, "Q9zZ");
  assert.ok(!JSON.stringify(r).includes(k));
  const s = await (await goi("/api/settings")).text();
  assert.ok(!s.includes(k) && !s.includes("botWebhookKey") && !s.includes("botApiKey"));
  const xoa = await (await goi("/api/bot/cai-dat", { xoa_khoa: true })).json();
  assert.equal(xoa.co_khoa, false);
});

test("webhook: mã sai → 404, mã đúng → 200 ngay (không cần đăng nhập); đổi mã thì mã cũ hết dùng", async () => {
  const { webhook_url } = await (await goi("/api/bot/trang-thai")).json();
  const duong = new URL(webhook_url).pathname;
  const gui = (p) => fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event_type: "messaging", data: {} }) });
  assert.equal((await gui("/api/bot/webhook/sai-ma")).status, 404);
  assert.equal((await gui(duong)).status, 200);
  const moi = await (await goi("/api/bot/cai-dat", { doi_webhook: true })).json();
  assert.notEqual(moi.webhook_url, webhook_url);
  assert.equal((await gui(duong)).status, 404);
  assert.equal((await gui(new URL(moi.webhook_url).pathname)).status, 200);
  assert.ok(moi.webhook_cuoi);
});

test("tắt khẩn + gán quảng cáo → sản phẩm + cài đặt bật dần / chữ cấm được lưu", async () => {
  const r = await (await goi("/api/bot/cai-dat", { bat: false })).json();
  assert.equal(r.bat, false);
  assert.equal((await (await goi("/api/bot/cai-dat", { bat: true })).json()).bat, true);
  assert.equal((await goi("/api/kich-ban/gan-ad", { page_id: "p1", ad_id: "123", kich_ban_id: "khongco" })).status, 400);
  const kb = await (await goi("/api/kich-ban/luu", { ten: "Earcare", kich_ban: "Үнэ 120,000₮" })).json();
  const g = await (await goi("/api/kich-ban/gan-ad", { page_id: "p1", ad_id: "123", kich_ban_id: kb.kich_ban.id })).json();
  assert.equal(g.page.quang_cao["123"], kb.kich_ban.id);
  const cd = await (await goi("/api/kich-ban/cai-dat", { cai_dat: { chung: { ty_le: 20, tu_cam: "chữa khỏi\nбаталгаатай" } } })).json();
  assert.equal(cd.cai_dat.chung.ty_le, 20);
  assert.deepEqual(cd.cai_dat.chung.tu_cam, ["chữa khỏi", "баталгаатай"]);
  const bo = await (await goi("/api/kich-ban/gan-ad", { page_id: "p1", ad_id: "123", kich_ban_id: null })).json();
  assert.deepEqual(bo.page.quang_cao, {});
  // khoá bot nằm trong settings.json trên máy chủ (quyền file như các khoá khác)
  assert.match(await readFile(path.join(dir, "settings.json"), "utf8"), /botWebhookKey/);
});

test("hội thoại không có → 404; hành động lạ → 400", async () => {
  assert.equal((await goi("/api/bot/hoi-thoai?conv_id=khong")).status, 404);
  assert.equal((await goi("/api/bot/hoi-thoai", { conv_id: "khong", hanh_dong: "tam_dung" })).status, 404);
  assert.equal((await goi("/api/bot/hoi-thoai", { conv_id: "x", hanh_dong: "la" })).status, 400);
});

test("chọn đường AI: chưa có API key → CHỈ chế độ thử chạy bằng gói Claude; mọi khách luôn đi API key", async () => {
  const { taoAiChon } = await import("../src/bot/noi-bot.js");
  let settings = { claudeToken: "sk-ant-oat01-goi" };
  const store = { getSettings: async () => settings };
  const goiApi = [], goiGoi = [];
  const aiApi = { goi: async (o) => { goiApi.push(o); if (!settings.botApiKey) throw Object.assign(new Error("Chưa nhập API key"), { khoa: true }); return { data: { tin: ["api"] }, usd: 0.01 }; } };
  const chayGoi = async (o) => { goiGoi.push(o); return { data: { tin: ["goi"], gui_anh: [], can_nguoi: false } }; };
  const ai = taoAiChon({ store, aiApi, chayGoi, claudeBin: "claude" });
  const r = await ai.goi({ system: "s", prompt: "p", schema: {}, model: "sonnet", cheDo: "thu" });
  assert.deepEqual(r.data.tin, ["goi"]);
  assert.equal(r.usd, 0);
  assert.equal(goiGoi[0].token, "sk-ant-oat01-goi");
  await assert.rejects(ai.goi({ system: "s", prompt: "p", schema: {}, model: "sonnet", cheDo: "tat_ca" }), /API key/);
  assert.equal(goiGoi.length, 1, "khách thật không bao giờ đi gói Claude");
  settings = { claudeToken: "sk-ant-oat01-goi", botApiKey: "sk-ant-api03-x" };
  assert.deepEqual((await ai.goi({ system: "s", prompt: "p", schema: {}, model: "haiku", cheDo: "thu" })).data.tin, ["api"], "có API key thì thử cũng đi API");
  settings = {};
  await assert.rejects(ai.goi({ system: "s", prompt: "p", schema: {}, model: "sonnet", cheDo: "thu" }), /khoá AI/);
});
