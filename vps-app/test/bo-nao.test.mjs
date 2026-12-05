// APP TỔNG — Bộ não: GET /api/internal/bo-nao (docs/BO-NAO-THIET-KE.md mục 2). Khung ký bằng khoá riêng của SALE,
// không cần đăng nhập; mỗi ngày lấy số từ báo cáo đã lưu phủ ngày đó. Không gọi mạng / Claude thật.
// Chạy riêng 1 tiến trình (node --test) nên đặt được khoá SSO trước khi nạp máy chủ.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHmac } from "node:crypto";
import { createStore } from "../src/store.js";

const SSO = "khoa-rieng-sale-bo-nao";
process.env.PORTAL_SSO_SECRET = SSO;
const { createApp } = await import("../src/server.js");

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
// 0h giờ Việt Nam của 1 ngày
const vnMid = (d) => Date.parse(`${d}T00:00:00Z`) - 7 * HOUR;
const noNetwork = async () => new Response(JSON.stringify({ ok: false }), { status: 404 });

const page = (id, name, conv, extra = {}) => ({
  id, name, status: "done", stats: { conversations: conv, analyzed: conv, skipped: 0, customerMessages: conv },
  threads: [], unanswered: [], replies: {}, leads: null, sales: [], ai: null, error: null, ...extra,
});
const report = (sinceMs, untilMs, pages, extra = {}) => {
  const createdAt = extra.createdAt ?? untilMs;
  return { id: String(createdAt), createdAt, sinceMs, untilMs, periodLabel: extra.periodLabel || "kỳ thử", trigger: "schedule", status: "done", pages, totals: {}, ...extra };
};

// Giờ tin cuối của khách trong các hội thoại cần gọi gấp
const T = vnMid("2026-11-05") + 15 * HOUR;
// Ngày 05/11: bản "hôm nay" 17:00 (không dùng) + bản "chốt cả ngày" chạy 08:00 hôm sau (dùng)
const R_0511_TODAY = report(vnMid("2026-11-05"), vnMid("2026-11-05") + 17 * HOUR, [page("P1", "Shop Một", 99)]);
const R_0511_CHOT = report(vnMid("2026-11-05"), vnMid("2026-11-06"), [
  page("P1", "Shop Một", 10, {
    leads: { newInbox: 20, uniquePhones: 8 },
    sales: [{ name: "Lan", phones: 3, uniqueInbox: 12 }, { name: "Hùng", phones: 1, uniqueInbox: 5 }],
    unanswered: [{ ref: "H5" }, { ref: "H6" }],
    threads: ["a", "b", "c", "d"].map((x, i) => ({ ref: `H${i + 1}`, conversationId: `P1_${x}`, customer: x, lastCustomerAt: T, lastStaffAt: null })),
    ai: {
      can_xu_ly_gap: [
        { ref: "H1", khach: "A", van_de: "gấp" }, // khách mới
        { ref: "H1", khach: "A", van_de: "ghi trùng" }, // Claude ghi 2 mục cùng khách → đếm 1
        { ref: "H2", khach: "B", van_de: "gấp" }, // bấm "Đã xử lý" sau khi báo cáo chạy (urgent.json)
        { ref: "H3", khach: "C", van_de: "gấp", reported: { at: T, reportId: "1" } }, // đã báo nhóm, chưa xử lý
        { ref: "H4", khach: "D", van_de: "gấp", tagged: { at: T + HOUR, by: "Pancake", tag: "ĐÃ XỬ LÝ TELE" } }, // thẻ Pancake
      ],
    },
  }),
  page("P2", "Shop Hai", 4, {
    leads: { newInbox: 10, uniquePhones: 6 },
    sales: [{ name: "Hùng".normalize("NFD"), phones: 2, uniqueInbox: 6 }],
    unanswered: [{ ref: "H9" }],
    threads: [{ ref: "H1", conversationId: "P2_a", customer: "E", lastCustomerAt: T, lastStaffAt: T + HOUR }],
    ai: { can_xu_ly_gap: [{ ref: "H1", khach: "E", van_de: "gấp", staffReplied: { at: T + HOUR, by: "Lan" } }] }, // nhân viên nhắn lại
  }),
  page("P3", "Shop Ba (không có tin)", 0),
  page("P4", "Shop Lỗi", 0, { error: "Không đọc được tin nhắn trên Pancake: hết hạn token" }),
], { createdAt: vnMid("2026-11-06") + 8 * HOUR, periodLabel: "Hôm qua 05/11 (chốt cả ngày)" });
// Ngày 06/11: chỉ có bản "hôm nay" 10:00 và 14:00 (dùng 14:00); bản 16:00 đang chạy → bỏ qua
const R_0611_10 = report(vnMid("2026-11-06"), vnMid("2026-11-06") + 10 * HOUR, [page("P1", "Shop Một", 5)]);
const R_0611_14 = report(vnMid("2026-11-06"), vnMid("2026-11-06") + 14 * HOUR, [page("P1", "Shop Một", 7)], { periodLabel: "Hôm nay 06/11, 00:00 → 14:00" });
const R_0611_RUNNING = report(vnMid("2026-11-06"), vnMid("2026-11-06") + 16 * HOUR, [page("P1", "Shop Một", 9)], { status: "running" });
// Ngày 04/11: chỉ có báo cáo "24 giờ qua" chạy tay (vắt qua 2 ngày) → không có số
const R_0411_24H = report(vnMid("2026-11-03") + 16 * HOUR, vnMid("2026-11-04") + 16 * HOUR, [page("P1", "Shop Một", 33)], { trigger: "manual" });
// Ngày 03/11: bản 18:00 bị ngắt giữa chừng → dùng bản 12:00 đầy đủ
const R_0311_12 = report(vnMid("2026-11-03"), vnMid("2026-11-03") + 12 * HOUR, [page("P1", "Shop Một", 12)]);
const R_0311_CUT = report(vnMid("2026-11-03"), vnMid("2026-11-03") + 18 * HOUR, [page("P1", "Shop Một", 50)], { interrupted: true });

