// Bot chat — cảnh báo Telegram (A11): lỗi / bị chặn > 5% trong 1 giờ, webhook im lặng 15 phút, lỗi khoá AI. Đồng hồ giả, Telegram giả.

import { test } from "node:test";
import assert from "node:assert/strict";
import { moKhoBot } from "../src/bot/kho-bot.js";
import { createCanhBao } from "../src/bot/canh-bao.js";

const PHUT = 60 * 1000;
const GIO = 60 * PHUT;
const T0 = Date.parse("2026-11-15T03:00:00Z");   // 10:00 giờ VN

function dung({ pages = [], trongGio, guiLoi = false } = {}) {
  const kho = moKhoBot(":memory:");
  const tin = [];
  const dongHo = { t: T0 };
  let hong = guiLoi;
  const cb = createCanhBao({
    kho, now: () => dongHo.t, layPageDangBat: () => pages, trongGio,
    guiTelegram: async (chu) => { if (hong) throw new Error("Chưa cài Telegram"); tin.push(chu); },
  });
  const ghi = (n, loai, du = {}, luc = dongHo.t - PHUT) => { for (let i = 0; i < n; i++) kho.ghiNhatKy(luc, "p1", `c${i}`, loai, du); };
  return { kho, cb, tin, dongHo, ghi, suaTelegram: () => { hong = false; } };
}

test("lỗi + bị chặn > 5% trong 1 giờ (≥ 10 lượt) → báo 1 lần / giờ, có số; dưới ngưỡng thì im", async () => {
  const { cb, tin, dongHo, ghi } = dung();
  ghi(5, "ai_tra_loi"); ghi(4, "loi", { buoc: "gui_pancake" });
  assert.deepEqual((await cb.kiem()).gui, [], "9 lượt < 10 → chưa báo");
  ghi(91, "ai_tra_loi"); // 100 lượt, 4 lỗi + 1 bị chặn = 5% → chưa quá 5%
  ghi(1, "kiem_chan", { loi: ["giá lạ"] });
  dongHo.t += 1; // 101 lượt
  assert.deepEqual((await cb.kiem()).gui, []);
  ghi(1, "loi", { buoc: "ai", loi: "overloaded" }); ghi(1, "kiem_chan");
  const k = await cb.kiem();
  assert.deepEqual(k.gui.map((x) => x.loai), ["ty_le_loi"]);
  assert.equal(tin.length, 1);
  assert.match(tin[0], /1 giờ qua 7\/103 lượt AI lỗi hoặc bị chặn \(6\.8%\) — lỗi 5, bị chặn 2/);
  assert.match(tin[0], /gui_pancake 4, ai 1/);
  // 5 phút sau vẫn xấu → không báo lại trong 1 giờ
  dongHo.t += 5 * PHUT; ghi(3, "loi");
  assert.deepEqual((await cb.kiem()).gui, []);
  // 61 phút sau: lỗi cũ ra khỏi cửa sổ 1 giờ → im; có lỗi mới nhiều → báo lại
  dongHo.t = T0 + 61 * PHUT + 1;
  assert.deepEqual((await cb.kiem()).gui, []);
  ghi(10, "kiem_chan");
  assert.deepEqual((await cb.kiem()).gui.map((x) => x.loai), ["ty_le_loi"]);
  assert.equal(tin.length, 2);
});

test("lỗi khoá AI → báo riêng (không in chữ lỗi / khoá), không tính vào tỷ lệ lỗi; chỉ báo lại khi có lỗi khoá MỚI sau 1 giờ", async () => {
  const { cb, tin, dongHo, ghi } = dung();
  ghi(12, "loi", { buoc: "ai_khoa", loi: "invalid x-api-key sk-ant-api03-BIMAT123" });
  const k = await cb.kiem();
  assert.deepEqual(k.gui.map((x) => x.loai), ["ai_khoa"], "12 lỗi khoá không bật thêm cảnh báo tỷ lệ lỗi");
  assert.match(tin[0], /AI báo lỗi khoá API 12 lần \(lần cuối 09:59\)/);
  assert.match(tin[0], /dán lại API key/);
  assert.doesNotMatch(tin[0], /sk-ant|BIMAT/);
  dongHo.t += 30 * PHUT;
  ghi(1, "loi", { buoc: "ai_khoa" });
  assert.deepEqual((await cb.kiem()).gui, [], "chưa đủ 1 giờ");
  dongHo.t = T0 + 60 * PHUT;
  const k2 = await cb.kiem();
  assert.deepEqual(k2.gui.map((x) => [x.loai, x.so.n]), [["ai_khoa", 1]], "chỉ đếm lỗi mới sau lần báo trước");
  dongHo.t += 61 * PHUT;
  assert.deepEqual((await cb.kiem()).gui, [], "không có lỗi khoá mới → im");
});

