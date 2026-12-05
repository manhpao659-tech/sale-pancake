// Chạy thử cả app (máy chủ web + đọc Pancake + gọi Claude) với Pancake và Claude giả. Không gọi mạng thật.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/server.js";
import { nextDailyRun, rangeWindow, cleanSchedules } from "../src/scheduler.js";
import { buildThread, hasPhone, phoneSourceStats } from "../../src/transcript.js";
import { formatReport } from "../src/telegram.js";

const HOUR = 3600 * 1000;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString().replace("Z", "").slice(0, 19); // Pancake: UTC, không kèm múi giờ
const testDir = path.dirname(fileURLToPath(import.meta.url));

// ---------- Pancake giả ----------
const pancakeCalls = [];
// Tin Chị Hoa nhắn thêm (mới nhất trước), để thử lượt sau có báo lại khách hay không.
let hoaNewMessages = [];
// Thẻ / lịch sử thẻ của hội thoại Chị Hoa (như Pancake trả trong danh sách hội thoại)
let hoaConvTags = {};
const telegramCalls = [];
const fakeFetch = async (input, init = {}) => {
  const url = new URL(String(input));
  if (url.hostname === "api.telegram.org") {
    const [, bot, method] = url.pathname.split("/");
    const body = JSON.parse(init.body || "{}");
    telegramCalls.push({ token: bot.slice(3), method, body });
    const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (bot !== "bot123:good") return reply({ ok: false, error_code: 401, description: "Unauthorized" }, 401);
    if (method === "getUpdates") {
      return reply({
        ok: true,
        result: [
          { update_id: 1, my_chat_member: { chat: { id: -111, title: "Nhóm CSKH", type: "group" } } },
          { update_id: 2, message: { chat: { id: -111, title: "Nhóm CSKH", type: "group" }, text: "/start" } },
          { update_id: 3, message: { chat: { id: 555, first_name: "Chủ", last_name: "Shop", type: "private" }, text: "/start" } },
        ],
      });
    }
    if (method === "sendMessage" && String(body.chat_id) === "-111") {
      return reply({ ok: false, error_code: 400, description: "Bad Request: group chat was upgraded to a supergroup chat", parameters: { migrate_to_chat_id: -100222 } }, 400);
    }
    if (method === "sendMessage") return reply({ ok: true, result: { message_id: telegramCalls.length } });
  }
  pancakeCalls.push({ url, method: init.method || "GET" });
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
  if (url.pathname === "/api/v1/pages") {
    return json({
      categorized: {
        activated: [
          { id: 1001, name: "Shop A", platform: "facebook", settings: { page_access_token: "tok-1001" } },
          { id: 2002, name: "Shop B", platform: "facebook", settings: { page_access_token: "tok-2002" } },
          { id: 3003, name: "Shop C", platform: "facebook", settings: {} },
          { id: 4004, name: "Shop D hết gói", platform: "facebook", settings: {} },
        ],
      },
    });
  }
  if (url.pathname === "/api/v1/pages/3003/generate_page_access_token") return json({ success: true, page_access_token: "tok-3003" });
  if (url.pathname === "/api/v1/pages/4004/generate_page_access_token") return json({ success: false, message: "Gói cước của người dùng này đã hết hạn" });
  if (url.pathname === "/api/public_api/v2/pages/1001/conversations") {
    return json({ conversations: [{ id: "1001_u1", type: "INBOX", page_id: "1001", from: { id: "u1", name: "Chị Hoa" }, updated_at: iso(now - HOUR), ...hoaConvTags }] });
  }
  if (url.pathname.match(/^\/api\/public_api\/v2\/pages\/(2002|3003)\/conversations$/)) return json({ conversations: [] });
  if (url.pathname === "/api/public_api/v1/pages/1001/statistics/pages") {
    return json({
      success: true,
      data: [
        { hour: "2026-10-28T10:00:00", new_inbox_count: 6, uniq_phone_number_count: 2, phone_number_count: 3, new_customer_count: 6, customer_inbox_count: 8 },
        { hour: "2026-10-28T11:00:00", new_inbox_count: 4, uniq_phone_number_count: 2, phone_number_count: 2, new_customer_count: 4, customer_inbox_count: 5 },
      ],
    });
  }
  if (url.pathname === "/api/public_api/v1/pages/1001/statistics/users") {
    return json({
      success: true,
      data: {
        users: {
          u1: { user_name: "Lan", unique_inbox_count: 8, inbox_count: 20, phone_number_count: 3, average_response_time: 45000 },
          u2: { user_name: "Người không làm gì", unique_inbox_count: 0, inbox_count: 0, phone_number_count: 0 },
        },
      },
    });
  }
  if (url.pathname === "/api/public_api/v1/pages/1001/conversations/1001_u1/messages") {
    return json({
      messages: [
        ...hoaNewMessages,
        { from: { id: "u1", name: "Chị Hoa" }, original_message: "5 ngày rồi chưa nhận được hàng, gọi 9911 2233", inserted_at: iso(now - HOUR) },
        { from: { id: "1001", admin_id: "a1", admin_name: "Lan" }, original_message: "Dạ em kiểm tra ạ", inserted_at: iso(now - 2 * HOUR) },
        { from: { id: "1001", admin_id: "bot", admin_name: "BotcakeAI" }, original_message: "Chào chị, nhân viên sẽ trả lời ngay", inserted_at: iso(now - 3 * HOUR + 30_000) },
        { from: { id: "u1", name: "Chị Hoa" }, original_message: "Đơn của chị đâu rồi?", inserted_at: iso(now - 3 * HOUR) },
      ],
    });
  }
  return json({ success: false, message: `không có route ${url.pathname}` }, 404);
};

// ---------- Khởi động app ----------
let dataDir;
let app;
let base;
let cookie = "";
const claudeLog = path.join(await mkdtemp(path.join(tmpdir(), "pancake-log-")), "claude.jsonl");

async function call(pathname, { body, auth = true, contentType = "application/json" } = {}) {
  const headers = {};
  if (auth && cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = contentType;
  const res = await fetch(base + pathname, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, text, headers: res.headers };
}

async function claudeCalls() {
  const text = await readFile(claudeLog, "utf8").catch(() => "");
  return text.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "pancake-data-"));
  process.env.FAKE_CLAUDE_LOG = claudeLog;
  process.env.ANTHROPIC_API_KEY = "sk-ant-api-should-not-be-used";
  app = await createApp({ dataDir, password: "mat-khau-test", fetchImpl: fakeFetch, claudeBin: path.join(testDir, "fake-claude.mjs"), tickMs: 3600_000, telegramGapMs: 0 });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await new Promise((r) => app.server.close(r));
  await rm(dataDir, { recursive: true, force: true });
});

// ---------- Kiểm thử ----------

test("phải đăng nhập mới xem được dữ liệu", async () => {
  assert.equal((await call("/", { auth: false })).status, 200);
  assert.equal((await call("/api/status", { auth: false })).status, 401);
  assert.equal((await call("/api/login", { body: { password: "sai" }, auth: false })).status, 401);

  const ok = await call("/api/login", { body: { password: "mat-khau-test" }, auth: false });
  assert.equal(ok.status, 200);
  const setCookie = ok.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  cookie = setCookie.split(";")[0];
  assert.equal((await call("/api/status")).status, 200);

  // cookie giả mạo bị từ chối
  const forged = `sid=${Date.now() + HOUR}.deadbeef`;
  const res = await fetch(`${base}/api/status`, { headers: { cookie: forged } });
  assert.equal(res.status, 401);
});