let dir;
let app;
let base;

const nowS = () => Math.floor(Date.now() / 1000);
const sign = (mod, ts, key = SSO) => createHmac("sha256", key).update(`bonao|${mod}|${ts}`).digest("hex");
function boNao(qs, { mod = "mod_sale", ts = nowS(), key = SSO, sig, headers } = {}) {
  return fetch(`${base}/api/internal/bo-nao${qs}`, {
    headers: headers ?? { "x-portal-module": mod, "x-portal-ts": String(ts), "x-portal-sig": sig ?? sign(mod, ts, key) },
  });
}
// Ảnh chụp mọi file trong thư mục dữ liệu (kiểm endpoint không ghi gì)
async function snapshot() {
  const out = {};
  for (const f of await readdir(dir, { recursive: true })) {
    if (/^bot\.db/.test(f)) continue;   // kho riêng của bot chat (tự dọn theo nhịp hẹn giờ), không phải dữ liệu báo cáo
    try { out[f] = await readFile(path.join(dir, f), "utf8"); } catch { /* thư mục */ }
  }
  return out;
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "sale-bo-nao-"));
  await writeFile(path.join(dir, "settings.json"), JSON.stringify({ autoEnabled: false }));
  const store = await createStore(dir);
  for (const r of [R_0511_TODAY, R_0511_CHOT, R_0611_10, R_0611_14, R_0411_24H, R_0311_12, R_0311_CUT]) await store.saveReport(r);
  // Bấm "Đã xử lý" khách B sau khi báo cáo chạy xong (khách chưa nhắn thêm)
  await store.setUrgentHandled({ pageId: "P1", conversationId: "P1_b", done: true, by: "Mai", lastCustomerAt: T });
  app = await createApp({ dataDir: dir, password: "x", fetchImpl: noNetwork, tickMs: 3600_000 });
  // Lúc khởi động bộ hẹn giờ tự ghi state.json (chạy ngầm) → cho ghi xong trước khi chụp thư mục dữ liệu
  await app.scheduler.reschedule();
  // Báo cáo đang chạy thêm sau khi khởi động (lúc khởi động máy chủ chốt báo cáo dở thành "bị ngắt")
  await app.store.saveReport(R_0611_RUNNING);
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => {
  await new Promise((r) => app.server.close(r));
  await rm(dir, { recursive: true, force: true });
});

