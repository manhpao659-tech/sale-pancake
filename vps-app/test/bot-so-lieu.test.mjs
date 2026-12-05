// Bot chat — số liệu theo ngày (B2) + khối "bot" trong sổ số liệu Bộ não + dữ liệu cho Bộ não học (B7). Kho bot thật (SQLite tạm).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { moKhoBot } from "../src/bot/kho-bot.js";
import { soLieuBot, soLieuNgayVN, soLieuGan, moBotDoc, khoangNgayVN } from "../src/bot/so-lieu-bot.js";
import { duLieuHoc, apiHocBot } from "../src/bot/hoc-bot.js";
import { boNaoSale, BO_NAO_NHAN, BO_NAO_NHAN_BOT } from "../src/bo-nao.js";
import { createStore } from "../src/store.js";

const GIO = 3600 * 1000;
const NGAY = 24 * GIO;
const vnMid = (d) => Date.parse(`${d}T00:00:00Z`) - 7 * GIO;
const D = "2026-11-14";
const T = vnMid(D) + 10 * GIO;   // 10:00 giờ VN ngày D

// Ngày D: c1 bot lấy được số · c2 bị chặn + cần người · c3 bot bỏ qua (ngoài giờ) · c4 sale vào TRƯỚC khi khách cho số ·
// c5 bot gửi từ hôm trước, hôm nay khách cho số · 1 lỗi không gắn cuộc · 1 lượt AI ngày hôm sau (ngoài khoảng)
function napNhatKy(kho) {
  const g = (luc, page, conv, loai, du = {}) => kho.ghiNhatKy(luc, page, conv, loai, du);
  g(T, "p1", "c1", "khach_nhan", { co_so: 0 });
  g(T + 1, "p1", "c1", "mo_dau", { so_khoi: 5, ms: 900 });
  g(T + 2, "p1", "c1", "ai_tra_loi", { usd: 0.01, ms: 4000 });
  g(T + 3, "p1", "c1", "ai_tra_loi", { usd: 0.02, ms: 6000 });
  g(T + 4, "p1", "c1", "co_so", {});
  g(T + 5, "p1", "c1", "nhac_ai", { buoc: 1, usd: 0.03 });
  g(T, "p1", "c2", "khach_nhan", { co_so: 0 });
  g(T + 1, "p1", "c2", "mo_dau", {});
  g(T + 2, "p1", "c2", "xin_so", {});
  g(T + 3, "p1", "c2", "kiem_chan", { loi: ["giá lạ 99,000₮"], usd: 0.005 });
  g(T + 4, "p1", "c2", "can_nguoi", { ly_do: "khiếu nại" });
  g(T, "p2", "c3", "khach_nhan", { co_so: 0 });
  g(T + 1, "p2", "c3", "bo_qua", { ly_do: "ngoai_gio" });
  g(T, "p2", "c4", "mo_dau", {});
  g(T + 1, "p2", "c4", "sale_vao", { den: null });
  g(T + 2, "p2", "c4", "co_so", {});
  g(T - NGAY, "p2", "c5", "mo_dau", {});
  g(T, "p2", "c5", "co_so", {});
  g(T, "p1", null, "loi", { buoc: "gui_pancake", loi: "HTTP 500" });
  g(T + NGAY, "p1", "c1", "ai_tra_loi", { usd: 1, ms: 99999 });
}