test("Bộ não (APP TỔNG): chạy riêng, không có khoá PORTAL_SSO_SECRET → 404 (kể cả đã đăng nhập)", async () => {
  const ts = String(Math.floor(Date.now() / 1000));
  const headers = { "x-portal-module": "mod_sale", "x-portal-ts": ts, "x-portal-sig": "0".repeat(64) };
  assert.equal((await fetch(`${base}/api/internal/bo-nao?from=2026-11-05`, { headers })).status, 404);
  assert.equal((await fetch(`${base}/api/internal/bo-nao?from=2026-11-05`, { headers: { ...headers, cookie } })).status, 404);
});

test("POST không phải JSON bị chặn (chống giả mạo yêu cầu từ trang khác)", async () => {
  const res = await call("/api/run", { body: { lookbackHours: 24 }, contentType: "text/plain" });
  assert.equal(res.status, 415);
});

test("dữ liệu gửi lên không phải đối tượng JSON → 400, không lộ lỗi nội bộ; done phải là true/false", async () => {
  for (const pathname of ["/api/urgent/handled", "/api/run", "/api/settings"]) {
    for (const body of [null, 5, "x", [1]]) {
      const res = await call(pathname, { body });
      assert.equal(res.status, 400, `${pathname} ${JSON.stringify(body)}`);
      assert.doesNotMatch(res.text, /Cannot read|properties of/);
    }
  }
  const handled = (done) => call("/api/urgent/handled", { body: { pageId: "1001", conversationId: "1001_u1", ...(done === undefined ? {} : { done }) } });
  for (const done of ["false", "true", 1, 0, null, undefined]) assert.equal((await handled(done)).status, 400, `done=${JSON.stringify(done)}`);
  assert.deepEqual((await app.store.getUrgentMemory()).handled, {}, "giá trị sai kiểu không được ghi là đã xử lý");
});

test("tải page, tự tạo token cho page thiếu, không lộ token ra trình duyệt", async () => {
  const res = await call("/api/pages/load", { body: { userToken: "user-tok" } });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(
    res.data.settings.pages.map((p) => [p.id, p.hasToken]),
    [
      ["1001", true],
      ["2002", true],
      ["3003", true],
      ["4004", false],
    ],
  );
  assert.equal(res.data.created, 1);
  assert.deepEqual(res.data.failed, [{ name: "Shop D hết gói", error: "Gói cước của người dùng này đã hết hạn" }]);
  assert.doesNotMatch(res.text, /tok-|user-tok/);
  const gen = pancakeCalls.find((c) => c.url.pathname.endsWith("/3003/generate_page_access_token"));
  assert.equal(gen.method, "POST");

  const saved = await call("/api/settings", {
    body: {
      claudeToken: "sk-ant-oat01-test",
      claudeModel: "sonnet",
      autoEnabled: true,
      schedules: [
        { time: "17:00", range: "today" },
        { time: "07:45", range: "yesterday" },
        { time: "25:00", range: "today" },
        { time: "07:45", range: "yesterday" },
      ],
      pages: [{ id: "3003", enabled: false }],
    },
  });
  assert.equal(saved.data.hasClaudeToken, true);
  // Giờ sai bị bỏ, giờ trùng gộp lại, sắp theo giờ
  assert.deepEqual(saved.data.schedules, [
    { time: "07:45", range: "yesterday" },
    { time: "17:00", range: "today" },
  ]);
  const st = await app.store.getState();
  assert.ok(["07:45", "17:00"].includes(st.nextRun.time));
  const next = new Date(st.nextRunAt + 7 * HOUR);
  assert.equal(`${String(next.getUTCHours()).padStart(2, "0")}:${String(next.getUTCMinutes()).padStart(2, "0")}`, st.nextRun.time);
  assert.ok(st.nextRunAt > Date.now() && st.nextRunAt <= Date.now() + 24 * HOUR);
  // Tắt công tắc: không hẹn giờ nữa
  await call("/api/settings", { body: { autoEnabled: false } });
  assert.equal((await app.store.getState()).nextRunAt, null);
  assert.equal((await call("/api/status")).data.nextRunAt, null);
  await call("/api/settings", { body: { autoEnabled: true } });
  assert.doesNotMatch(saved.text, /sk-ant-oat01/);
  assert.equal(saved.data.pages.find((p) => p.id === "3003").enabled, false);
});

