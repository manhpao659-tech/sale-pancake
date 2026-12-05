// AI bot thật: tắt suy nghĩ, bộ nhớ đệm 1 giờ, JSON theo schema, dự phòng model khi quá tải
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAiBot, MODEL_BOT, tinhTien } from "../src/bot/ai-bot.js";

const traLoi = (model) => ({ model, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ tin: ["Сайн уу"], gui_anh: [], can_nguoi: false }) }],
  usage: { input_tokens: 2000, output_tokens: 300, cache_read_input_tokens: 15000, cache_creation_input_tokens: 0 } });

test("yêu cầu gửi Claude: tắt suy nghĩ đúng kiểu từng model, đệm 1 giờ, effort thấp, JSON schema", async () => {
  const goi = [];
  const client = {
    beta: { messages: { create: async (p) => { goi.push(p); return traLoi(p.model); } } },
    messages: { create: async (p) => { goi.push(p); return traLoi(p.model); } },
  };
  const ai = createAiBot({ layKhoa: async () => "sk-ant-api03-x", taoClient: () => client });
  const r1 = await ai.goi({ system: "S", prompt: "P", model: "sonnet" });
  const r2 = await ai.goi({ system: "S", prompt: "P", model: "haiku" });
  assert.equal(goi[0].model, MODEL_BOT.sonnet);
  assert.deepEqual(goi[0].thinking, { type: "between_tools" });
  assert.deepEqual(goi[1].thinking, { type: "disabled" });
  assert.deepEqual(goi[0].system[0].cache_control, { type: "ephemeral", ttl: "1h" });
  assert.equal(goi[0].output_config.effort, "low");
  assert.equal(goi[0].output_config.format.type, "json_schema");
  assert.deepEqual(r1.data.tin, ["Сайн уу"]);
  assert.ok(r2.usd < r1.usd);
});

test("tiền: đọc đệm rẻ, ghi đệm 1 giờ = 2 × giá vào", () => {
  const u = { input_tokens: 1e6, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  assert.equal(tinhTien(MODEL_BOT.sonnet, u), 2);
  assert.equal(tinhTien(MODEL_BOT.sonnet, { cache_creation_input_tokens: 1e6 }), 4);
  assert.equal(tinhTien(MODEL_BOT.haiku, { cache_read_input_tokens: 1e6 }), 0.01);
});

test("chưa có khoá → lỗi khoá (bot gắn BOT LỖI, không gọi Claude)", async () => {
  const ai = createAiBot({ layKhoa: async () => "", taoClient: () => { throw new Error("không được gọi"); } });
  await assert.rejects(ai.goi({ system: "S", prompt: "P" }), (e) => e.khoa === true);
});

test("bật suy nghĩ (Cài đặt bot › Chung): để model tự nghĩ, effort trung bình; tắt: không nghĩ, effort thấp", async () => {
  const goi = [];
  const client = { beta: { messages: { create: async (p) => { goi.push(p); return traLoi(p.model); } } }, messages: { create: async (p) => { goi.push(p); return traLoi(p.model); } } };
  const ai = createAiBot({ layKhoa: async () => "sk-ant-api03-x", taoClient: () => client });
  await ai.goi({ system: "S", prompt: "P", model: "sonnet", suyNghi: true });
  await ai.goi({ system: "S", prompt: "P", model: "haiku", suyNghi: true });
  assert.deepEqual(goi[0].thinking, { type: "adaptive" });
  assert.equal(goi[0].output_config.effort, "medium");
  assert.deepEqual(goi[1].thinking, { type: "adaptive" });
});