test("số liệu bot: đếm theo loại, có số chỉ khi bot lấy được (sale chưa vào), tiền + trung vị, theo page", () => {
  const kho = moKhoBot(":memory:");
  napNhatKy(kho);
  const s = soLieuNgayVN(kho.db, D);
  const { theo_page, ...tong } = s;
  assert.deepEqual(tong, {
    hoi_thoai: 4, ai_tra_loi: 2, mau_tra_loi: 0, co_so: 2, ty_le_co_so: 50, sale_vao: 1, can_nguoi: 1, kiem_chan: 1, loi: 1, usd: 0.065, ms_trung_vi: 5000,
  });
  assert.deepEqual(theo_page.p1, { hoi_thoai: 2, ai_tra_loi: 2, mau_tra_loi: 0, co_so: 1, ty_le_co_so: 50, sale_vao: 0, can_nguoi: 1, kiem_chan: 1, loi: 1, usd: 0.065, ms_trung_vi: 5000 });
  assert.deepEqual(theo_page.p2, { hoi_thoai: 2, ai_tra_loi: 0, mau_tra_loi: 0, co_so: 1, ty_le_co_so: 50, sale_vao: 1, can_nguoi: 0, kiem_chan: 0, loi: 0, usd: 0, ms_trung_vi: null });
  // mốc ngày giờ VN: 00:00 tính, 24:00 không tính
  assert.deepEqual(khoangNgayVN(D), { tu: vnMid(D), den: vnMid(D) + NGAY });
  kho.ghiNhatKy(vnMid(D), "p9", "x1", "ai_tra_loi", { ms: 1 });
  kho.ghiNhatKy(vnMid(D) - 1, "p9", "x2", "ai_tra_loi", { ms: 1 });
  assert.equal(soLieuNgayVN(kho.db, D).ai_tra_loi, 3);
  assert.equal(soLieuBot(kho.db, T, T + 3).ai_tra_loi, 1, "khoảng [tu, den)");
  assert.throws(() => soLieuNgayVN(kho.db, "2026-02-30"), /Ngày không hợp lệ/);
  // 24 giờ / 7 ngày cho mục Page: không kèm theo_page
  const gan = soLieuGan(kho.db, T + 6);
  assert.equal("theo_page" in gan.h24, false);
  assert.equal(gan.d7.co_so, 2);
  kho.dong();
});

test("số liệu bot: không có kho / kho trống / du_lieu hỏng → số 0, không lỗi; mở chỉ đọc không tạo file", async () => {
  const rong = { hoi_thoai: 0, ai_tra_loi: 0, mau_tra_loi: 0, co_so: 0, ty_le_co_so: null, sale_vao: 0, can_nguoi: 0, kiem_chan: 0, loi: 0, usd: 0, ms_trung_vi: null, theo_page: {} };
  assert.deepEqual(soLieuBot(null, 0, Date.now()), rong);
  assert.deepEqual(soLieuNgayVN(undefined, D), rong);
  const dir = await mkdtemp(path.join(tmpdir(), "bot-so-lieu-"));
  assert.equal(moBotDoc(dir), null);
  assert.deepEqual(await readdir(dir), [], "chưa có bot.db thì không tạo");
  const kho = moKhoBot(path.join(dir, "bot.db"));
  kho.db.prepare("INSERT INTO nhat_ky (luc, page_id, conv_id, loai, du_lieu) VALUES (?, 'p1', 'c1', 'ai_tra_loi', 'không phải json')").run(T);
  const ro = moBotDoc(dir);
  assert.equal(soLieuNgayVN(ro, D).ai_tra_loi, 1);
  assert.throws(() => ro.prepare("DELETE FROM nhat_ky").run(), /readonly/);
  ro.close();
  kho.dong();
  await rm(dir, { recursive: true, force: true });
});

const page = (id, name, conv) => ({
  id, name, status: "done", stats: { conversations: conv, analyzed: conv, skipped: 0, customerMessages: conv },
  threads: [], unanswered: [], replies: {}, leads: null, sales: [], ai: null, error: null,
});
const report = (d) => ({ id: String(vnMid(d) + NGAY), createdAt: vnMid(d) + NGAY + GIO, sinceMs: vnMid(d), untilMs: vnMid(d) + NGAY,
  periodLabel: `chốt ${d}`, trigger: "schedule", status: "done", pages: [page("p1", "Shop Một", 10)], totals: {} });

