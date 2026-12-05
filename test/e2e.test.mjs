// Chạy thử bản build extension/background.js với Chrome API, Pancake và Claude đều được giả lập.
// Không gọi mạng thật, không tốn phí.

import { test } from "node:test";
import assert from "node:assert/strict";

const HOUR = 3600 * 1000;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString().replace("Z", "").slice(0, 19); // Pancake: UTC, không kèm múi giờ

// ---------- Chrome giả ----------
const store = {};
const listeners = { message: [], alarm: [], installed: [], startup: [], changed: [], notifClick: [] };
const notifications = [];
const downloads = [];
const alarms = new Map();

globalThis.chrome = {
  storage: {
    local: {
      async get(keys) {
        const list = typeof keys === "string" ? [keys] : keys;
        return Object.fromEntries(list.filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
      },
      async set(obj) {
        Object.assign(store, structuredClone(obj));
      },
    },
    onChanged: { addListener: (fn) => listeners.changed.push(fn) },
  },
  alarms: {
    async create(name, info) {
      alarms.set(name, info);
    },
    async clear(name) {
      alarms.delete(name);
    },
    async get(name) {
      return alarms.get(name);
    },
    onAlarm: { addListener: (fn) => listeners.alarm.push(fn) },
  },
  runtime: {
    onInstalled: { addListener: (fn) => listeners.installed.push(fn) },
    onStartup: { addListener: (fn) => listeners.startup.push(fn) },
    onMessage: { addListener: (fn) => listeners.message.push(fn) },
    getPlatformInfo: async () => ({}),
    openOptionsPage: () => {},
    getURL: (p) => `chrome-extension://test/${p}`,
  },
  notifications: {
    create: (id, opts) => notifications.push({ id, ...opts }),
    clear: () => {},
    onClicked: { addListener: (fn) => listeners.notifClick.push(fn) },
  },
  tabs: { create: () => {} },
  downloads: {
    async download(opts) {
      downloads.push(opts);
      return downloads.length;
    },
  },
};

// ---------- Dữ liệu Pancake giả ----------
const PAGE = "1001";
const shop = (text, t, extra = {}) => ({ from: { id: PAGE, name: "Shop", admin_id: "a1", admin_name: "Lan" }, original_message: text, inserted_at: iso(t), ...extra });
const kh = (id, name, text, t, extra = {}) => ({ from: { id, name }, original_message: text, inserted_at: iso(t), ...extra });

const conversations = [
  { id: `${PAGE}_u1`, type: "INBOX", page_id: PAGE, from: { id: "u1", name: "Chị Hoa" }, updated_at: iso(now - 1 * HOUR), tags: [{ id: 1, text: "Khách mới" }, null] },
  { id: `${PAGE}_u2`, type: "INBOX", page_id: PAGE, from: { id: "u2", name: "Anh Tuấn" }, updated_at: iso(now - 2 * HOUR) },
  { id: `${PAGE}_u3`, type: "COMMENT", page_id: PAGE, from: { id: "u3", name: "Bình luận viên" }, updated_at: iso(now - 3 * HOUR) },
  { id: `${PAGE}_u4`, type: "INBOX", page_id: PAGE, from: { id: "u4", name: "Shop gửi quảng cáo" }, updated_at: iso(now - 4 * HOUR) },
  { id: `${PAGE}_u5`, type: "INBOX", page_id: PAGE, from: { id: "u5", name: "Khách cũ" }, updated_at: iso(now - 30 * HOUR) },
];
// API trả tin nhắn từ mới đến cũ.
const messagesByConv = {
  [`${PAGE}_u1`]: [
    kh("u1", "Chị Hoa", "Sao 5 ngày rồi chưa nhận được hàng, gọi cho chị số 0912 345 678 nhé", now - 1 * HOUR),
    kh("u1", "Chị Hoa", "", now - 1.1 * HOUR, { message: "<div></div>", attachments: [{ type: "photo", url: "x" }] }),
    shop("Dạ em kiểm tra đơn ngay ạ", now - 20 * HOUR),
    kh("u1", "Chị Hoa", "Serum B5 giá bao nhiêu shop?", now - 21 * HOUR),
    kh("u1", "Chị Hoa", "Tin cũ trước kỳ", now - 50 * HOUR),
  ],
  [`${PAGE}_u2`]: [
    shop("Dạ phí ship 30k anh nhé", now - 2 * HOUR),
    kh("u2", "Anh Tuấn", "Ship về Đà Nẵng bao nhiêu?", now - 2.5 * HOUR),
    { from: { id: PAGE }, message: "", attachments: [{ type: "system_message", message: "Lan đã gán hội thoại" }], inserted_at: iso(now - 2.6 * HOUR) },
  ],
  [`${PAGE}_u4`]: [shop("Khuyến mãi 50% hôm nay!", now - 4 * HOUR, { from: { id: PAGE, is_automated: true } })],
};

// ---------- Claude giả (trả SSE như API thật) ----------
const fakeReport = {
  tong_quan: "Khách chủ yếu hỏi phí ship và giao hàng chậm.",
  nhom_van_de: [
    { ten: "Giao hàng chậm", mo_ta: "Khách chưa nhận hàng", so_hoi_thoai: 1, muc_do: "cao", hoi_thoai: ["H1"], trich_dan: ["5 ngày rồi chưa nhận được hàng"], de_xuat: "Kiểm tra đơn vị vận chuyển" },
    { ten: "Hỏi phí ship", mo_ta: "Hỏi phí giao tỉnh", so_hoi_thoai: 1, muc_do: "thap", hoi_thoai: ["H2"], trich_dan: ["Ship về Đà Nẵng bao nhiêu?"], de_xuat: "Ghim bảng phí ship" },
  ],
  can_xu_ly_gap: [{ ref: "H1", khach: "Chị Hoa", van_de: "Chưa nhận hàng sau 5 ngày", ly_do: "Khách sốt ruột" }],
  cau_hoi_lap_lai: [{ cau_hoi: "Phí ship bao nhiêu?", so_lan: 1, goi_y_tra_loi: "Dạ phí ship 30k toàn quốc ạ" }],
  san_pham_quan_tam: [{ ten: "Serum B5", so_lan: 1, ghi_chu: "" }],
  nhan_xet_cham_soc: "Trả lời nhanh nhưng chưa xử lý khiếu nại giao hàng.",
};

function sse(events) {
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

function claudeResponse() {
  const text = JSON.stringify(fakeReport);
  return new Response(
    sse([
      { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1500, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: text.slice(0, 40) } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: text.slice(40) } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 400 } },
      { type: "message_stop" },
    ]),
    { status: 200, headers: { "content-type": "text/event-stream", "request-id": "req_test" } },
  );
}

