// Bot tự hỏi Pancake (thay webhook): đọc tin mới đúng 1 lần, không trả lời tin cũ, giữ mốc qua khởi động lại
import { test } from "node:test";
import assert from "node:assert/strict";
import { moKhoBot } from "../src/bot/kho-bot.js";
import { createHoiTin } from "../src/bot/hoi-tin.js";

const iso = (ms) => new Date(ms).toISOString().replace("Z", "");   // Pancake trả giờ UTC không có Z
function dung({ kho = moKhoBot(":memory:"), T0 = 1_763_000_000_000 } = {}) {
  let T = T0;
  const hc = new Map();   // conv → { cap, type, tin: [] }
  const goi = { ds: 0, tin: 0 };
  const pancake = {
    hoiThoaiGan: async () => { goi.ds++; return [...hc.entries()].map(([id, c]) => ({ id, type: c.type || "INBOX", updated_at: iso(c.cap), ad_ids: ["ad1"], from: { id: "u", name: "Bat" } })); },
    tinHoiThoai: async (p, tk, id) => { goi.tin++; return [...hc.get(id).tin].reverse(); },
  };
  const nhan = [];
  const may = { nhanWebhook: async (p) => { nhan.push(p); }, nhoDsHoiThoai() {} };
  let pages = [{ id: "P", token: "tk", binh_luan: false }];
  const ht = createHoiTin({ kho, pancake, may, layPageBat: async () => pages, now: () => T });
  const them = (conv, id, chu, { luc = T, type } = {}) => {
    const c = hc.get(conv) || { tin: [], type };
    c.tin.push({ id, message: chu, inserted_at: iso(luc), from: { id: "u", name: "Bat" } });
    c.cap = luc;
    hc.set(conv, c);
  };
  return { kho, ht, them, nhan, goi, toi: (ms) => { T += ms; }, get T() { return T; }, datPages: (x) => { pages = x; } };
}

test("lần đầu chỉ đọc tin mới (không trả lời tin cũ); tin mới sau đó vào bộ máy đúng 1 lần, đúng thứ tự", async () => {
  const b = dung();
  b.them("c1", "cu1", "tin cũ hôm qua", { luc: b.T - 86400000 });
  await b.ht.nhip();
  assert.equal(b.nhan.length, 0);
  b.toi(3000);
  b.them("c1", "k1", "Сайн уу");
  b.them("c2", "k2", "Үнэ?");
  b.toi(3000);
  await b.ht.nhip();
  assert.deepEqual(b.nhan.map((p) => p.data.message.id), ["k1", "k2"]);
  assert.equal(b.nhan[0].page_id, "P");
  assert.equal(b.nhan[0].data.conversation.id, "c1");
  assert.deepEqual(b.nhan[0].data.conversation.ad_ids, ["ad1"]);
  b.toi(3000);
  await b.ht.nhip();   // trong 10 giây đầu: xem lại (tin cùng giây), nhưng không đưa lại tin đã đưa
  assert.equal(b.nhan.length, 2, "không đưa lại");
  b.toi(11_000);
  await b.ht.nhip();
  const goiTin = b.goi.tin;
  b.toi(3000);
  await b.ht.nhip();
  assert.equal(b.goi.tin, goiTin, "cuộc chat không đổi (quá 10 giây) → không lấy lại tin");
});

test("tin bot đã ghi trong kho (cùng id) không đưa lại; bình luận bỏ qua khi tắt trả lời bình luận", async () => {
  const b = dung();
  await b.ht.nhip();
  b.toi(2000);
  b.kho.ghiTin("bot1", "c1", "bot", "chào", b.T);
  b.them("c1", "bot1", "chào");
  b.them("bl", "b1", "үнэ?", { type: "COMMENT", luc: b.T - 60_000 });   // bình luận từ trước khi bật trả lời bình luận
  b.toi(2000);
  await b.ht.nhip();
  assert.equal(b.nhan.length, 0);
  b.datPages([{ id: "P", token: "tk", binh_luan: true }]);
  b.them("bl", "b2", "дахин", { type: "COMMENT", luc: b.T + 1 });
  b.toi(2000);
  await b.ht.nhip();
  assert.deepEqual(b.nhan.map((p) => p.data.message.id), ["b2"]);
});

test("máy chủ tắt 5 phút rồi bật lại → đọc tiếp tin trong lúc tắt; tắt 2 giờ → chỉ đọc 15 phút gần nhất", async () => {
  const kho = moKhoBot(":memory:");
  const b = dung({ kho });
  await b.ht.nhip();
  const b2 = dung({ kho, T0: b.T + 5 * 60_000 });
  b2.them("c1", "k-luc-tat", "tin lúc máy tắt", { luc: b2.T - 2 * 60_000 });
  await b2.ht.nhip();
  assert.deepEqual(b2.nhan.map((p) => p.data.message.id), ["k-luc-tat"]);
  const b3 = dung({ kho, T0: b2.T + 2 * 3600_000 });
  b3.them("c1", "k-qua-cu", "1 giờ trước", { luc: b3.T - 3600_000 });
  b3.them("c2", "k-gan", "5 phút trước", { luc: b3.T - 5 * 60_000 });
  await b3.ht.nhip();
  assert.deepEqual(b3.nhan.map((p) => p.data.message.id), ["k-gan"]);
});

test("không page nào bật / chưa có khoá → không gọi Pancake", async () => {
  const b = dung();
  b.datPages([]);
  await b.ht.nhip();
  assert.equal(b.goi.ds, 0);
});