test("Bộ não: ký đúng → 200 + đúng dạng hợp đồng, không cần đăng nhập, không ghi gì", async () => {
  const before = await snapshot();
  const res = await boNao("?from=2026-11-03&to=2026-11-07");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /application\/json/);
  const body = await res.json();
  assert.equal(body.phan, "sale");
  assert.equal(body.phien_ban, 1);
  assert.match(body.tao_luc, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.ok(Math.abs(Date.parse(body.tao_luc) - Date.now()) < 60_000);
  assert.deepEqual(body.thang, {});
  // Đủ mọi ngày trong khoảng, theo thứ tự; ngày không có báo cáo phủ cả ngày → null
  assert.deepEqual(Object.keys(body.ngay), ["2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07"]);
  assert.equal(body.ngay["2026-11-04"], null); // chỉ có báo cáo "24 giờ qua"
  assert.equal(body.ngay["2026-11-07"], null); // chưa có báo cáo
  // Chỉ số tối thiểu đều có, mọi khoá trong tong đều có tên + đơn vị, toàn số hoặc null
  const MIN = ["hoi_thoai", "mess_moi", "so_xin_duoc", "ty_le_so_mess", "bot_xin_so", "can_goi_gap", "chua_tra_loi", "da_xu_ly"];
  for (const d of ["2026-11-03", "2026-11-05", "2026-11-06"]) {
    const day = body.ngay[d];
    for (const k of MIN) assert.ok(k in day.tong, `${d} thiếu ${k}`);
    for (const [k, v] of Object.entries(day.tong)) {
      assert.ok(body.nhan[k] && typeof body.nhan[k].ten === "string" && typeof body.nhan[k].don_vi === "string", `nhan thiếu ${k}`);
      assert.ok(v === null || Number.isFinite(v), `${d}.${k} không phải số`);
    }
    assert.match(day.chot_luc, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  }
  assert.equal(body.nhan.ty_le_so_mess.don_vi, "%");

  // 05/11: dùng bản "chốt cả ngày", không dùng bản 17:00
  const d5 = body.ngay["2026-11-05"];
  assert.equal(d5.chot_luc, "2026-11-05T17:00:00Z"); // 00:00 06/11 giờ VN
  assert.deepEqual(d5.tong, {
    hoi_thoai: 14,
    mess_moi: 30,
    so_xin_duoc: 14,
    ty_le_so_mess: 46.7,
    so_moi: 14,
    mess_cu: 0,
    ty_le_khach_moi: null,   // báo cáo cũ chưa đếm theo hội thoại → để trống (20/11)
    ty_le_moi_cu: null,
    hoi_thoai_khach: null,
    hoi_thoai_co_so: null,
    bot_xin_so: 8, // (8 − 3 − 1) + (6 − 2)
    can_goi_gap: 2, // A (mới, ghi trùng đếm 1) + C (đã báo nhóm)
    da_xu_ly: 3, // B bấm tay + D thẻ Pancake + E nhân viên nhắn lại
    chua_tra_loi: 3,
    page_loi: 1,
  });
  assert.equal(d5.chi_tiet.bao_cao_id, R_0511_CHOT.id);
  assert.equal(d5.chi_tiet.ky, "Hôm qua 05/11 (chốt cả ngày)");
  assert.equal(d5.chi_tiet.loai, "chot_ca_ngay");
  // Theo page: page có tin hoặc lỗi, nhiều mess trước; page không có tin bị bỏ
  assert.deepEqual(d5.chi_tiet.theo_page.map((p) => p.id), ["P1", "P2", "P4"]);
  assert.deepEqual(d5.chi_tiet.theo_page[0], { id: "P1", ten: "Shop Một", hoi_thoai: 10, mess: 20, so: 8, ty_le_so_mess: 40, ty_le_xin_so: null, ty_le_xin_so_moi: null, bot_xin_so: 4, can_goi_gap: 2, da_xu_ly: 2, chua_tra_loi: 2 });
  assert.equal(d5.chi_tiet.theo_page[1].da_xu_ly, 1);
  assert.equal(d5.chi_tiet.theo_page[2].mess, null);
  assert.match(d5.chi_tiet.theo_page[2].loi, /hết hạn token/);
  // Theo nhân viên: cộng dồn mọi page, tên chuẩn hoá dấu (NFC), nhiều mess trước
  assert.deepEqual(d5.chi_tiet.theo_nhan_vien, [
    { ten: "Lan", so: 3, mess: 12, ty_le_so_mess: 25 },
    { ten: "Hùng", so: 3, mess: 11, ty_le_so_mess: 27.3 },
  ]);

  // 06/11: bản "hôm nay" mới nhất đã chạy xong (14:00), bỏ bản đang chạy; không có thống kê số/mess → null, không ghi 0
  const d6 = body.ngay["2026-11-06"];
  assert.equal(d6.chi_tiet.bao_cao_id, R_0611_14.id);
  assert.equal(d6.chi_tiet.loai, "hom_nay");
  assert.equal(d6.chot_luc, "2026-11-06T07:00:00Z"); // 14:00 giờ VN
  assert.equal(d6.tong.hoi_thoai, 7);
  assert.equal(d6.tong.mess_moi, null);
  assert.equal(d6.tong.ty_le_so_mess, null);
  assert.equal(d6.tong.bot_xin_so, null);
  // 03/11: bản 18:00 bị ngắt giữa chừng → dùng bản 12:00
  assert.equal(body.ngay["2026-11-03"].chi_tiet.bao_cao_id, R_0311_12.id);
  assert.equal(body.ngay["2026-11-03"].tong.hoi_thoai, 12);

  // Chỉ đọc: không file nào trong thư mục dữ liệu đổi (mục lục, urgent.json, báo cáo…)
  assert.deepEqual(await snapshot(), before);
  // Đường này không mở cửa cho API khác: vẫn phải đăng nhập
  assert.equal((await fetch(`${base}/api/status`)).status, 401);
  assert.equal((await fetch(`${base}/api/reports`)).status, 401);
});

test("Bộ não: thiếu to = 1 ngày; 120 ngày được, 121 ngày → 400", async () => {
  const one = await (await boNao("?from=2026-11-05")).json();
  assert.deepEqual(Object.keys(one.ngay), ["2026-11-05"]);
  assert.equal(one.ngay["2026-11-05"].tong.hoi_thoai, 14);
  const r120 = await boNao("?from=2026-01-01&to=2026-05-01");
  assert.equal(r120.status, 200);
  assert.equal(Object.keys((await r120.json()).ngay).length, 121);
  assert.equal((await boNao("?from=2026-01-01&to=2026-05-02")).status, 400);
});

test("Bộ não: ký sai / lệch giờ / sai module / thiếu chữ ký → 403", async () => {
  const q = "?from=2026-11-05";
  assert.equal((await boNao(q, { key: "khoa-sai" })).status, 403);
  // khoá gốc của khung (không phải khoá riêng của SALE) cũng sai
  assert.equal((await boNao(q, { key: "goc-" + SSO })).status, 403);
  assert.equal((await boNao(q, { ts: nowS() - 301 })).status, 403);
  assert.equal((await boNao(q, { ts: nowS() + 301 })).status, 403);
  assert.equal((await boNao(q, { ts: nowS() - 290 })).status, 200); // trong 300 giây vẫn được
  // ký đúng khoá nhưng cho phần khác → SALE không nhận
  assert.equal((await boNao(q, { mod: "mod_van_don" })).status, 403);
  // ký chuỗi khác tiền tố (vd chuỗi "conn|" dùng lấy kết nối) không dùng lại được
  const ts = nowS();
  assert.equal((await boNao(q, { ts, sig: createHmac("sha256", SSO).update(`conn|mod_sale|${ts}`).digest("hex") })).status, 403);
  // chữ ký sai độ dài / có dấu / chữ hoa → 403, không làm sập máy chủ
  assert.equal((await boNao(q, { sig: sign("mod_sale", ts).slice(0, 63) })).status, 403);
  assert.equal((await boNao(q, { sig: "é".repeat(64) })).status, 403);
  assert.equal((await boNao(q, { ts, sig: sign("mod_sale", ts).toUpperCase() })).status, 403);
  assert.equal((await boNao(q, { ts: "12ab", sig: sign("mod_sale", "12ab") })).status, 403);
  assert.equal((await boNao(q, { headers: {} })).status, 403);
  // chữ ký kiểm trước ngày: ngày sai mà ký sai vẫn là 403 (không lộ gì cho người lạ)
  assert.equal((await boNao("?from=xx", { key: "khoa-sai" })).status, 403);
  // vẫn sống sau các yêu cầu lỗi
  assert.equal((await boNao(q)).status, 200);
});

test("Bộ não: ngày sai → 400", async () => {
  for (const q of ["", "?to=2026-11-05", "?from=2026-11-5", "?from=05/11/2026", "?from=2026-13-01", "?from=2026-02-30",
    "?from=2026-11-06&to=2026-11-05", "?from=2026-11-05&to=abc", "?from=2026-11-05T00:00:00"]) {
    const res = await boNao(q);
    assert.equal(res.status, 400, q);
    assert.ok((await res.json()).error, q);
  }
});