// ---------- fetch giả ----------
const calls = [];
let claudeBody = null;
let claudeHeaders = null;

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  calls.push({ url, at: Date.now() });
  if (url.hostname === "api.anthropic.com") {
    claudeBody = JSON.parse(init.body);
    claudeHeaders = new Headers(init.headers);
    return claudeResponse();
  }
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
  if (url.pathname === "/api/public_api/v2/pages/1001/conversations") {
    // lần đầu trả 429 để kiểm tra cơ chế thử lại
    if (calls.filter((c) => c.url.pathname === url.pathname).length === 1) return json({}, 429);
    return json({ conversations });
  }
  const m = url.pathname.match(/^\/api\/public_api\/v1\/pages\/1001\/conversations\/([^/]+)\/messages$/);
  if (m) return json({ success: true, messages: messagesByConv[decodeURIComponent(m[1])] || [] });
  if (url.pathname === "/api/public_api/v2/pages/2002/conversations") return json({}, 401);
  if (url.pathname === "/api/v1/pages/3003/generate_page_access_token" && init.method === "POST") {
    return json({ success: true, data: { page_access_token: "tok-3003-new" } });
  }
  if (url.pathname === "/api/v1/pages/4004/generate_page_access_token") return json({}, 403);
  if (url.pathname === "/api/v1/pages") return json({ categorized: { activated: [{ id: 1001, name: "Shop Mỹ Phẩm A", platform: "facebook", settings: { page_access_token: "tok-1001" } }, { id: 3003, name: "Page không phải admin", settings: {} }] } });
  return json({ success: false, message: `không có route ${url.pathname}` }, 404);
};

function sendMessage(msg) {
  return new Promise((resolve) => {
    for (const fn of listeners.message) if (fn(msg, {}, resolve) === true) return;
    resolve(undefined);
  });
}

async function waitForIdle() {
  for (let i = 0; i < 200; i++) {
    await new Promise((r) => setTimeout(r, 50));
    if (store.runState && !store.runState.running && store.runState.lastRun) return;
  }
  throw new Error("job không kết thúc");
}

await import("../extension/background.js");

