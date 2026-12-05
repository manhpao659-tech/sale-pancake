// Khách cần gọi ngay qua các lượt: bỏ trùng khách đã báo, nút "Đã xử lý", ai bấm (vào qua APP TỔNG), dữ liệu cũ.
// Chạy riêng 1 tiến trình (node --test) nên đặt được khoá SSO trước khi nạp máy chủ.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHmac, randomBytes } from "node:crypto";
import { linkUrgent, markRepeats, markTagged, normTag, applyHandled, urgentCounts, announced, freshUrgent, shownEntries } from "../src/urgent.js";
import { buildThread } from "../../src/transcript.js";
import { parsePancakeTime } from "../../src/pancake.js";
import { formatReport, buildReport } from "../src/telegram.js";
import { createStore } from "../src/store.js";

const SSO = "khoa-sso-thu";
process.env.PORTAL_SSO_SECRET = SSO;
const { createApp } = await import("../src/server.js");

const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 6, 3, 0); // 10:00 giờ VN
const DAY0 = Date.UTC(2026, 10, 5, 17); // 00:00 VN cùng ngày

const page = (items, threads) => ({
  id: "P1",
  name: "Shop Một",
  stats: { conversations: threads.length },
  threads,
  unanswered: [],
  ai: { can_xu_ly_gap: items },
});
const thread = (ref, conv, lastCustomerAt) => ({ ref, conversationId: conv, customer: ref, lastCustomerAt });
const item = (ref) => ({ ref, khach: `Khách ${ref}`, van_de: `Vấn đề ${ref}`, ly_do: "" });

test("gắn mã hội thoại + giờ tin cuối, đánh dấu khách đã báo trong kỳ mà chưa nhắn thêm", () => {
  const p = page([item("H1"), item("H2"), item("H3"), item("H4"), item("H9")], [
    thread("H1", "P1_a", T0 - 130 * MIN), // đã báo lúc 08:00 (tin cuối 07:50), chưa nhắn thêm → đã báo
    thread("H2", "P1_b", T0 - 10 * MIN), // đã báo lúc 08:00 (tin cuối 07:50), nhắn thêm 09:50 → mới
    thread("H3", "P1_c", T0 - 60 * MIN), // báo từ hôm qua (trước kỳ) → mới
    thread("H4", "P1_d", null), // báo cáo cũ không có giờ tin cuối, đã báo trong kỳ → coi như chưa nhắn thêm
  ]);
  const report = { id: "R2", createdAt: T0, sinceMs: DAY0, pages: [p] };
  const seen = {
    "P1|P1_a": { at: T0 - 120 * MIN, lastCustomerAt: T0 - 130 * MIN, reportId: "R1" },
    "P1|P1_b": { at: T0 - 120 * MIN, lastCustomerAt: T0 - 130 * MIN, reportId: "R1" },
    "P1|P1_c": { at: DAY0 - 60 * MIN, lastCustomerAt: DAY0 - 70 * MIN, reportId: "R0" },
    "P1|P1_d": { at: T0 - 120 * MIN, lastCustomerAt: null, reportId: "R1" },
  };
  linkUrgent(p);
  markRepeats(p, report, seen);
  const [a, b, c, d, lost] = p.ai.can_xu_ly_gap;
  assert.deepEqual([a.conversationId, a.lastCustomerAt], ["P1_a", T0 - 130 * MIN]);
  assert.deepEqual(a.reported, { at: T0 - 120 * MIN, reportId: "R1" });
  assert.equal(b.reported, undefined);
  assert.equal(c.reported, undefined);
  assert.deepEqual(d.reported, { at: T0 - 120 * MIN, reportId: "R1" });
  assert.equal(lost.conversationId, undefined, "mã H Claude viết sai: không gắn được, vẫn báo như khách mới");
  assert.deepEqual(urgentCounts([p]), { fresh: 3, reported: 2, handled: 0 });
  // Chỉ nhớ khách có tên trong tin Telegram + có mã hội thoại; mốc so sánh lượt sau là giờ tin cuối của khách lúc báo
  const { listed } = buildReport({ ...report, periodLabel: "Hôm nay" });
  assert.deepEqual(listed.map(({ u }) => u.ref), ["H2", "H3", "H9"]);
  assert.deepEqual(announced(report, listed), [
    { key: "P1|P1_b", at: T0, lastCustomerAt: T0 - 10 * MIN, lastStaffAt: null, reportId: "R2" },
    { key: "P1|P1_c", at: T0, lastCustomerAt: T0 - 60 * MIN, lastStaffAt: null, reportId: "R2" },
  ]);
});

// 30 page × 4 khách gấp, mô tả dài → 1 tin Telegram không chứa hết 120 khách
const manyPages = () =>
  Array.from({ length: 30 }, (_, i) => {
    const id = `P${i + 1}`;
    const refs = ["H1", "H2", "H3", "H4"];
    return {
      id, name: `Page ${i + 1}`, stats: { conversations: 4 }, unanswered: [],
      threads: refs.map((r) => ({ ref: r, conversationId: `${id}_${r}`, customer: r, lastCustomerAt: T0 - 5 * MIN })),
      ai: { can_xu_ly_gap: refs.map((r) => ({ ref: r, khach: `Khách ${id}${r}`, van_de: "Khách phàn nàn chưa được giải quyết ".repeat(4), ly_do: "" })) },
    };
  });