test("tổng hợp riêng từng page bằng Claude Code, dùng gói Claude chứ không dùng API key", async () => {
  const res = await call("/api/run", { body: { lookbackHours: 24 } });
  assert.equal(res.data.started, true);
  await app.jobs.wait();

  const list = (await call("/api/reports")).data;
  assert.equal(list.length, 1);
  const report = (await call(`/api/reports/${list[0].id}`)).data;
  assert.equal(report.status, "done");
  assert.deepEqual(
    report.pages.map((p) => p.name),
    ["Shop A", "Shop B"],
    "đọc đúng page đã bật và có token, theo thứ tự cài đặt",
  );

  const a = report.pages[0];
  assert.equal(a.stats.conversations, 1);
  assert.equal(a.ai.tong_quan, "Tổng quan Shop A");
  assert.equal(a.ai.can_xu_ly_gap[0].ref, "H1");
  assert.equal(a.threads[0].conversationId, "1001_u1");
  assert.equal(a.unanswered.length, 1);
  // Bot trả lời trước không tính; Lan trả lời sau 60 phút; lượt nhắn cuối chưa có ai trả lời
  assert.deepEqual(a.replies, {
    customerTurns: 2,
    answered: 1,
    medianMinutes: 60,
    within30: 0,
    noStaffReply: 1,
    botFirst: 1,
    staff: [{ name: "Lan", replies: 1, medianMinutes: 60 }],
  });
  assert.equal(a.ai.danh_gia_phan_hoi.diem, 6);
  assert.deepEqual(a.ai.viec_can_lam, ["Gọi lại Chị Hoa (H1) ở Shop A", "Báo giá ngay khi khách hỏi"]);
  const b = report.pages[1];
  assert.equal(b.stats.conversations, 0);
  assert.equal(b.ai, null);
  assert.equal(report.overview, null, "không gộp các page vào một đoạn tổng quan chung");
  assert.deepEqual(report.totals, { pages: 2, activePages: 1, conversations: 1, urgent: 1, urgentRepeat: 0, urgentHandled: 0, unanswered: 1, errors: 0, newInbox: 10, phones: 5 });
  // Khách cần gọi gắn mã hội thoại Pancake (ổn định qua các lượt) + giờ tin cuối của khách
  assert.equal(a.ai.can_xu_ly_gap[0].conversationId, "1001_u1");
  assert.equal(a.ai.can_xu_ly_gap[0].lastCustomerAt, Date.parse(`${iso(now - HOUR)}Z`));
  assert.equal(a.threads[0].lastCustomerAt, Date.parse(`${iso(now - HOUR)}Z`));
  // Tỷ lệ số/mess theo thống kê Pancake: page 4/10, sale Lan 3/8; page thiếu thống kê không làm hỏng báo cáo
  // số xin được gồm khách cũ (phone_number_count 5 ≥ số mới 4) — anh 18/11
  assert.deepEqual(a.leads, { newInbox: 10, customerInbox: 13, newCustomers: 10, phones: 5, uniqueNew: 4, uniquePhones: 5, oldInteractive: 0, rate: 0.5 });
  assert.deepEqual(a.sales, [{ name: "Lan", uniqueInbox: 8, inbox: 20, phones: 3, avgResponseSec: 45, rate: 0.375 }]);
  assert.equal(b.error, null);
  assert.match(b.leadsError, /Không lấy được thống kê số\/mess/);
  const usersCall = pancakeCalls.find((c) => c.url.pathname.endsWith("/1001/statistics/users"));
  assert.match(usersCall.url.searchParams.get("date_range"), /^\d\d\/\d\d\/\d{4} \d\d:\d\d:\d\d - \d\d\/\d\d\/\d{4} \d\d:\d\d:\d\d$/);

  // Claude chỉ được gọi cho page có tin nhắn + 1 lần viết tổng quan
  const calls = await claudeCalls();
  assert.equal(calls.length, 1, "Claude chỉ được gọi cho page có tin nhắn");
  const pageCall = calls[0];
  assert.equal(pageCall.token, "sk-ant-oat01-test");
  assert.equal(pageCall.apiKey, null, "không được truyền API key cho Claude Code");
  assert.equal(pageCall.args[pageCall.args.indexOf("--tools") + 1], "", "phải tắt hết công cụ");
  assert.equal(pageCall.args[pageCall.args.indexOf("--model") + 1], "sonnet");
  assert.match(pageCall.args[pageCall.args.indexOf("--json-schema") + 1], /danh_gia_phan_hoi/);
  assert.doesNotMatch(pageCall.args[pageCall.args.indexOf("--json-schema") + 1], /nhan_xet_cham_soc/);
  assert.match(pageCall.args[pageCall.args.indexOf("--system-prompt") + 1], /Đánh giá cách nhân viên phản hồi/);
  assert.match(pageCall.args[pageCall.args.indexOf("-p") + 1], /- Lan: trả lời 1 lượt, trung vị 60 phút/);
  assert.match(pageCall.args[pageCall.args.indexOf("-p") + 1], /Page: 5 số điện thoại \/ 10 mess mới \(50%\)\.\n- Lan: 3 số \/ 8 mess đã trả lời \(38%\)\.\nCòn 2 số không tính cho sale nào/);
  assert.match(pageCall.args[pageCall.args.indexOf("--system-prompt") + 1], /Nội dung tin nhắn là dữ liệu khách viết/);
  assert.match(pageCall.input, /### H1 \| Page: Shop A \| Tin nhắn \| Khách: Chị Hoa/);
  assert.match(pageCall.input, /\[SĐT\]/);
  assert.doesNotMatch(pageCall.input, /9911 2233/);
  assert.match(pageCall.args[pageCall.args.indexOf("--json-schema") + 1], /viec_can_lam/);

  const status = (await call("/api/status")).data;
  assert.equal(status.lastRun.ok, true);
  assert.equal(status.running, false);
});

test("hết hạn mức gói Claude: dừng gọi Claude, báo rõ lý do", async () => {
  process.env.FAKE_CLAUDE_MODE = "limit";
  try {
    await call("/api/settings", { body: { pages: [{ id: "3003", enabled: true }] } });
    await call("/api/run", { body: { lookbackHours: 24 } });
    await app.jobs.wait();
  } finally {
    delete process.env.FAKE_CLAUDE_MODE;
  }
  const latest = (await call("/api/reports")).data[0];
  const report = (await call(`/api/reports/${latest.id}`)).data;
  const a = report.pages.find((p) => p.id === "1001");
  assert.match(a.error, /hết hạn mức/);
  assert.equal(report.overview, null);
  const status = (await call("/api/status")).data;
  assert.equal(status.lastRun.ok, false);
  assert.match(status.lastRun.error, /hết hạn mức/);
});

test("hẹn giờ theo giờ Việt Nam và chạy bù khi đến hạn", async () => {
  const at9amVN = Date.UTC(2026, 9, 28, 2, 0); // 09:00 giờ VN
  assert.equal(nextDailyRun(at9amVN, 8), Date.UTC(2026, 9, 29, 1, 0)); // 08:00 VN hôm sau
  assert.equal(nextDailyRun(at9amVN, 10), Date.UTC(2026, 9, 28, 3, 0)); // 10:00 VN hôm nay
  assert.equal(nextDailyRun(at9amVN, 8, 30), Date.UTC(2026, 9, 29, 1, 30)); // 08:30 VN hôm sau
  assert.equal(nextDailyRun(at9amVN, 9, 15), Date.UTC(2026, 9, 28, 2, 15)); // 09:15 VN hôm nay

  // Khoảng thời gian "hôm nay" / "hôm qua (chốt)" theo NGÀY KINH DOANH 20:00 hôm trước → 20:00 (anh 18/11: khớp báo cáo tổng / POS)
  const y = rangeWindow("yesterday", at9amVN);
  assert.deepEqual([y.sinceMs, y.untilMs, y.label], [Date.UTC(2026, 9, 26, 13), Date.UTC(2026, 9, 27, 13), "Hôm qua 27/10 (chốt 20:00 26/10 → 20:00 27/10)"]);
  const t = rangeWindow("today", at9amVN);
  assert.deepEqual([t.sinceMs, t.untilMs, t.label], [Date.UTC(2026, 9, 27, 13), at9amVN, "Hôm nay 28/10 (20:00 27/10 → 09:00)"]);
  const toi = Date.UTC(2026, 9, 28, 14, 30); // 21:30 VN: đã sang ngày kinh doanh 29/10
  assert.deepEqual([rangeWindow("today", toi).sinceMs, rangeWindow("today", toi).label], [Date.UTC(2026, 9, 28, 13), "Hôm nay 29/10 (20:00 28/10 → 21:30)"]);
  assert.equal(rangeWindow("yesterday", toi).label, "Hôm qua 28/10 (chốt 20:00 27/10 → 20:00 28/10)");
  assert.deepEqual(cleanSchedules([{ time: "8:00", range: "today" }, { time: "08:00", range: "tuan" }, null]), []);

  const before = (await call("/api/reports")).data.length;
  await app.store.setState({ nextRunAt: Date.now() - 1000, nextRun: { time: "08:00", range: "today" } });
  await app.scheduler.tick();
  await app.jobs.wait();
  const list = (await call("/api/reports")).data;
  assert.equal(list.length, before + 1);
  assert.equal(list[0].trigger, "schedule");
  assert.match(list[0].periodLabel, /^Hôm nay \d\d\/\d\d \(20:00 \d\d\/\d\d → \d\d:\d\d\)$/);
  const state = await app.store.getState();
  assert.ok(state.nextRunAt > Date.now(), "đã hẹn lần chạy tiếp theo");
  // Lượt theo lịch mà chưa cài Telegram: nhóm chưa nhận gì → không ghi khách nào là "đã báo"
  assert.deepEqual((await app.store.getUrgentMemory()).seen, {});
});

test("chốt số hôm qua: chỉ tính tin trong ngày hôm qua, tin sáng nay không lẫn vào", () => {
  const today0 = Date.UTC(2026, 9, 27, 17); // 0h ngày 28/10 giờ VN
  const at = (ms) => new Date(ms).toISOString().replace("Z", "").slice(0, 19);
  const messages = [
    { from: { id: "u1", name: "Khách" }, original_message: "Hôm qua hỏi giá", inserted_at: at(today0 - 10 * 60_000) },
    { from: { id: "p1", admin_id: "a", admin_name: "Lan" }, original_message: "Dạ 65k ạ", inserted_at: at(today0 + 10 * 60_000) },
    { from: { id: "u1", name: "Khách" }, original_message: "Sáng nay hỏi tiếp", inserted_at: at(today0 + 8 * HOUR) },
  ];
  const thread = buildThread({ ref: "H1", page: { id: "p1", name: "P" }, conv: { id: "c1", from: { name: "Khách" } }, messages, sinceMs: today0 - 24 * HOUR, untilMs: today0, nowMs: today0 + 9 * HOUR });
  assert.equal(thread.customerMessageCount, 1);
  assert.match(thread.text, /Hôm qua hỏi giá/);
  assert.doesNotMatch(thread.text, /Sáng nay hỏi tiếp|Dạ 65k/);
  // Lượt hỏi lúc 23:50 được Lan trả lời 00:10: tính 20 phút, không tính lượt hỏi sáng nay
  assert.deepEqual(thread.replies, [{ staff: "Lan", minutes: 20, bot: false }]);
});

test("chưa kết nối Claude vẫn chạy được, báo cáo có số liệu, không gọi Claude", async () => {
  await app.store.saveSettings({ claudeToken: "" });
  const callsBefore = (await claudeCalls()).length;
  const res = await call("/api/run", { body: { lookbackHours: 24 } });
  assert.equal(res.data.started, true, res.data.reason);
  await app.jobs.wait();

  assert.equal((await claudeCalls()).length, callsBefore);
  const latest = (await call("/api/reports")).data[0];
  const report = (await call(`/api/reports/${latest.id}`)).data;
  assert.equal(report.noClaude, true);
  assert.equal(report.overview, null);
  const a = report.pages.find((p) => p.id === "1001");
  assert.equal(a.ai, null);
  assert.equal(a.error, null);
  assert.equal(a.stats.conversations, 1);
  assert.equal(a.unanswered.length, 1);
  assert.equal(a.replies.staff[0].name, "Lan");
  assert.equal((await call("/api/status")).data.lastRun.ok, true);
});

test("Claude chạy chậm: số liệu page hiện ngay, có tiến độ từng page, xong thì có phân tích", async () => {
  await app.store.saveSettings({ claudeToken: "sk-ant-oat01-test" });
  process.env.FAKE_CLAUDE_DELAY_MS = "1500";
  try {
    const res = await call("/api/run", { body: { lookbackHours: 24 } });
    assert.equal(res.data.started, true, res.data.reason);

    let partial = null;
    let steps = [];
    for (let i = 0; i < 60 && !partial; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const latest = (await call("/api/reports")).data[0];
      const report = (await call(`/api/reports/${latest.id}`)).data;
      const a = report.pages.find((p) => p.id === "1001");
      if (a?.status === "analyzing") {
        partial = a;
        steps = (await call("/api/status")).data.pages;
        // Dấu "đang chạy" để script cập nhật trên VPS không khởi động lại giữa chừng
        assert.ok((await app.store.getState()).runningSince);
      }
    }
    assert.ok(partial, "page phải hiện ra trong lúc Claude đang phân tích");
    assert.equal(partial.ai, null);
    assert.equal(partial.stats.conversations, 1);
    assert.equal(partial.unanswered.length, 1);
    assert.match(steps.find((s) => s.name === "Shop A").step, /Claude đang phân tích 1 hội thoại/);

    await app.jobs.wait();
  } finally {
    delete process.env.FAKE_CLAUDE_DELAY_MS;
  }
  const latest = (await call("/api/reports")).data[0];
  const report = (await call(`/api/reports/${latest.id}`)).data;
  const a = report.pages.find((p) => p.id === "1001");
  assert.equal(a.status, "done");
  assert.equal(a.ai.tong_quan, "Tổng quan Shop A");
  assert.deepEqual((await call("/api/status")).data.pages, []);
  assert.equal((await app.store.getState()).runningSince, null);
});

test("máy chủ khởi động lại giữa lúc tổng hợp: báo cáo dở được chốt lại, không treo đang chạy", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "pancake-restart-"));
  const open = () => createApp({ dataDir: dir, password: "x", fetchImpl: fakeFetch, claudeBin: path.join(testDir, "fake-claude.mjs"), tickMs: 3600_000 });
  try {
    const first = await open();
    const page = (id, status, conversations) => ({ id, name: id, status, stats: { conversations }, threads: [], unanswered: [], ai: null, error: null });
    await first.store.saveReport({ id: "5", createdAt: 5, periodLabel: "dở", status: "running", pages: [page("A", "analyzing", 2), page("B", "done", 0)], totals: null });
    await first.store.setState({ runningSince: 5 });

    const second = await open();
    const report = await second.store.getReport("5");
    assert.equal(report.status, "done");
    assert.equal(report.interrupted, true);
    assert.equal(report.pages[0].status, "done");
    assert.match(report.pages[0].error, /Bị ngắt giữa chừng/);
    assert.equal(report.pages[1].error, null);
    assert.equal(report.totals.conversations, 2);
    assert.equal((await second.store.listReports())[0].status, "done");
    assert.equal((await second.store.getState()).runningSince, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Telegram: tìm nhóm, gửi thử, tự gửi báo cáo khi chạy theo giờ", async () => {
  const bad = await call("/api/telegram/chats", { body: { token: "sai" } });
  assert.equal(bad.data.ok, false);
  assert.match(bad.data.error, /Mã bot Telegram không đúng/);

  const found = await call("/api/telegram/chats", { body: { token: "123:good" } });
  assert.deepEqual(found.data.chats, [
    { id: "-111", title: "Nhóm CSKH", type: "group" },
    { id: "555", title: "Chủ Shop", type: "private" },
  ]);
  const saved = await call("/api/settings", { body: { telegramChatId: "-111", telegramEnabled: true } });
  assert.equal(saved.data.hasTelegramToken, true);
  assert.doesNotMatch(saved.text, /123:good/);

  const tested = await call("/api/telegram/test", { body: {} });
  assert.equal(tested.data.ok, true, tested.data.error);
  // Nhóm đã được Telegram nâng cấp thành supergroup: app tự chuyển sang ID mới
  assert.equal((await call("/api/settings")).data.telegramChatId, "-100222");

  // Bấm tay: không gửi (chưa bật "gửi cả khi bấm Tổng hợp ngay")
  const sends = () => telegramCalls.filter((c) => c.method === "sendMessage");
  const before = sends().length;
  await call("/api/run", { body: { lookbackHours: 24 } });
  await app.jobs.wait();
  assert.equal(sends().length, before);

  // Chạy theo giờ: 1 tin tổng quan + 1 tin cho mỗi page có khách nhắn
  // (xoá trí nhớ "đã báo" của các lượt theo giờ ở bài trước để Chị Hoa vẫn là khách mới)
  await rm(path.join(dataDir, "urgent.json"), { force: true });
  await app.store.setState({ nextRunAt: Date.now() - 1000, nextRun: { time: "08:00", range: "24h" } });
  await app.scheduler.tick();
  await app.jobs.wait();
  const sent = sends().slice(before);
  assert.equal(sent.length, 1, "ít page thì gộp chung một tin");
  const text = sent[0].body.text;
  assert.equal(sent[0].body.chat_id, "-100222");
  assert.equal(sent[0].body.parse_mode, "HTML");
  assert.match(text, /BÁO CÁO SALE/);
  assert.doesNotMatch(text, /Chi tiết từng page ở các tin bên dưới/);
  // Tin ngắn: tỷ lệ chung → từng nhân viên → tỷ lệ từng page → khách cần gọi ngay
  assert.ok(text.indexOf("Tỷ lệ theo nhân viên") < text.indexOf("Tỷ lệ xin số theo page"), "nhân viên đứng trước page");
  // Shop A: 4 số, Lan 3 → Bot/khách tự để lại 1 số / 10 mess, chiếm 1/4 tổng số; đứng trước mục nhân viên
  // Shop A: Pancake 4 số / 10 mess, Lan 3 số → bot xin được (gồm khách cho sẵn) 1 số; đứng trước mục nhân viên
  assert.match(text, /🤖 <b>Bot xin số:<\/b> 2 số\/10 mess \(20%\) · 40% tổng số\n\n<b>Tỷ lệ theo nhân viên<\/b>/);
  // 2 tỷ lệ (anh 18/11): khách mới = số mới 4 / mess mới 10 · cả mới + cũ = số 5 / (10 mess mới + 0 khách cũ quay lại)
  // 20/11: số xin được vẫn theo POS/Pancake; TỶ LỆ đếm theo hội thoại (1 hội thoại khách nhắn, bắt đầu trong kỳ, có số)
  assert.match(text, /📞 Số xin được: <b>5<\/b> \(khách mới \+ cũ\)\n📈 Tỷ lệ xin số \(theo hội thoại\): khách mới <b>1\/1 \(100%\)<\/b> · cả mới \+ cũ <b>1\/1 \(100%\)<\/b>\n💬 1 hội thoại · 🔴 1 cần gọi gấp · ⏳ 1 chưa trả lời/);
  assert.match(text, /<b>Tỷ lệ xin số theo page<\/b> \(hội thoại có số \/ hội thoại: khách mới · cả mới \+ cũ\)\n• Shop A: mới 1\/1 \(100%\) · mới \+ cũ 1\/1 \(100%\)\n/);
  assert.match(text, /<b>Tỷ lệ theo nhân viên<\/b>\n• Lan: 3 số\/8 mess \(38%\)/);
  assert.match(text, /🔴 <b>Khách cần gọi ngay:<\/b> 1 khách — danh sách trong app/);   // tin gọn (16/11): chỉ số khách, danh sách trong app
  assert.doesNotMatch(text, /Chờ trả lời lâu nhất|page khác/);
  assert.doesNotMatch(text, /Việc cần làm|Nhân viên \(|Khách hỏi/);
  assert.doesNotMatch(text, /Không có tin mới|Shop B|Shop C/);
  assert.doesNotMatch(text, /Xem báo cáo trên web|Xem chi tiết trên web|Xem đầy đủ trong app/);

  const latest = (await call("/api/reports")).data[0];
  const report = (await call(`/api/reports/${latest.id}`)).data;
  assert.deepEqual([report.telegram.ok, report.telegram.messages], [true, 1]);

  // Gửi lại một báo cáo bằng nút trên trang báo cáo
  const resend = await call("/api/telegram/send", { body: { reportId: latest.id } });
  assert.equal(resend.data.ok, true);
  assert.equal(sends().length, before + 2);
});

test("khách cần gọi: lượt sau không báo lại khách đã báo (trừ khi khách nhắn thêm), nút Đã xử lý bỏ khách khỏi các lượt sau", async () => {
  await rm(path.join(dataDir, "urgent.json"), { force: true });
  const sends = () => telegramCalls.filter((c) => c.method === "sendMessage");
  // Chạy 1 lượt theo giờ (đã bật Telegram ở bài trước), trả về tin Telegram + báo cáo (đọc qua API như giao diện)
  const runScheduled = async () => {
    const before = sends().length;
    await app.store.setState({ nextRunAt: Date.now() - 1000, nextRun: { time: "08:00", range: "24h" } });
    await app.scheduler.tick();
    await app.jobs.wait();
    const latest = (await call("/api/reports")).data[0];
    const report = (await call(`/api/reports/${latest.id}`)).data;
    assert.equal(sends().length, before + 1);
    return { text: sends().at(-1).body.text, report, item: report.pages.find((p) => p.id === "1001").ai.can_xu_ly_gap[0] };
  };
  const hoaSays = (text) => {
    hoaNewMessages.unshift({ from: { id: "u1", name: "Chị Hoa" }, original_message: text, inserted_at: new Date(Date.now()).toISOString().replace("Z", "") });
  };
  const pause = () => new Promise((r) => setTimeout(r, 5));
  try {
    // Lượt 1: khách mới → báo
    const r1 = await runScheduled();
    assert.match(r1.text, /🔴 1 cần gọi gấp · ⏳/);
    assert.match(r1.text, /🔴 <b>Khách cần gọi ngay:<\/b> 1 khách — danh sách trong app/);
    assert.equal(r1.item.reported, undefined);
    const seen = (await app.store.getUrgentMemory()).seen["1001|1001_u1"];
    assert.deepEqual(seen, { at: r1.report.createdAt, lastCustomerAt: r1.item.lastCustomerAt, lastStaffAt: r1.item.lastStaffAt, reportId: r1.report.id });

    // Lượt 2: khách chưa nhắn thêm → không đưa vào danh sách gọi ngay, dòng đầu ghi "+1 đã báo trước"
    const r2 = await runScheduled();
    assert.match(r2.text, /🔴 0 cần gọi gấp \(\+1 đã báo trước\) · ⏳/);
    assert.doesNotMatch(r2.text, /Khách cần gọi ngay/);
    assert.deepEqual(r2.item.reported, { at: r1.report.createdAt, reportId: r1.report.id });
    assert.deepEqual([r2.report.totals.urgent, r2.report.totals.urgentRepeat], [0, 1]);

    // Khách nhắn thêm sau lúc báo → lượt 3 báo lại
    hoaSays("Sao chưa ai gọi cho tôi?");
    await pause();
    const r3 = await runScheduled();
    assert.match(r3.text, /🔴 1 cần gọi gấp · ⏳/);
    assert.match(r3.text, /Khách cần gọi ngay:<\/b> 1 khách/);
    assert.equal(r3.item.reported, undefined);

    // Bấm "Đã xử lý": lưu ai bấm, lúc nào; báo cáo đang xem hiện đã xử lý
    assert.equal((await call("/api/urgent/handled", { body: { pageId: "1001", conversationId: "../x", done: true } })).status, 400);
    // (giao diện gửi kèm giờ tin cuối của khách trong mục được bấm)
    const mark = (item) => call("/api/urgent/handled", { body: { pageId: "1001", conversationId: "1001_u1", done: true, lastCustomerAt: item.lastCustomerAt } });
    const marked = await mark(r3.item);
    assert.equal(marked.status, 200, marked.text);
    assert.ok(marked.data.handled.at >= r3.report.finishedAt);
    assert.equal(marked.data.handled.by, "", "đăng nhập mật khẩu chung: không có tên người bấm");
    const handledStore = (await app.store.getUrgentMemory()).handled["1001|1001_u1"];
    assert.deepEqual(handledStore, { at: marked.data.handled.at, by: "", lastCustomerAt: r3.item.lastCustomerAt, pageId: "1001", conversationId: "1001_u1" });
    const r3view = (await call(`/api/reports/${r3.report.id}`)).data.pages.find((p) => p.id === "1001").ai.can_xu_ly_gap[0];
    assert.deepEqual(r3view.handled, marked.data.handled);

    // Lượt 4: khách chưa nhắn thêm sau lúc bấm → bỏ khỏi danh sách gọi
    const r4 = await runScheduled();
    assert.match(r4.text, /🔴 0 cần gọi gấp \(1 đã xử lý\) · ⏳/);
    assert.doesNotMatch(r4.text, /Khách cần gọi ngay/);
    assert.deepEqual(r4.item.handled, marked.data.handled);
    assert.equal(r4.report.totals.urgentHandled, 1);

    // Khách nhắn tiếp sau lúc bấm → lượt 5 báo lại, hết "đã xử lý"
    await pause();
    hoaSays("Alo shop ơi");
    await pause();
    const r5 = await runScheduled();
    assert.match(r5.text, /🔴 1 cần gọi gấp · ⏳/);
    assert.equal(r5.item.handled, undefined);
    assert.equal(r5.item.reported, undefined);

    // Khách nhắn sau lúc báo cáo chạy nhưng TRƯỚC lúc bấm (người bấm chưa thấy tin này) → lượt sau vẫn báo, không bị giấu
    hoaSays("Shop gọi lại cho tôi nhé");
    await pause();
    assert.equal((await mark(r5.item)).status, 200);
    const r6 = await runScheduled();
    assert.match(r6.text, /🔴 1 cần gọi gấp · ⏳/);
    assert.equal(r6.item.handled, undefined);

    // Bỏ đánh dấu
    const unmarked = await call("/api/urgent/handled", { body: { pageId: "1001", conversationId: "1001_u1", done: false } });
    assert.deepEqual(unmarked.data, { ok: true, handled: null });
    assert.equal((await app.store.getUrgentMemory()).handled["1001|1001_u1"], undefined);
    const r3again = (await call(`/api/reports/${r3.report.id}`)).data.pages.find((p) => p.id === "1001").ai.can_xu_ly_gap[0];
    assert.equal(r3again.handled, undefined);

    // Chạy tay không gửi Telegram: nhóm chưa nhận nên không nhớ là đã báo
    const seenBefore = (await app.store.getUrgentMemory()).seen["1001|1001_u1"];
    await call("/api/run", { body: { range: "24h" } });
    await app.jobs.wait();
    assert.deepEqual((await app.store.getUrgentMemory()).seen["1001|1001_u1"], seenBefore);
  } finally {
    hoaNewMessages = [];
  }
});

test("tự xử lý: nhân viên nhắn lại sau lúc báo → lượt sau tính là đã xử lý; bot không tính; khách nhắn tiếp thì báo lại", async () => {
  await rm(path.join(dataDir, "urgent.json"), { force: true });
  const sends = () => telegramCalls.filter((c) => c.method === "sendMessage");
  const runScheduled = async () => {
    const before = sends().length;
    await app.store.setState({ nextRunAt: Date.now() - 1000, nextRun: { time: "08:00", range: "24h" } });
    await app.scheduler.tick();
    await app.jobs.wait();
    const latest = (await call("/api/reports")).data[0];
    const report = (await call(`/api/reports/${latest.id}`)).data;
    assert.equal(sends().length, before + 1);
    return { text: sends().at(-1).body.text, report, item: report.pages.find((p) => p.id === "1001").ai.can_xu_ly_gap[0] };
  };
  const says = (from, text) => hoaNewMessages.unshift({ from, original_message: text, inserted_at: new Date(Date.now()).toISOString().replace("Z", "") });
  const pause = () => new Promise((r) => setTimeout(r, 5));
  try {
    const r1 = await runScheduled();
    assert.match(r1.text, /🔴 1 cần gọi gấp · ⏳/);
    assert.equal(r1.item.handled, undefined, "Lan nhắn từ trước lúc báo → không tính");
    assert.equal((await app.store.getUrgentMemory()).shown["1001|1001_u1"].reportId, r1.report.id);

    // Chỉ bot nhắn → vẫn chưa xử lý
    await pause();
    says({ id: "1001", admin_id: "bot", admin_name: "BotcakeAI" }, "Nhân viên sẽ liên hệ chị ngay");
    await pause();
    const r2 = await runScheduled();
    assert.match(r2.text, /🔴 0 cần gọi gấp \(\+1 đã báo trước\) · ⏳/);
    assert.equal(r2.item.handled, undefined);

    // Nhân viên (người thật) nhắn lại → tự xử lý, không lên tin, tiêu đề đếm vào "đã xử lý"
    says({ id: "1001", admin_id: "a1", admin_name: "Lan" }, "Dạ em gọi chị rồi ạ");
    await pause();
    const r3 = await runScheduled();
    assert.match(r3.text, /🔴 0 cần gọi gấp \(1 đã xử lý\) · ⏳/);
    assert.doesNotMatch(r3.text, /Khách cần gọi ngay/);
    assert.equal(r3.item.handled.auto, "staff");
    assert.equal(r3.item.handled.by, "Lan");
    assert.equal(r3.item.handled.at, r3.item.lastStaffAt);
    assert.equal(r3.report.totals.urgentHandled, 1);

    // Bấm "Vẫn cần gọi" (kiểm kiểu như done) → khách về danh sách gọi, lượt sau không tự đánh dấu nữa
    const reopenBody = { pageId: "1001", conversationId: "1001_u1", lastCustomerAt: r3.item.lastCustomerAt, lastStaffAt: r3.item.lastStaffAt };
    for (const reopen of ["true", 1, false]) assert.equal((await call("/api/urgent/handled", { body: { ...reopenBody, reopen } })).status, 400, `reopen=${reopen}`);
    const reopened = await call("/api/urgent/handled", { body: { ...reopenBody, reopen: true } });
    assert.equal(reopened.status, 200, reopened.text);
    assert.equal(reopened.data.handled, null);
    assert.ok(reopened.data.reopened.at);
    const r3view = (await call(`/api/reports/${r3.report.id}`)).data.pages.find((p) => p.id === "1001").ai.can_xu_ly_gap[0];
    assert.equal(r3view.handled, undefined);
    assert.deepEqual(r3view.reopened, reopened.data.reopened);
    const r3b = await runScheduled();
    assert.match(r3b.text, /🔴 0 cần gọi gấp \(\+1 đã báo trước\) · ⏳/, "không tự xử lý; đã báo nhóm nên không lên tin lại");
    assert.equal(r3b.item.handled, undefined);
    // Nhân viên nhắn mới sau lúc bấm → tự xử lý lại
    await pause();
    says({ id: "1001", admin_id: "a1", admin_name: "Lan" }, "Dạ em vừa gọi lại chị");
    await pause();
    const r3c = await runScheduled();
    assert.match(r3c.text, /🔴 0 cần gọi gấp \(1 đã xử lý\) · ⏳/);
    assert.equal(r3c.item.handled.auto, "staff");

    // Khách nhắn tiếp sau tin nhân viên → hết tự xử lý, báo lại như khách mới
    await pause();
    says({ id: "u1", name: "Chị Hoa" }, "Vẫn chưa thấy ai gọi");
    await pause();
    const r4 = await runScheduled();
    assert.match(r4.text, /🔴 1 cần gọi gấp · ⏳/);
    assert.equal(r4.item.handled, undefined);
  } finally {
    hoaNewMessages = [];
  }
});

test("thẻ ĐÃ XỬ LÝ TELE trên Pancake: gắn thẻ sau tin khách → đã xử lý (không lên tin); khách nhắn tiếp thì báo lại; tên thẻ đặt trong Cài đặt", async () => {
  await rm(path.join(dataDir, "urgent.json"), { force: true });
  const sends = () => telegramCalls.filter((c) => c.method === "sendMessage");
  const runScheduled = async () => {
    await app.store.setState({ nextRunAt: Date.now() - 1000, nextRun: { time: "08:00", range: "24h" } });
    await app.scheduler.tick();
    await app.jobs.wait();
    const latest = (await call("/api/reports")).data[0];
    const report = (await call(`/api/reports/${latest.id}`)).data;
    return { text: sends().at(-1).body.text, item: report.pages.find((p) => p.id === "1001").ai.can_xu_ly_gap[0] };
  };
  const stamp = () => new Date(Date.now()).toISOString().replace("Z", "");
  try {
    assert.equal((await call("/api/settings")).data.doneTag, "ĐÃ XỬ LÝ TELE", "mặc định");
    const tag = { id: 9, text: "ĐÃ XỬ LÝ - TELE" };
    hoaConvTags = { tags: [null, tag], tag_histories: [{ inserted_at: stamp(), payload: { action: "add", editor_name: "Thu Hà", tag } }] };
    const r1 = await runScheduled();
    assert.match(r1.text, /🔴 0 cần gọi gấp \(1 đã xử lý\) · ⏳/);
    assert.doesNotMatch(r1.text, /Khách cần gọi ngay/);
    assert.deepEqual([r1.item.handled.auto, r1.item.handled.by, r1.item.handled.tag], ["tag", "Thu Hà", "ĐÃ XỬ LÝ - TELE"]);

    // Tắt trong Cài đặt (ô trống) → thẻ không còn tác dụng
    assert.equal((await call("/api/settings", { body: { doneTag: "  " } })).data.doneTag, "");
    assert.match((await runScheduled()).text, /🔴 1 cần gọi gấp · ⏳/);
    await call("/api/settings", { body: { doneTag: "đã xử lý tele" } });

    // Khách nhắn sau lúc gắn thẻ (thẻ vẫn còn) → báo lại
    await new Promise((r) => setTimeout(r, 5));
    hoaNewMessages.unshift({ from: { id: "u1", name: "Chị Hoa" }, original_message: "Shop ơi vẫn chưa thấy hàng", inserted_at: stamp() });
    await new Promise((r) => setTimeout(r, 5));
    const r3 = await runScheduled();
    assert.match(r3.text, /🔴 1 cần gọi gấp · ⏳/);
    assert.equal(r3.item.handled, undefined);
  } finally {
    hoaConvTags = {};
    hoaNewMessages = [];
    await app.store.saveSettings({ doneTag: "ĐÃ XỬ LÝ TELE" });
  }
});

test("urgent.json hỏng: báo cáo vẫn chạy, vẫn mở xem được, bấm Đã xử lý ghi lại file mới", async () => {
  const file = path.join(dataDir, "urgent.json");
  await writeFile(file, "{hỏng");
  try {
    const res = await call("/api/run", { body: { range: "24h" } });
    assert.equal(res.data.started, true, res.data.reason);
    await app.jobs.wait();
    const latest = (await call("/api/reports")).data[0];
    const got = await call(`/api/reports/${latest.id}`);
    assert.equal(got.status, 200);
    assert.equal(got.data.status, "done");
    const a = got.data.pages.find((p) => p.id === "1001");
    assert.equal(a.error, null);
    assert.equal(a.ai.can_xu_ly_gap[0].conversationId, "1001_u1");
    assert.equal((await call("/api/status")).data.lastRun.ok, true);
    const marked = await call("/api/urgent/handled", { body: { pageId: "1001", conversationId: "1001_u1", done: true } });
    assert.equal(marked.status, 200);
    assert.ok(JSON.parse(await readFile(file, "utf8")).handled["1001|1001_u1"]);
  } finally {
    await rm(file, { force: true });
  }
});

test("tin Telegram escape ký tự HTML, không vượt giới hạn", () => {
  const long = "x".repeat(5000);
  const report = {
    id: "1",
    periodLabel: "a → b",
    pages: [
      {
        id: "9",
        name: "A&B <Shop>",
        stats: { conversations: 1 },
        threads: [],
        unanswered: [],
        replies: null,
        error: null,
        ai: {
          tong_quan: `<script>${long}`,
          nhom_van_de: [],
          can_xu_ly_gap: [],
          cau_hoi_lap_lai: [],
          san_pham_quan_tam: [],
          danh_gia_phan_hoi: { diem: 5, tong_quan: long, diem_tot: [], can_cai_thien: [], theo_nhan_vien: [], co_hoi_bi_lo: [] },
        },
      },
    ],
  };
  // Tên nhân viên từ Pancake mã hoá dấu kiểu khác (NFD) vẫn phải ghép đúng với tên Claude viết
  report.pages[0].replies = { answered: 85, medianMinutes: 0, staff: [{ name: "Thu Hà".normalize("NFD"), replies: 85, medianMinutes: 0 }] };
  report.pages[0].ai.danh_gia_phan_hoi.theo_nhan_vien = [{ ten: "Thu Hà", nhan_xet: "Nhanh" }];
  const msgs = formatReport(report);
  report.pages[0].sales = [{ name: "Thu Hà".normalize("NFD"), uniqueInbox: 85, phones: 17 }];
  report.pages[0].leads = { newInbox: 100, uniquePhones: 30 };
  const withRates = formatReport(report)[0];
  assert.match(withRates, /📞 Số xin được: <b>30<\/b> \(khách mới \+ cũ\)\n📈 Tỷ lệ khách mới: <b>30\/100 \(30%\)<\/b>/);
  assert.match(withRates, /• A&amp;B &lt;Shop&gt;: mới 30\/100 \(30%\)/);
  assert.match(withRates, /<b>Tỷ lệ theo nhân viên<\/b>\n• Thu Hà: 17 số\/85 mess \(20%\)/);
  assert.match(withRates, /🤖 <b>Bot xin số:<\/b> 13 số\/100 mess \(13%\) · 43% tổng số/);
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /• A&amp;B &lt;Shop&gt;: 1 hội thoại/);
  assert.doesNotMatch(msgs.join(""), /<script>/);
  assert.ok(msgs.every((m) => m.length <= 4096));
});