test("tải danh sách page từ User Access Token", async () => {
  const res = await sendMessage({ type: "load-pages", userToken: "user-tok" });
  assert.equal(res.ok, true);
  assert.deepEqual(
    res.pages.map((p) => [p.id, p.pageAccessToken]),
    [
      ["1001", "tok-1001"],
      ["3003", ""],
    ],
  );
  const call = calls.find((c) => c.url.pathname === "/api/v1/pages");
  assert.equal(call.url.searchParams.get("access_token"), "user-tok");
});

test("tự tạo token cho page thiếu, page không phải admin thì báo lý do", async () => {
  const res = await sendMessage({ type: "generate-page-tokens", userToken: "user-tok", pageIds: ["3003", "4004"] });
  assert.equal(res.ok, true);
  assert.deepEqual(res.results, [
    { id: "3003", token: "tok-3003-new" },
    { id: "4004", token: "", error: "Tài khoản không phải quản trị viên page này" },
  ]);
  const call = calls.find((c) => c.url.pathname === "/api/v1/pages/3003/generate_page_access_token");
  assert.equal(call.url.searchParams.get("access_token"), "user-tok");
});

test("chưa cài đặt thì không chạy và báo lý do", async () => {
  const res = await sendMessage({ type: "run-now", lookbackHours: 24 });
  assert.equal(res.started, false);
  assert.match(res.reason, /Chưa chọn page/);
});