test("Bộ não: ngày có báo cáo thêm khối bot_* (giữ nguyên khoá cũ); ngày không báo cáo vẫn null; trước lần đầu bot chạy thì không thêm", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "bot-bo-nao-"));
  await writeFile(path.join(dir, "settings.json"), JSON.stringify({ autoEnabled: false, pages: [{ id: "p1", name: "Shop Một" }, { id: "p2", name: "Shop Hai" }] }));
  const store = await createStore(dir);
  for (const d of ["2026-11-12", D]) await store.saveReport(report(d));
  const days = ["2026-11-12", "2026-11-13", D];
  // Chưa có bot.db → y như cũ
  const cu = await boNaoSale({ store, days, now: T });
  assert.deepEqual(cu.nhan, BO_NAO_NHAN);
  assert.equal(Object.keys(cu.ngay[D].tong).some((k) => k in BO_NAO_NHAN_BOT), false);
  assert.equal("bot_theo_page" in cu.ngay[D].chi_tiet, false);
  assert.deepEqual((await readdir(dir)).includes("bot.db"), false, "không tạo bot.db");
  const kho = moKhoBot(path.join(dir, "bot.db"));
  napNhatKy(kho);
  for (const botDb of [kho.db, undefined]) {   // kho đang mở truyền vào / tự mở chỉ đọc
    const j = await boNaoSale({ store, days, now: T, botDb });
    assert.deepEqual(j.nhan, { ...BO_NAO_NHAN, ...BO_NAO_NHAN_BOT });
    const t = j.ngay[D].tong;
    for (const k of Object.keys(cu.ngay[D].tong)) assert.equal(t[k], cu.ngay[D].tong[k], `khoá cũ ${k} giữ nguyên`);
    assert.deepEqual(Object.fromEntries(Object.entries(t).filter(([k]) => k in BO_NAO_NHAN_BOT)), {
      bot_hoi_thoai: 4, bot_ai_tra_loi: 2, bot_co_so: 2, bot_ty_le_co_so: 50, bot_sale_vao: 1, bot_can_nguoi: 1, bot_kiem_chan: 1, bot_loi: 1,
      bot_usd: 0.065, bot_giay_tra_loi: 5,
    });
    for (const k of Object.keys(t)) assert.ok(j.nhan[k], `nhan thiếu ${k}`);
    assert.deepEqual(j.ngay[D].chi_tiet.bot_theo_page.map((x) => [x.id, x.ten, x.bot_hoi_thoai]), [["p1", "Shop Một", 2], ["p2", "Shop Hai", 2]]);
    assert.equal(j.ngay["2026-11-13"], null, "không có báo cáo → null (không ghi đè dòng SALE cũ bằng dòng chỉ có số bot)");
    assert.equal(Object.keys(j.ngay["2026-11-12"].tong).some((k) => k in BO_NAO_NHAN_BOT), false, "trước lần đầu bot chạy");
  }
  kho.dong();
  await rm(dir, { recursive: true, force: true });
});