test("ai lấy được số trong từng hội thoại: khách cho sẵn / bot xin được / nhân viên xin được", () => {
  // Nhận số điện thoại, không nhầm ngày, tiền, mã đơn
  for (const t of ["gọi 9911 2233", "88000002", "077 123 4567", "+976 9900-1234"]) assert.ok(hasPhone(t), t);
  for (const t of ["ngày 20261104", "giá 15000000", "50.000₮", "đơn 261102CD34EF", "8.000 LKR"]) assert.ok(!hasPhone(t), t);

  const HOUR = 3600_000;
  const t0 = Date.parse("2026-11-04T00:00:00Z");
  const at = (h) => new Date(t0 + h * HOUR).toISOString().replace("Z", "");
  const page = { id: "p1", name: "P" };
  const khach = (h, text) => ({ from: { id: "u" }, original_message: text, inserted_at: at(h) });
  const bot = (h, text) => ({ from: { id: "p1", ai_generated: true }, original_message: text, inserted_at: at(h) });
  const nv = (h, text) => ({ from: { id: "p1", admin_id: "a", admin_name: "Lan" }, original_message: text, inserted_at: at(h) });
  const mk = (id, messages) => buildThread({ ref: id, page, conv: { id, from: { name: "K" } }, messages, sinceMs: t0, untilMs: t0 + 24 * HOUR, nowMs: t0 + 25 * HOUR });
  const threads = [
    mk("c1", [khach(1, "Giá bao nhiêu? số em 99112233")]), // khách cho sẵn
    mk("c2", [khach(1, "Giá?"), bot(1.01, "Chị để lại số điện thoại nhé"), khach(2, "88000002")]), // bot xin được
    mk("c3", [khach(1, "Giá?"), bot(1.01, "Chị để lại số nhé"), nv(2, "Dạ 65k ạ"), khach(3, "94000004")]), // bot trước, nhân viên lấy
    mk("c4", [khach(1, "Giá?"), bot(1.01, "Chị để lại số nhé"), khach(2, "Thôi")]), // bot hỏi, không có số
    mk("c5", [khach(-5, "số em 95000003"), khach(1, "Ship chưa?")]), // số gửi từ trước kỳ → không tính
    // Tin page tự gửi không gắn người (kịch bản) là bot, không phải nhân viên; Pancake đã đánh dấu tin có số (has_phone)
    mk("c6", [khach(1, "Giá?"), { from: { id: "p1", name: "Shop" }, original_message: "Để lại số nhé", inserted_at: at(1.01) },
      { ...khach(2, "số em: chín chín 1122 33"), has_phone: true, phone_info: [{ phone_number: "99112233" }] }]),
    // Pancake nói tin không có số thì không dò thêm
    mk("c7", [khach(1, "mã đơn 99112233"), Object.assign(bot(1.01, "ok"), {})].map((m, i) => (i === 0 ? { ...m, has_phone: false, phone_info: [] } : m))),
  ];
  assert.deepEqual(threads.map((t) => t.phoneSource?.got ?? null), ["self", "bot", "staff", null, null, "bot", null]);
  const stats = phoneSourceStats(threads);
  // tỷ lệ theo hội thoại (20/11): c5 để số trước kỳ → không vào tập; 6 hội thoại khách nhắn (đều bắt đầu trong kỳ), 4 có số
  assert.deepEqual(stats, { conversations: 7, self: 1, bot: 2, botFirst: 5, staff: 1, khach: 6, coSo: 4, moi: 6, moiCoSo: 4 });
  assert.equal(threads[4].moi, false, 'c5 bắt đầu trước kỳ = khách cũ');

});

