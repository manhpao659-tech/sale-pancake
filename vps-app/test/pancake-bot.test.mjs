// Bộ gửi Pancake của bot: thử lại đúng chỗ (không nhắn trùng), song song có giới hạn, id tin ảnh
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPancakeBot, PancakeBotError } from "../src/bot/pancake-bot.js";

const tra = (status, data) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

test("nhắn tin bị 502 → KHÔNG gửi lại (có thể đã sang Facebook); 429 → thử lại; đọc bị 5xx → thử lại", async () => {
  let n = 0;
  const p = createPancakeBot({ khoangMs: 0, fetchImpl: async () => { n++; return tra(502, {}); } });
  await assert.rejects(p.guiChu("p", "c", "tk", "xin chào"), PancakeBotError);
  assert.equal(n, 1);
  let m = 0;
  const p2 = createPancakeBot({ khoangMs: 0, fetchImpl: async () => (++m === 1 ? tra(429, {}) : tra(200, { success: true, id: "m9" })) });
  assert.equal(await p2.guiChu("p", "c", "tk", "xin chào"), "m9");
  assert.equal(m, 2);
  let g = 0;
  const p3 = createPancakeBot({ khoangMs: 0, fetchImpl: async () => (++g === 1 ? tra(500, {}) : tra(200, { tags: [{ id: 1, text: "CẦN NGƯỜI" }] })) });
  assert.deepEqual(await p3.dsThe("p", "tk"), [{ id: "1", ten: "CẦN NGƯỜI" }]);
  assert.equal(g, 2);
});

test("success:false → lỗi có mã; album lấy id ở message.id; token sai → lỗi rõ", async () => {
  const p = createPancakeBot({ khoangMs: 0, fetchImpl: async () => tra(200, { success: false, message_code: "invalid_upload_fb_attachments_result" }) });
  await assert.rejects(p.guiAnh("p", "c", "tk", ["x"]), (e) => e.code === "invalid_upload_fb_attachments_result");
  const p2 = createPancakeBot({ khoangMs: 0, fetchImpl: async () => tra(200, { success: true, message: { id: "m5" } }) });
  assert.equal(await p2.guiAnh("p", "c", "tk", ["x"]), "m5");
  const p3 = createPancakeBot({ khoangMs: 0, fetchImpl: async () => tra(401, {}) });
  await assert.rejects(p3.guiChu("p", "c", "tk", "a"), /Token page/);
});

test("mỗi page tối đa 3 lệnh cùng lúc, cách nhau ≥ khoảng; page khác không phải chờ", async () => {
  let dang = 0, max = 0;
  const lucBatDau = [];
  const p = createPancakeBot({ khoangMs: 30, fetchImpl: async (url) => {
    lucBatDau.push([url.includes("/pages/A/") ? "A" : "B", Date.now()]);
    dang++; max = Math.max(max, dang);
    await new Promise((r) => setTimeout(r, 120));
    dang--;
    return tra(200, { success: true, id: "x" });
  } });
  await Promise.all([...Array.from({ length: 6 }, (_, i) => p.guiChu("A", `c${i}`, "tk", "a")), p.guiChu("B", "c", "tk", "b")]);
  const a = lucBatDau.filter((x) => x[0] === "A").map((x) => x[1]);
  assert.ok(max <= 4, `tối đa 3 lệnh page A + 1 lệnh page B cùng lúc, thấy ${max}`);
  for (let i = 1; i < a.length; i++) assert.ok(a[i] - a[i - 1] >= 25, "cách nhau ≥ khoảng");
});