test("Bộ não học: chọn cuộc bị chặn / cần người / bot giữ ≥ 3 lượt không ra số (đã nguội), che số, đúng sản phẩm", () => {
  const kho = moKhoBot(":memory:");
  const tao = (conv, sp, coSo, tinCuoi) => { kho.taoHoiThoai({ conv_id: conv, page_id: "p1", khach_ten: "Bat", sp_id: sp }, T - 5 * GIO); kho.khachNhan(conv, tinCuoi, coSo); };
  const tin = (conv, ...ds) => ds.forEach(([ai, chu], i) => kho.ghiTin(`${conv}-${i}`, conv, ai, chu, T - 5 * GIO + i * 1000));
  const nk = (conv, ...loai) => loai.forEach(([l, du = {}], i) => kho.ghiNhatKy(T - 5 * GIO + i, "p1", conv, l, du));
  // a: 3 lượt, không số, khách im 4 giờ → khong_ra_so
  tao("a", "s1", false, T - 4 * GIO);
  tin("a", ["khach", "Үнэ хэд вэ?"], ["bot", "Сайн байна уу"], ["khach", "Залгаарай 99112233"], ["bot", "45,000₮"]);
  nk("a", ["mo_dau"], ["ai_tra_loi", { usd: 0.01 }], ["ai_tra_loi", { usd: 0.01 }]);
  // b: bị chặn (dù mới 1 lượt)
  tao("b", "s1", false, T - 10 * 60000);
  tin("b", ["khach", "Хямдрал байна уу?"], ["sale", "Байна"]);
  nk("b", ["mo_dau"], ["kiem_chan", { loi: ["giá lạ 10,000₮", "Залгаарай 88001122"] }], ["can_nguoi", { ly_do: "khiếu nại" }]);
  // c: có số → không học · d: 3 lượt nhưng khách vừa nhắn (chưa nguội) · e: sản phẩm khác · f: 2 lượt · g: cần người
  tao("c", "s1", true, T - 4 * GIO); tin("c", ["khach", "x"]); nk("c", ["mo_dau"], ["ai_tra_loi"], ["ai_tra_loi"]);
  tao("d", "s1", false, T - 30 * 60000); tin("d", ["khach", "x"]); nk("d", ["mo_dau"], ["ai_tra_loi"], ["ai_tra_loi"]);
  tao("e", "s2", false, T - 4 * GIO); tin("e", ["khach", "x"]); nk("e", ["mo_dau"], ["kiem_chan"]);
  tao("f", "s1", false, T - 4 * GIO); tin("f", ["khach", "x"]); nk("f", ["mo_dau"], ["xin_so"]);
  tao("g", "s1", false, T - 4 * GIO); tin("g", ["khach", "Чих өвдөж байна"]); nk("g", ["mo_dau"], ["can_nguoi", { ly_do: "triệu chứng nặng" }]);
  const { hoi_thoai } = duLieuHoc(kho.db, { spId: "s1", tuMs: T - NGAY, nowMs: T });
  assert.deepEqual(hoi_thoai.map((x) => [x.conv_id, x.ly_do]), [["b", "kiem_chan"], ["g", "can_nguoi"], ["a", "khong_ra_so"]]);
  const a = hoi_thoai.find((x) => x.conv_id === "a");
  assert.deepEqual(a.tin.map((x) => x.ai), ["khach", "bot", "khach", "bot"]);
  assert.equal(a.tin[2].chu, "Залгаарай [SĐT]", "che số còn sót");
  assert.equal(a.co_so, false);
  assert.equal(a.luot_bot, 3);
  const b = hoi_thoai[0];
  assert.deepEqual(b.tin.map((x) => x.ai), ["khach", "sale"]);
  assert.ok(b.vi_pham.includes("Bị chặn: giá lạ 10,000₮") && b.vi_pham.includes("Cần người: khiếu nại"));
  assert.doesNotMatch(JSON.stringify(hoi_thoai), /99112233|88001122|Bat/, "không lộ số / tên khách");
  assert.equal(duLieuHoc(kho.db, { spId: "s1", tuMs: T - NGAY, nowMs: T, toiDa: 1 }).hoi_thoai.length, 1);
  assert.deepEqual(duLieuHoc(kho.db, { spId: "s1", tuMs: T, nowMs: T }).hoi_thoai, [], "tu: chỉ cuộc cập nhật từ mốc");
  assert.deepEqual(duLieuHoc(null, { spId: "s1" }), { hoi_thoai: [] });
  // API nội bộ
  assert.equal(apiHocBot({ url: "/api/internal/bot/hoc", db: kho.db, nowMs: T }).status, 400);
  assert.equal(apiHocBot({ url: "/api/internal/bot/hoc?sp=../x", db: kho.db, nowMs: T }).status, 400);
  const r = apiHocBot({ url: new URL(`http://x/api/internal/bot/hoc?sp=s1&tu=${T - NGAY}`), db: kho.db, nowMs: T });
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.sp, r.data.tu, r.data.hoi_thoai.length], ["s1", T - NGAY, 3]);
  assert.equal(apiHocBot({ url: "/x?sp=s1&tu=1", db: kho.db, nowMs: T }).data.tu, T - 31 * NGAY, "xa nhất 31 ngày");
  assert.deepEqual(apiHocBot({ url: "/x?sp=s1", db: null, nowMs: T }).data.hoi_thoai, []);
  kho.dong();
});