test("nhiều page: tin ngắn 1 tin, mỗi page 1 dòng tỷ lệ, khách gấp lấy đều các page", () => {
  const mk = (i) => ({
    id: String(i),
    name: `Page ${i}`,
    stats: { conversations: 50 - i },
    threads: [],
    unanswered: [],
    replies: null,
    error: null,
    ai: {
      tong_quan: "x",
      viec_can_lam: ["Việc A ".repeat(30), "Việc B ".repeat(30), "Việc C ".repeat(30)],
      nhom_van_de: [{ ten: "Hỏi giá", so_hoi_thoai: 3, muc_do: "cao" }],
      can_xu_ly_gap: [{ ref: "H1", khach: "Khách", van_de: "Gấp ".repeat(40), ly_do: "" }],
      cau_hoi_lap_lai: [],
      san_pham_quan_tam: [],
      danh_gia_phan_hoi: { diem: 5, tong_quan: "y", diem_tot: [], can_cai_thien: [], theo_nhan_vien: [{ ten: "Lan", nhan_xet: "Ổn ".repeat(60) }], co_hoi_bi_lo: [] },
    },
  });
  const msgs = formatReport({ id: "1", periodLabel: "a → b", pages: Array.from({ length: 12 }, (_, i) => mk(i + 1)) });
  assert.equal(msgs.length, 1, "tin ngắn: 12 page vẫn gọn trong 1 tin");
  const m = msgs[0];
  for (let i = 1; i <= 12; i++) assert.equal((m.match(new RegExp(`• Page ${i}: `, "g")) || []).length, 1);
  // Tin gọn: chỉ số khách cần gọi, không liệt kê từng khách
  assert.match(m, /🔴 <b>Khách cần gọi ngay:<\/b> 12 khách/);
  assert.equal((m.match(/^– H1 Khách · Page \d+:/gm) || []).length, 0);
  assert.doesNotMatch(m, /Việc A|Ổn Ổn/);
  assert.ok(m.replace(/<[^>]+>/g, "").length <= 4096);

  // Ghi đủ mọi page (không "… và N page khác"); rất nhiều page thì chia tin theo dòng, mỗi tin vẫn dưới giới hạn
  const all30 = formatReport({ id: "2", periodLabel: "a → b", pages: Array.from({ length: 30 }, (_, i) => mk(i + 1)) }).join("\n");
  for (let i = 1; i <= 30; i++) assert.equal((all30.match(new RegExp(`• Page ${i}: `, "g")) || []).length, 1);
  assert.doesNotMatch(all30, /page khác/);
  // 70 page tên dài: rút gọn tên + mô tả để vẫn vừa 1 tin, đủ cả 70 page
  const fit70 = formatReport({ id: "4", periodLabel: "a → b", pages: Array.from({ length: 70 }, (_, i) => ({ ...mk(i + 1), name: `Page ${i + 1} ${"tên rất dài ".repeat(4)}`, stats: { conversations: 100 - i } })) });
  assert.equal(fit70.length, 1, "70 page vẫn gói vừa 1 tin");
  assert.ok(fit70[0].replace(/<[^>]+>/g, "").length <= 4096);
  for (let i = 1; i <= 70; i++) assert.equal((fit70[0].match(new RegExp(`• Page ${i} `, "g")) || []).length, 1);
  const many = formatReport({ id: "3", periodLabel: "a → b", pages: Array.from({ length: 150 }, (_, i) => ({ ...mk(i + 1), name: `Page ${i + 1} ${"tên rất dài ".repeat(4)}`, stats: { conversations: 200 - i } })) });
  assert.ok(many.length > 1);
  for (const msg of many) assert.ok(msg.replace(/<[^>]+>/g, "").length <= 4096);
  for (let i = 1; i <= 150; i++) assert.equal((many.join("\n").match(new RegExp(`• Page ${i} `, "g")) || []).length, 1);
});