test("đọc hội thoại, gửi Claude và lưu báo cáo", async () => {
  store.settings = {
    claudeApiKey: "sk-ant-test",
    pages: [
      { id: "1001", name: "Shop Mỹ Phẩm A", pageAccessToken: "tok-1001", enabled: true },
      { id: "2002", name: "Page token hỏng", pageAccessToken: "bad", enabled: true },
      { id: "3003", name: "Page tắt", pageAccessToken: "x", enabled: false },
    ],
    businessContext: "Shop mỹ phẩm",
    maxConversationsPerPage: 150,
    notify: true,
  };
  const res = await sendMessage({ type: "run-now", lookbackHours: 24 });
  assert.equal(res.started, true);
  await waitForIdle();

  assert.equal(store.runState.lastRun.ok, true, store.runState.lastRun.error);
  const report = store.reports[0];

  // Pancake: đúng token, có since/until, giãn cách >= ~250ms giữa các lần gọi
  const convCall = calls.find((c) => c.url.pathname.endsWith("/1001/conversations"));
  assert.equal(convCall.url.searchParams.get("page_access_token"), "tok-1001");
  assert.ok(Number(convCall.url.searchParams.get("since")) > 0);
  const pancakeCalls = calls.filter((c) => c.url.hostname === "pages.fm" && c.url.pathname.includes("/1001/"));
  for (let i = 1; i < pancakeCalls.length; i++) assert.ok(pancakeCalls[i].at - pancakeCalls[i - 1].at >= 240, "gọi Pancake quá nhanh");
  assert.ok(!calls.some((c) => c.url.pathname.startsWith("/api/public_api/") && c.url.pathname.includes("/3003/")), "page đã tắt vẫn bị đọc");

  // Lọc: bỏ bình luận (mặc định), bỏ hội thoại cũ, bỏ hội thoại chỉ có shop nhắn
  assert.deepEqual(report.threads.map((t) => [t.ref, t.customer]), [
    ["H1", "Chị Hoa"],
    ["H2", "Anh Tuấn"],
  ]);
  assert.equal(report.stats.conversations, 2);

  // Chưa trả lời: chỉ Chị Hoa (tin cuối là của khách)
  assert.equal(report.unanswered.length, 1);
  assert.equal(report.unanswered[0].customer, "Chị Hoa");
  assert.match(report.unanswered[0].lastText, /\[Ảnh\].*chưa nhận được hàng/);
  assert.ok(report.unanswered[0].waitingMinutes >= 59);

  // Page lỗi được ghi lại, không làm hỏng cả báo cáo
  assert.equal(report.errors.length, 1);
  assert.equal(report.errors[0].pageName, "Page token hỏng");

  // Yêu cầu gửi Claude
  assert.equal(claudeBody.model, "claude-opus-5-5");
  assert.equal(claudeBody.fallbacks, "default");
  assert.equal(claudeBody.stream, true);
  assert.equal(claudeBody.output_config.effort, "medium");
  assert.equal(claudeBody.output_config.format.type, "json_schema");
  assert.match(claudeHeaders.get("anthropic-beta"), /server-side-fallback-2026-07-01/);
  assert.equal(claudeHeaders.get("authorization"), "Bearer sk-ant-test");
  const prompt = claudeBody.messages[0].content;
  assert.match(prompt, /### H1 \| Page: Shop Mỹ Phẩm A \| Tin nhắn \| Khách: Chị Hoa/);
  assert.match(prompt, /Thẻ: Khách mới/);
  assert.match(prompt, /Shop \(Lan\): Dạ em kiểm tra đơn ngay ạ/);
  assert.match(prompt, /\[SĐT\]/);
  assert.doesNotMatch(prompt, /0912 345 678/);
  assert.match(prompt, /\(tin nhắn trước kỳ, để hiểu ngữ cảnh\)\n.*Tin cũ trước kỳ/);
  assert.doesNotMatch(prompt, /Lan đã gán hội thoại/);
  assert.doesNotMatch(prompt, /Khuyến mãi 50%/);
  assert.match(prompt, /Shop mỹ phẩm/);

  // Báo cáo + thông báo
  assert.equal(report.ai.can_xu_ly_gap[0].ref, "H1");
  assert.equal(report.usage.inputTokens, 1500);
  assert.equal(report.usage.outputTokens, 400);
  const notif = notifications.at(-1);
  assert.equal(notif.id, `report-${report.id}`);
  assert.match(notif.message, /2 hội thoại, 1 cần xử lý gấp, 1 chưa trả lời/);
});

test("lưu cài đặt thì đặt lịch chạy hằng ngày đúng giờ", async () => {
  store.settings = { ...store.settings, scheduleMode: "daily", dailyHour: 8 };
  await sendMessage({ type: "settings-saved" });
  const alarm = alarms.get("pancake-auto");
  assert.equal(alarm.periodInMinutes, 1440);
  const next = new Date(alarm.when);
  assert.equal(next.getHours(), 8);
  assert.ok(alarm.when > Date.now() && alarm.when <= Date.now() + 24 * HOUR);

  store.settings = { ...store.settings, scheduleMode: "off" };
  await sendMessage({ type: "settings-saved" });
  assert.equal(alarms.has("pancake-auto"), false);
});

test("không có API key: lưu hội thoại ra file cho Claude trong app đọc, không gọi Claude API", async () => {
  const claudeCallsBefore = calls.filter((c) => c.url.hostname === "api.anthropic.com").length;
  const reportsBefore = store.reports.length;
  store.settings = {
    claudeApiKey: "",
    pages: [{ id: "1001", name: "Shop Mỹ Phẩm A", pageAccessToken: "tok-1001", enabled: true }],
    businessContext: "Shop mỹ phẩm",
    maxConversationsPerPage: 150,
    notify: true,
  };
  const res = await sendMessage({ type: "run-now", lookbackHours: 24 });
  assert.equal(res.started, true);
  for (let i = 0; i < 200 && store.reports.length === reportsBefore; i++) await new Promise((r) => setTimeout(r, 50));

  assert.equal(store.runState.lastRun.ok, true, store.runState.lastRun.error);
  assert.equal(calls.filter((c) => c.url.hostname === "api.anthropic.com").length, claudeCallsBefore);

  const report = store.reports[0];
  assert.equal(report.exportOnly, true);
  assert.equal(report.ai, null);
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].filename, /^pancake-hoi-thoai\/hoi-thoai_\d{4}-\d\d-\d\d_\d{4}\.md$/);
  assert.equal(downloads[0].saveAs, false);
  assert.deepEqual(report.exportedFiles, [downloads[0].filename]);

  const b64 = downloads[0].url.replace(/^data:text\/markdown;charset=utf-8;base64,/, "");
  const text = Buffer.from(b64, "base64").toString("utf8");
  assert.match(text, /^# Hội thoại Pancake cần tổng hợp/);
  assert.match(text, /Giới thiệu shop: Shop mỹ phẩm/);
  assert.match(text, /- H1 \| Shop Mỹ Phẩm A \| Chị Hoa \| chờ \d+ phút/);
  assert.match(text, /### H1 \| Page: Shop Mỹ Phẩm A \| Tin nhắn \| Khách: Chị Hoa/);
  assert.match(text, /- H1: https:\/\/pancake\.vn\/1001\?c_id=1001_u1/);
  assert.doesNotMatch(text, /0912 345 678/);

  assert.equal(notifications.at(-1).title, "Đã lưu hội thoại Pancake");
  assert.match(notifications.at(-1).message, /\/tong-hop-pancake/);
});