test("webhook im lặng ≥ 15 phút khi có page đang bật trong giờ chạy → báo; tính từ lúc khởi động / vào giờ, không từ đêm qua", async () => {
  const gio = { trong: true };
  const { cb, tin, dongHo } = dung({ pages: [{ id: "p1", name: "Page <Tai>" }, { id: "p2", name: "Page 2" }], trongGio: () => gio.trong });
  const cu = T0 - 3 * GIO;   // webhook cuối từ 3 giờ trước khi khởi động
  assert.deepEqual((await cb.kiem({ webhookCuoi: cu })).gui, [], "vừa khởi động → chưa báo");
  dongHo.t = T0 + 14 * PHUT;
  assert.deepEqual((await cb.kiem({ webhookCuoi: cu })).gui, []);
  dongHo.t = T0 + 16 * PHUT;
  const k = await cb.kiem({ webhookCuoi: cu });
  assert.deepEqual(k.gui.map((x) => [x.loai, x.so.phut, x.so.pages]), [["webhook", 16, 2]]);
  assert.match(tin[0], /16 phút chưa nhận webhook nào từ Pancake trong giờ bot chạy — 2 page đang bật: Page &lt;Tai&gt;, Page 2/);
  // có webhook mới → không báo (và vẫn trong giờ chờ 1 giờ)
  dongHo.t = T0 + 90 * PHUT;
  assert.deepEqual((await cb.kiem({ webhookCuoi: dongHo.t - 2 * PHUT })).gui, []);
  // ngoài giờ chạy → không báo; vào giờ lại thì đợi đủ 15 phút tính từ lúc vào giờ
  gio.trong = false;
  dongHo.t = T0 + 5 * GIO;
  assert.deepEqual((await cb.kiem({ webhookCuoi: T0 })).gui, []);
  gio.trong = true;
  dongHo.t += 5 * PHUT;
  assert.deepEqual((await cb.kiem({ webhookCuoi: T0 })).gui, [], "vừa vào giờ");
  dongHo.t += 15 * PHUT;
  assert.deepEqual((await cb.kiem({ webhookCuoi: T0 })).gui.map((x) => [x.loai, x.so.phut]), [["webhook", 15]]);
  // webhook cuối theo từng page: chỉ page im lặng bị nêu
  dongHo.t += 61 * PHUT;
  const k3 = await cb.kiem({ webhookCuoi: { p1: dongHo.t - PHUT, p2: dongHo.t - 40 * PHUT } });
  assert.deepEqual(k3.gui.map((x) => x.so.pages), [1]);
  assert.match(tin.at(-1), /1 page đang bật: Page 2\./);
});

test("không page nào bật → không xét webhook; Telegram lỗi → không đánh dấu đã báo, lần sau gửi lại", async () => {
  const a = dung();
  a.dongHo.t += 2 * GIO;
  assert.deepEqual((await a.cb.kiem({ webhookCuoi: null })).gui, []);
  const b = dung({ guiLoi: true });
  b.ghi(10, "loi", { buoc: "gui_pancake" });
  const k = await b.cb.kiem();
  assert.deepEqual(k.gui, []);
  assert.match(k.loi[0], /Gửi Telegram \(ty_le_loi\): Chưa cài Telegram/);
  b.suaTelegram();
  b.dongHo.t += 5 * PHUT;
  assert.deepEqual((await b.cb.kiem()).gui.map((x) => x.loai), ["ty_le_loi"]);
  assert.equal(b.cb.trangThai().lan_cuoi.ty_le_loi, b.dongHo.t);
  assert.throws(() => createCanhBao({}), /guiTelegram/);
});