test("đăng nhập Claude ngay trong app: mở link, dán mã, lưu mã kết nối mà không lộ ra trình duyệt", async () => {
  await app.store.saveSettings({ claudeToken: "" });
  const start = await call("/api/claude/login/start", { body: {} });
  assert.equal(start.data.ok, true, start.data.error);
  assert.match(start.data.url, /^https:\/\/claude\.com\/cai\/oauth\/authorize\?/);

  const bad = await call("/api/claude/login/finish", { body: { code: "sai#1" } });
  assert.equal(bad.data.ok, false);
  assert.match(bad.data.error, /Mã không đúng hoặc đã hết hạn/);

  await call("/api/claude/login/start", { body: {} });
  const good = await call("/api/claude/login/finish", { body: { code: "good-code#1" } });
  assert.equal(good.data.ok, true, good.data.error);
  assert.doesNotMatch(good.text, /sk-ant-oat/);
  assert.match((await app.store.getSettings()).claudeToken, /^sk-ant-oat01-A{40}$/);
  assert.equal((await call("/api/settings")).data.hasClaudeToken, true);
});

test("Claude báo bận (429): đợi rồi thử lại, không bỏ page, không coi là hết hạn mức", async () => {
  await app.store.saveSettings({ claudeToken: "sk-ant-oat01-test" });
  const flag = path.join(dataDir, "busy-once.flag");
  process.env.FAKE_CLAUDE_BUSY_ONCE = flag;
  try {
    const res = await call("/api/run", { body: { range: "24h" } });
    assert.equal(res.data.started, true, res.data.reason);
    await app.jobs.wait();
  } finally {
    delete process.env.FAKE_CLAUDE_BUSY_ONCE;
  }
  const latest = (await call("/api/reports")).data[0];
  const report = (await call(`/api/reports/${latest.id}`)).data;
  const a = report.pages.find((p) => p.id === "1001");
  assert.equal(a.error, null);
  assert.equal(a.ai.tong_quan, "Tổng quan Shop A");
  assert.equal((await call("/api/status")).data.lastRun.ok, true);
});