const cIdsIn = (text) => [...text.matchAll(/c_id=([^"]+)"/g)].map((m) => decodeURIComponent(m[1])).sort();

test("tin Telegram gọn: không liệt kê từng khách; gửi xong mọi khách mới được ghi là đã báo, lượt sau đếm vào \"đã báo trước\"", () => {
  const r1 = { id: "R1", createdAt: T0, sinceMs: DAY0, periodLabel: "Hôm nay", pages: manyPages() };
  for (const p of r1.pages) linkUrgent(p);
  const { messages, listed } = buildReport(r1);
  assert.equal(messages.length, 1);
  assert.equal(listed.length, 120, "mọi khách mới đều tính là đã báo (danh sách xem trong app)");
  assert.deepEqual(cIdsIn(messages[0]), [], "tin không có link từng khách");
  assert.match(messages[0], /Khách cần gọi ngay:<\/b> 120 khách/);
  const seen = Object.fromEntries(announced(r1, listed).map(({ key, ...e }) => [key, e]));
  const r2 = { ...structuredClone(r1), id: "R2", createdAt: T0 + 60 * MIN };
  for (const p of r2.pages) { linkUrgent(p); markRepeats(p, r2, seen); }
  assert.deepEqual(urgentCounts(r2.pages), { fresh: 0, reported: 120, handled: 0 });
  assert.match(buildReport(r2).messages[0], /\(\+120 đã báo trước\)/);
});

test("mã H Claude viết lệch (\"h1\", \"H2, H3\") vẫn gắn đúng hội thoại; 2 mục cùng khách chỉ đếm/báo 1 lần", () => {
  const p = page([{ ...item("x"), ref: "h1" }, { ...item("x"), ref: "H2, H3" }, { ...item("x"), ref: "H1" }], [thread("H1", "P1_a", T0), thread("H2", "P1_b", T0), thread("H3", "P1_c", T0)]);
  linkUrgent(p);
  assert.deepEqual(p.ai.can_xu_ly_gap.map((u) => u.conversationId), ["P1_a", "P1_b", "P1_a"]);
  assert.deepEqual(urgentCounts([p]), { fresh: 2, reported: 0, handled: 0 });
  assert.deepEqual(freshUrgent(p).map((u) => u.conversationId), ["P1_a", "P1_b"]);
  const text = formatReport({ id: "R", periodLabel: "x", pages: [p] })[0];
  assert.match(text, /🔴 2 cần gọi gấp · ⏳/);
  assert.match(text, /Khách cần gọi ngay:<\/b> 2 khách/);
});

test("Đã xử lý: mốc là tin cuối người bấm đã thấy — khách nhắn sau lúc báo cáo chạy nhưng trước lúc bấm vẫn được báo lại", () => {
  // Báo cáo 10:00 (tin cuối 09:50) → khách nhắn 10:20 → sale bấm 10:30 trên báo cáo 10:00 → lượt 12:00 thấy tin 10:20
  const at = (h, m) => DAY0 + (h * 60 + m) * MIN;
  const p12 = page([item("H1")], [thread("H1", "P1_a", at(10, 20))]);
  linkUrgent(p12);
  applyHandled(p12, { "P1|P1_a": { at: at(10, 30), by: "Lan", lastCustomerAt: at(9, 50) } });
  assert.equal(p12.ai.can_xu_ly_gap[0].handled, undefined, "tin 10:20 người bấm chưa thấy → không được giấu");
  // Đánh dấu cũ (chưa lưu mốc tin cuối) → dùng giờ bấm như trước
  applyHandled(p12, { "P1|P1_a": { at: at(10, 30), by: "Lan" } });
  assert.deepEqual(p12.ai.can_xu_ly_gap[0].handled, { at: at(10, 30), by: "Lan" });
});

// ---------- Tự xử lý: nhân viên nhắn lại sau lần báo ----------
const at = (h, m = 0) => DAY0 + (h * 60 + m) * MIN; // giờ VN trong ngày
const isoAt = (ms) => new Date(ms).toISOString().replace("Z", "");
const khach = (ms, text = "Sao chưa giao hàng?") => ({ from: { id: "u1", name: "Khách" }, original_message: text, inserted_at: isoAt(ms) });
const nhanVien = (ms, name = "Lan") => ({ from: { id: "P1", admin_id: "a1", admin_name: name }, original_message: "Dạ em gọi chị rồi ạ", inserted_at: isoAt(ms) });
const botAi = (ms) => ({ from: { id: "P1", ai_generated: true }, original_message: "Chào chị", inserted_at: isoAt(ms) });
const botTen = (ms) => ({ from: { id: "P1", admin_id: "b1", admin_name: "BotcakeAI" }, original_message: "Để lại số nhé", inserted_at: isoAt(ms) });
const pageTuGui = (ms) => ({ from: { id: "P1", name: "Shop" }, original_message: "Cảm ơn chị đã nhắn tin", inserted_at: isoAt(ms) });
// Lượt báo cáo lúc `runAt` từ các tin (cũ → mới), qua đúng buildThread như khi đọc Pancake
function lượt(runAt, messages, id = String(runAt)) {
  const t = buildThread({ ref: "H1", page: { id: "P1", name: "Shop Một" }, conv: { id: "P1_a", from: { name: "Khách" } }, messages: [...messages].reverse(), sinceMs: DAY0, untilMs: runAt, nowMs: runAt });
  const { ref, conversationId, customer, lastCustomerAt, lastStaffAt, lastStaffName } = t;
  const p = page([item("H1")], [{ ref, conversationId, customer, lastCustomerAt, lastStaffAt, lastStaffName }]);
  linkUrgent(p);
  return { id, createdAt: runAt, sinceMs: DAY0, periodLabel: "Hôm nay", pages: [p] };
}
// Lượt 10:00 báo khách (lên tin Telegram + nằm trong danh sách gọi), rồi xét lượt 12:00
function sau10gio(msgs10, msgs12) {
  const r10 = lượt(at(10), msgs10);
  markRepeats(r10.pages[0], r10, {}, {});
  applyHandled(r10.pages[0], {});
  const toMap = (entries) => Object.fromEntries(entries.map(({ key, ...e }) => [key, e]));
  const seen = toMap(announced(r10, [{ p: r10.pages[0], u: r10.pages[0].ai.can_xu_ly_gap[0] }]));
  const shown = toMap(shownEntries(r10));
  const r12 = lượt(at(12), msgs12);
  markRepeats(r12.pages[0], r12, seen, shown);
  applyHandled(r12.pages[0], {});
  return { r10, r12, u: r12.pages[0].ai.can_xu_ly_gap[0] };
}

test("nhận biết nhân viên người thật (không tính bot AI, bot tên Bot…, tin page tự gửi) như thống kê ai lấy được số", () => {
  const t = buildThread({
    ref: "H1", page: { id: "P1", name: "P" }, conv: { id: "P1_a", from: { name: "Khách" } }, sinceMs: DAY0, untilMs: at(12), nowMs: at(12),
    messages: [khach(at(9)), nhanVien(at(9, 10), "Thu Hà".normalize("NFD")), botAi(at(9, 20)), botTen(at(9, 30)), pageTuGui(at(9, 40))].reverse(),
  });
  assert.equal(t.lastStaffAt, at(9, 10));
  assert.equal(t.lastStaffName, "Thu Hà");
  const none = buildThread({ ref: "H1", page: { id: "P1", name: "P" }, conv: { id: "P1_a" }, sinceMs: DAY0, untilMs: at(12), nowMs: at(12), messages: [botAi(at(9, 5)), khach(at(9))] });
  assert.deepEqual([none.lastStaffAt, none.lastStaffName], [null, ""]);
});

test("tự xử lý: nhân viên nhắn SAU lúc báo, khách chưa nhắn tiếp → đã xử lý, không lên lại tin Telegram", () => {
  const base = [khach(at(9, 50))];
  const { u, r12 } = sau10gio(base, [...base, nhanVien(at(10, 30))]);
  assert.deepEqual(u.handled, { at: at(10, 30), by: "Lan", auto: "staff" });
  assert.deepEqual(urgentCounts(r12.pages), { fresh: 0, reported: 0, handled: 1 });
  const text = formatReport(r12)[0];
  assert.match(text, /🔴 0 cần gọi gấp \(1 đã xử lý\) · ⏳/);
  assert.doesNotMatch(text, /Khách cần gọi ngay/);
  // Đã tự xử lý thì không ghi mốc "đã báo" mới (lời báo 10:00 vẫn là mốc)
  assert.deepEqual(shownEntries(r12), []);
});

test("tự xử lý: chỉ bot / tin tự động nhắn sau lúc báo → không tính", () => {
  const base = [khach(at(9, 50))];
  const { u } = sau10gio(base, [...base, botAi(at(10, 30)), botTen(at(10, 40)), pageTuGui(at(10, 50))]);
  assert.equal(u.handled, undefined);
  assert.ok(u.reported, "vẫn là khách đã báo, chưa xử lý");
});

test("tự xử lý: khách nhắn tiếp SAU tin nhân viên → không coi là xong, Claude xét lại như khách có tin mới", () => {
  const base = [khach(at(9, 50))];
  const { u, r12 } = sau10gio(base, [...base, nhanVien(at(10, 30)), khach(at(11), "Vẫn chưa thấy hàng")]);
  assert.equal(u.handled, undefined);
  assert.equal(u.reported, undefined, "khách có tin mới → báo lại như khách mới");
  assert.deepEqual(urgentCounts(r12.pages), { fresh: 1, reported: 0, handled: 0 });
});

test("tự xử lý: nhân viên nhắn TRƯỚC lúc báo → không tính (cả mốc cũ chưa ghi giờ tin nhân viên)", () => {
  const base = [khach(at(9, 30)), nhanVien(at(9, 40)), khach(at(9, 50))];
  // nhân viên nhắn 09:40, khách nhắn lại 09:50, báo 10:00; 12:00 chưa có tin mới
  const { u } = sau10gio(base, base);
  assert.equal(u.handled, undefined);
  // tin nhân viên 09:55 sau tin khách nhưng TRƯỚC lúc báo 10:00 → Claude lúc 10:00 đã thấy → không tính
  const base2 = [khach(at(9, 50)), nhanVien(at(9, 55))];
  assert.equal(sau10gio(base2, base2).u.handled, undefined);
  // mốc ghi từ bản trước (chưa có lastStaffAt) → so với giờ báo
  const r12 = lượt(at(12), base2);
  markRepeats(r12.pages[0], r12, { "P1|P1_a": { at: at(10), lastCustomerAt: at(9, 50), reportId: "R10" } }, {});
  applyHandled(r12.pages[0], {});
  assert.equal(r12.pages[0].ai.can_xu_ly_gap[0].handled, undefined);
});

test("tự xử lý: mốc là lần nằm trong danh sách gọi của báo cáo (chưa lên Telegram); bấm tay vẫn dùng được cùng lúc", () => {
  const base = [khach(at(9, 50))];
  const r10 = lượt(at(10), base);
  markRepeats(r10.pages[0], r10, {}, {});
  const shown = Object.fromEntries(shownEntries(r10).map(({ key, ...e }) => [key, e]));
  const r12 = lượt(at(12), [...base, nhanVien(at(10, 30))]);
  markRepeats(r12.pages[0], r12, {}, shown);
  const u = r12.pages[0].ai.can_xu_ly_gap[0];
  // Có bấm tay còn hiệu lực → hiện bấm tay; bỏ bấm tay → vẫn là tự xử lý
  applyHandled(r12.pages[0], { "P1|P1_a": { at: at(11), by: "Ánh", lastCustomerAt: at(9, 50) } });
  assert.deepEqual(u.handled, { at: at(11), by: "Ánh" });
  applyHandled(r12.pages[0], {});
  assert.deepEqual(u.handled, { at: at(10, 30), by: "Lan", auto: "staff" });
  // Báo cáo cũ chưa có giờ tin nhân viên: không lỗi, không tự đánh dấu
  const old = page([item("H1")], [thread("H1", "P1_a", at(9, 50))]);
  linkUrgent(old);
  markRepeats(old, { id: "R", createdAt: at(12), sinceMs: DAY0 }, {}, shown);
  applyHandled(old, {});
  assert.equal(old.ai.can_xu_ly_gap[0].handled, undefined);
});

// ---------- Tự xử lý: gắn thẻ "ĐÃ XỬ LÝ TELE" trên Pancake ----------
const theXuLy = { color: "#0e2f44", id: 9, text: "ĐÃ XỬ LÝ - TELE" }; // tên thật đang dùng trên Pancake (có gạch ngang)
const ganThe = (ms, tag = theXuLy, action = "add") => ({ inserted_at: isoAt(ms), payload: { action, editor_name: "Thu Hà", tag } });
// Lượt báo cáo lúc runAt: hội thoại có tin (cũ → mới) + thẻ / lịch sử thẻ như Pancake trả về
function lượtThẻ(runAt, messages, { tags, tag_histories } = {}) {
  const t = buildThread({ ref: "H1", page: { id: "P1", name: "Shop" }, conv: { id: "P1_a", from: { name: "Khách" }, tags, tag_histories }, messages: [...messages].reverse(), sinceMs: DAY0, untilMs: runAt, nowMs: runAt });
  const p = page([item("H1")], [{ ref: t.ref, conversationId: t.conversationId, tags: t.tags, tagAt: t.tagAt, lastCustomerAt: t.lastCustomerAt, lastStaffAt: t.lastStaffAt }]);
  linkUrgent(p);
  return { id: String(runAt), createdAt: runAt, sinceMs: DAY0, periodLabel: "Hôm nay", pages: [p] };
}
const xét = (r, tagName = "ĐÃ XỬ LÝ TELE") => {
  markTagged(r.pages[0], tagName);
  applyHandled(r.pages[0], {});
  return { u: r.pages[0].ai.can_xu_ly_gap[0] };
};

test("thẻ Pancake: đọc thẻ + giờ gắn thẻ từ lịch sử thẻ; thẻ rỗng / dữ liệu cũ không có thẻ không lỗi", () => {
  const t = buildThread({
    ref: "H1", page: { id: "P1", name: "P" }, sinceMs: DAY0, untilMs: at(12), nowMs: at(12), messages: [khach(at(9))],
    conv: { id: "P1_a", tags: [null, 7, theXuLy, { id: 3, text: "Linh " }], tag_histories: [ganThe(at(9, 30)), ganThe(at(8), { id: 3, text: "Linh " }), ganThe(at(9, 40), theXuLy, "remove"), null] },
  });
  assert.deepEqual(t.tags, ["ĐÃ XỬ LÝ - TELE", "Linh "]);
  assert.deepEqual(t.tagAt, { "ĐÃ XỬ LÝ - TELE": { at: at(9, 30), by: "Thu Hà" }, "Linh ": { at: at(8), by: "Thu Hà" } });
  const old = buildThread({ ref: "H1", page: { id: "P1", name: "P" }, conv: { id: "P1_a" }, sinceMs: DAY0, untilMs: at(12), nowMs: at(12), messages: [khach(at(9))] });
  assert.deepEqual([old.tags, old.tagAt], [[], {}]);
  assert.equal(normTag("  Đã xử lý  -  tele "), normTag("ĐÃ XỬ LÝ TELE"));
});

test("thẻ Pancake: gắn thẻ sau tin cuối của khách → đã xử lý; tên khác hoa thường / dấu / gạch vẫn nhận; Telegram không liệt kê", () => {
  const r = lượtThẻ(at(12), [khach(at(9, 50))], { tags: [theXuLy], tag_histories: [ganThe(at(10, 15))] });
  const { u } = xét(r);
  assert.deepEqual(u.handled, { at: at(10, 15), by: "Thu Hà", tag: "ĐÃ XỬ LÝ - TELE", auto: "tag" });
  for (const name of ["đã xử lý tele", "Da Xu Ly Tele", "  ĐÃ   XỬ LÝ-TELE "]) assert.equal(xét(lượtThẻ(at(12), [khach(at(9, 50))], { tags: [theXuLy], tag_histories: [ganThe(at(10, 15))] }), name).u.handled?.auto, "tag", name);
  const text = formatReport(r)[0];
  assert.match(text, /🔴 0 cần gọi gấp \(1 đã xử lý\) · ⏳/);
  assert.doesNotMatch(text, /Khách cần gọi ngay/);
  // Ô tên thẻ để trống → tắt cách này
  assert.equal(xét(lượtThẻ(at(12), [khach(at(9, 50))], { tags: [theXuLy], tag_histories: [ganThe(at(10, 15))] }), "").u.handled, undefined);
});

test("thẻ Pancake: khách nhắn sau lúc gắn thẻ → không còn là xong dù thẻ vẫn còn", () => {
  const r = lượtThẻ(at(12), [khach(at(9, 50)), khach(at(11), "Vẫn chưa nhận được hàng")], { tags: [theXuLy], tag_histories: [ganThe(at(10, 15))] });
  assert.equal(xét(r).u.handled, undefined);
  assert.deepEqual(urgentCounts(r.pages), { fresh: 1, reported: 0, handled: 0 });
});

test("thẻ Pancake không có giờ gắn đáng tin (lịch sử thiếu / giờ hỏng) → KHÔNG tính; thẻ gắn trước tin khách (sót từ việc cũ) → không tính", () => {
  // Thẻ còn sót, Pancake không trả lịch sử: không được lấy "lúc app thấy thẻ" làm mốc mà giấu việc mới
  assert.equal(xét(lượtThẻ(at(12), [khach(at(9, 50))], { tags: [theXuLy] })).u.handled, undefined);
  assert.equal(xét(lượtThẻ(at(12), [khach(at(9, 50))], { tags: [theXuLy], tag_histories: [{ inserted_at: "hỏng", payload: { action: "add", tag: theXuLy } }] })).u.handled, undefined);
  // Thẻ gắn tuần trước (việc cũ), hôm nay khách báo việc mới → vẫn phải gọi
  assert.equal(xét(lượtThẻ(at(12), [khach(at(9, 50))], { tags: [theXuLy], tag_histories: [ganThe(DAY0 - 6 * 24 * 60 * MIN)] })).u.handled, undefined);
});

test("thẻ Pancake: lịch sử thẻ ghi giờ dạng số (giây / mili giây) vẫn đọc được; thẻ thiếu mã không khớp nhầm lịch sử thẻ khác thiếu mã", () => {
  assert.equal(parsePancakeTime(1793957050), 1793957050000);
  assert.equal(parsePancakeTime("1793957050446"), 1793957050446);
  assert.equal(parsePancakeTime("2026-11-06T09:24:10.446328"), Date.UTC(2026, 10, 6, 9, 24, 10, 446)); // dạng thật: UTC, không ghi múi giờ
  const secs = Math.floor(at(10, 15) / 1000);
  assert.equal(xét(lượtThẻ(at(12), [khach(at(9, 50))], { tags: [theXuLy], tag_histories: [{ inserted_at: secs, payload: { action: "add", editor_name: "Lan", tag: theXuLy } }] })).u.handled?.at, secs * 1000);
  // 2 thẻ cùng thiếu mã: lịch sử của thẻ "Khác" không được tính là giờ gắn thẻ "ĐÃ XỬ LÝ - TELE"
  const t = buildThread({
    ref: "H1", page: { id: "P1", name: "P" }, sinceMs: DAY0, untilMs: at(12), nowMs: at(12), messages: [khach(at(9))],
    conv: { id: "P1_a", tags: [{ text: "ĐÃ XỬ LÝ - TELE" }], tag_histories: [{ inserted_at: isoAt(at(10)), payload: { action: "add", tag: { text: "Khác" } } }, { inserted_at: isoAt(at(9, 30)), payload: { action: "add", tag: { text: "đã xử lý tele" } } }] },
  });
  assert.deepEqual(t.tagAt, { "ĐÃ XỬ LÝ - TELE": { at: at(9, 30), by: "" } });
});

test("thẻ Pancake: page không có thẻ đó, hội thoại có thẻ khác, báo cáo cũ không có thẻ → không lỗi, không tự xử lý", () => {
  assert.equal(xét(lượtThẻ(at(12), [khach(at(9, 50))], { tags: [{ id: 3, text: "Linh " }], tag_histories: [ganThe(at(10), { id: 3, text: "Linh " })] })).u.handled, undefined);
  assert.equal(xét(lượtThẻ(at(12), [khach(at(9, 50))])).u.handled, undefined);
  const old = page([item("H1")], [thread("H1", "P1_a", at(9, 50))]); // threads cũ: không có tags / tagAt
  linkUrgent(old);
  markTagged(old, "ĐÃ XỬ LÝ TELE");
  applyHandled(old, {});
  assert.equal(old.ai.can_xu_ly_gap[0].handled, undefined);
});

test("tự xử lý: mốc từ báo cáo \"Hôm qua (chốt)\" chạy 08:00 (không thấy tin hôm nay) — nhân viên nhắn 07:30 hôm nay là TRƯỚC lúc báo, không tính", () => {
  // Báo cáo chốt hôm qua chạy 08:00 hôm nay: kỳ là cả ngày hôm qua → không thấy tin nhân viên 07:30 hôm nay (mốc lastStaffAt = null)
  const shown = { "P1|P1_a": { at: at(8), lastCustomerAt: DAY0 - 60 * MIN, lastStaffAt: null, reportId: "R-chot" } };
  const r14 = lượt(at(14), [khach(at(7)), nhanVien(at(7, 30))]);
  markRepeats(r14.pages[0], r14, {}, shown);
  applyHandled(r14.pages[0], {});
  assert.equal(r14.pages[0].ai.can_xu_ly_gap[0].handled, undefined, "07:30 < 08:00 giờ báo");
  // Nhân viên nhắn 09:00 (sau lúc báo 08:00) → có tính
  const r14b = lượt(at(14), [khach(at(7)), nhanVien(at(9))]);
  markRepeats(r14b.pages[0], r14b, {}, shown);
  applyHandled(r14b.pages[0], {});
  assert.equal(r14b.pages[0].ai.can_xu_ly_gap[0].handled?.auto, "staff");
});

test("\"Vẫn cần gọi\" ở mục tự xử lý: khách về danh sách gọi tới khi có diễn biến mới sau lúc bấm (nhân viên nhắn mới / gắn thẻ mới / khách nhắn mới)", () => {
  const shown = { "P1|P1_a": { at: at(10), lastCustomerAt: at(9, 50), lastStaffAt: null, reportId: "R10" } };
  // 12:00: nhân viên Lan nhắn 10:30 → tự xử lý; sale bấm "Vẫn cần gọi" lúc 12:10
  const reopen = { "P1|P1_a": { reopen: true, at: at(12, 10), by: "Ánh", lastCustomerAt: at(9, 50), lastStaffAt: at(10, 30) } };
  const run = (runAt, msgs, conv = {}) => {
    const r = lượtThẻ(runAt, msgs, conv);
    markRepeats(r.pages[0], r, {}, shown);
    markTagged(r.pages[0], "ĐÃ XỬ LÝ TELE");
    applyHandled(r.pages[0], reopen);
    return r.pages[0].ai.can_xu_ly_gap[0];
  };
  const base = [khach(at(9, 50)), nhanVien(at(10, 30))];
  const u = run(at(14), base);
  assert.equal(u.handled, undefined, "không tự đánh dấu nữa");
  assert.deepEqual(u.reopened, { at: at(12, 10), by: "Ánh" });
  // nhân viên nhắn mới sau lúc bấm → tự xử lý lại
  assert.equal(run(at(14), [...base, nhanVien(at(13))]).handled?.auto, "staff");
  // gắn thẻ sau lúc bấm → tự xử lý lại (bằng thẻ)
  assert.equal(run(at(14), base, { tags: [theXuLy], tag_histories: [ganThe(at(13))] }).handled?.auto, "tag");
  // thẻ gắn TRƯỚC lúc bấm (người bấm đã thấy) → vẫn cần gọi
  assert.equal(run(at(14), base, { tags: [theXuLy], tag_histories: [ganThe(at(11))] }).handled, undefined);
  // khách nhắn mới → hết "vẫn cần gọi", khách có tin mới (không tự xử lý vì khách nhắn sau nhân viên)
  const after = run(at(14), [...base, khach(at(13))]);
  assert.equal(after.reopened, undefined);
  assert.equal(after.handled, undefined);
});

test("Đã xử lý: bỏ khách khỏi danh sách gọi, trừ khi khách nhắn sau lúc bấm", () => {
  const p = page([item("H1"), item("H2")], [thread("H1", "P1_a", T0 - 30 * MIN), thread("H2", "P1_b", T0 - 5 * MIN)]);
  linkUrgent(p);
  const handled = {
    "P1|P1_a": { at: T0 - 20 * MIN, by: "Lan" },
    "P1|P1_b": { at: T0 - 20 * MIN, by: "Lan" }, // khách nhắn 09:55, sau lúc bấm 09:40
  };
  applyHandled(p, handled);
  assert.deepEqual(p.ai.can_xu_ly_gap[0].handled, { at: T0 - 20 * MIN, by: "Lan" });
  assert.equal(p.ai.can_xu_ly_gap[1].handled, undefined);
  assert.deepEqual(freshUrgent(p).map((u) => u.ref), ["H2"]);
  // Bỏ đánh dấu → hết
  applyHandled(p, {});
  assert.equal(p.ai.can_xu_ly_gap[0].handled, undefined);
});

test("tin Telegram: chỉ liệt kê khách mới, dòng đầu ghi đúng số mới (+ đã báo trước, đã xử lý)", () => {
  const items = ["H1", "H2", "H3", "H4"].map(item);
  items[1].reported = { at: T0 - 60 * MIN, reportId: "R1" };
  items[2].reported = { at: T0 - 60 * MIN, reportId: "R1" };
  items[3].handled = { at: T0 - 5 * MIN, by: "Lan" };
  items[3].reported = { at: T0 - 60 * MIN, reportId: "R1" }; // vừa đã báo vừa đã xử lý → tính là đã xử lý
  const p = page(items, ["H1", "H2", "H3", "H4"].map((r, i) => thread(r, `P1_${i}`, T0)));
  const text = formatReport({ id: "R2", periodLabel: "Hôm nay", pages: [p] })[0];
  assert.match(text, /🔴 1 cần gọi gấp \(\+2 đã báo trước, 1 đã xử lý\) · ⏳/);
  assert.match(text, /🔴 <b>Khách cần gọi ngay:<\/b> 1 khách — danh sách trong app/);
  assert.doesNotMatch(text, /Khách H2|Khách H3|Khách H4/);
});

test("trí nhớ khách đã báo: lần báo cũ không đè lần mới, xoá mục quá cũ; dữ liệu cũ chưa có file vẫn chạy", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "sale-urgent-"));
  try {
    const store = await createStore(dir);
    assert.deepEqual(await store.getUrgentMemory(), { seen: {}, shown: {}, handled: {} });
    await store.rememberUrgent([{ key: "P|a", at: T0, lastCustomerAt: T0 - MIN, reportId: "2" }, { key: "P|old", at: T0 - 9 * 24 * 60 * MIN, lastCustomerAt: null, reportId: "0" }], T0);
    await store.rememberUrgent([{ key: "P|a", at: T0 - 60 * MIN, lastCustomerAt: T0 - 90 * MIN, reportId: "1" }], T0);
    const { seen } = await store.getUrgentMemory();
    assert.deepEqual(seen, { "P|a": { at: T0, lastCustomerAt: T0 - MIN, reportId: "2" } });
    // handled ghi cạnh seen, không làm mất seen
    await store.setUrgentHandled({ pageId: "P", conversationId: "a", done: true, by: "Lan", at: T0 });
    const m = JSON.parse(await readFile(path.join(dir, "urgent.json"), "utf8"));
    assert.deepEqual(Object.keys(m.seen), ["P|a"]);
    assert.deepEqual(m.handled["P|a"], { at: T0, by: "Lan", lastCustomerAt: null, pageId: "P", conversationId: "a" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------- Máy chủ chạy chế độ APP TỔNG (vé SSO) ----------
// Telegram giả: nhóm "-5" nhận tin, nhóm khác báo lỗi.
const sentTexts = [];
async function fakeTelegram(input, init = {}) {
  const url = new URL(String(input));
  const body = JSON.parse(init.body || "{}");
  const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
  if (url.hostname !== "api.telegram.org") return reply({}, 404);
  if (String(body.chat_id) !== "-5") return reply({ ok: false, error_code: 400, description: "Bad Request: chat not found" }, 400);
  sentTexts.push(body.text);
  return reply({ ok: true, result: { message_id: sentTexts.length } });
}
let dir;
let app;
let base;
const ticket = (r, n) => {
  const body = Buffer.from(JSON.stringify({ e: "lan@vd.vn", n, r, m: "mod_sale", exp: Math.floor(Date.now() / 1000) + 60, j: randomBytes(6).toString("hex") })).toString("base64url");
  return `${body}.${createHmac("sha256", SSO).update(body).digest("hex")}`;
};
async function login(r, n) {
  const res = await fetch(`${base}/sso?t=${ticket(r, n)}`, { redirect: "manual" });
  assert.equal(res.status, 302);
  return res.headers.get("set-cookie").split(";")[0];
}
const post = (cookie, pathname, body) => fetch(base + pathname, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "sale-urgent-app-"));
  // Báo cáo cũ (trước bản này): hội thoại chưa có giờ tin cuối, mục khách gấp chưa có mã hội thoại, mục lục chưa có số đã báo
  const old = {
    id: "1793430041599", createdAt: 1793430041599, sinceMs: 1793379600000, untilMs: 1793430041596, periodLabel: "Hôm nay 31/10", trigger: "schedule", status: "done",
    pages: [{ id: "P1", name: "Shop Một", stats: { conversations: 2 }, threads: [{ ref: "H1", conversationId: "P1_a", customer: "A" }, { ref: "H2", conversationId: "P1_b", customer: "B" }], unanswered: [],
      ai: { can_xu_ly_gap: [item("H1"), item("H2")] } }],
    totals: { urgent: 2 },
  };
  await writeFile(path.join(dir, "settings.json"), JSON.stringify({ telegramToken: "123:good", telegramChatId: "-5" }));
  const store = await createStore(dir);
  await store.saveReport(old);
  await store.saveReport({ id: "1793430041600", createdAt: T0, sinceMs: DAY0, untilMs: T0, periodLabel: "Hôm nay", trigger: "schedule", status: "done", pages: manyPages(), totals: {} });
  // Đồng hồ của app = ngay sau T0 (trí nhớ "đã báo" chỉ giữ 8 ngày: theo giờ thật thì từ 14/11 mốc T0 bị dọn mất)
  app = await createApp({ dataDir: dir, password: "x", fetchImpl: fakeTelegram, tickMs: 3600_000, now: () => T0 + 60_000 });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => {
  await new Promise((r) => app.server.close(r));
  await rm(dir, { recursive: true, force: true });
});

test("vào qua APP TỔNG: lưu tên người bấm Đã xử lý; quyền xem không bấm được; báo cáo cũ vẫn đọc và đánh dấu được", async () => {
  const editor = await login("edit", "Nguyễn Thị Lan");
  const res = await post(editor, "/api/urgent/handled", { pageId: "P1", conversationId: "P1_a", done: true, lastCustomerAt: Date.now() + 3600_000 });
  assert.equal(res.status, 200);
  const { handled } = await res.json();
  assert.equal(handled.by, "Nguyễn Thị Lan");
  // Giờ tin cuối ở tương lai không được tin (không giấu được tin khách nhắn sau này)
  assert.ok((await app.store.getUrgentMemory()).handled["P1|P1_a"].lastCustomerAt <= Date.now());

  const viewer = await login("view", "Người xem");
  assert.equal((await post(viewer, "/api/urgent/handled", { pageId: "P1", conversationId: "P1_b", done: true })).status, 403);

  const report = await (await fetch(`${base}/api/reports/1793430041599`, { headers: { cookie: viewer } })).json();
  const [a, b] = report.pages[0].ai.can_xu_ly_gap;
  assert.equal(a.conversationId, "P1_a");
  assert.equal(a.lastCustomerAt, null);
  assert.deepEqual(a.handled, handled);
  assert.equal(b.handled, undefined);
  assert.equal(b.reported, undefined);

  // Cookie bị sửa tên người bấm → chữ ký sai → không còn đăng nhập
  const [exp, role, , sig] = editor.slice(4).split(".");
  const forged = `sid=${exp}.${role}.${Buffer.from("Kẻ giả").toString("base64url")}.${sig}`;
  assert.equal((await post(forged, "/api/urgent/handled", { pageId: "P1", conversationId: "P1_b", done: true })).status, 401);
});

test("gửi Telegram: gửi được thì mọi khách mới của lượt được ghi \"đã báo\"; gửi lỗi thì không ghi gì", async () => {
  const editor = await login("edit", "Nguyễn Thị Lan");
  const send = () => post(editor, "/api/telegram/send", { reportId: "1793430041600" }).then((r) => r.json());

  // Gửi lỗi (sai nơi nhận) → không ghi khách nào
  await app.store.saveSettings({ telegramChatId: "-999" });
  assert.equal((await send()).ok, false);
  assert.deepEqual((await app.store.getUrgentMemory()).seen, {});

  // Gửi được → tin chỉ có số khách; mọi khách mới được ghi đã báo
  await app.store.saveSettings({ telegramChatId: "-5" });
  const res = await send();
  assert.equal(res.ok, true);
  assert.deepEqual(cIdsIn(sentTexts.at(-1)), []);
  const seen = (await app.store.getUrgentMemory()).seen;
  assert.equal(Object.keys(seen).length, 120);
  assert.equal(Object.values(seen)[0].at, T0);
});
