// Mạng chập ("fetch failed") khi gửi Telegram → tự thử lại, không mất tin (anh 01/12: tin SALE 13:00 bị mất)
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.TELEGRAM_RETRY_MS = "1";
const { createTelegram } = await import("../src/telegram.js");

test("lỗi mạng 2 lần rồi được → gửi thành công; lỗi mạng mãi → báo lỗi sau 4 lần gọi", async () => {
  let goi = 0;
  const lan2 = async () => { goi++; if (goi <= 2) throw new TypeError("fetch failed"); return { status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) }; };
  const tg = createTelegram({ token: "t", fetchImpl: lan2, gapMs: 0 });
  assert.equal(await tg.sendText("123", "x"), "123");
  assert.equal(goi, 3);
  let goi2 = 0;
  const hong = async () => { goi2++; throw new TypeError("fetch failed"); };
  await assert.rejects(createTelegram({ token: "t", fetchImpl: hong, gapMs: 0 }).sendText("123", "x"), /fetch failed/);
  assert.equal(goi2, 4);
});
