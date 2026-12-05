// AI cho bot thật — gọi Claude API bằng SDK chính thức (API key riêng của bot, KHÔNG dùng gói Claude của SALE):
// - system (hướng dẫn + kiến thức + tin mở đầu) là phần cố định → đặt cache_control để lần sau đọc từ bộ nhớ đệm (rẻ, nhanh);
// - trả JSON theo schema (output_config.format), mức nghĩ "low" cho chat (nhanh, đủ tốt);
// - Sonnet 5.5: bật dự phòng phía máy chủ khi bị từ chối (fallbacks: "default"); lỗi mạng / quá tải → thử model còn lại 1 lần;
// - trả kèm token + tiền (USD) để ghi nhật ký đo chi phí.

import Anthropic from "@anthropic-ai/sdk";

export const MODEL_BOT = { sonnet: "claude-sonnet-5-5", haiku: "claude-haiku-5-5" };
// Giá USD / 1 triệu token (bảng giá Anthropic 03/11/2026): vào, ra, đọc đệm, ghi đệm 1 giờ (= 2 × vào)
// Bộ nhớ đệm 1 giờ (16/11): khách thưa theo từng page — đếm hội thoại 15/11 thì đệm 5 phút phải ghi lại 735 / 1.278 lượt, đệm 1 giờ chỉ 114.
const GIA = {
  "claude-sonnet-5-5": { vao: 2, ra: 10, doc: 0.10, ghi: 4 },
  "claude-haiku-5-5": { vao: 0.10, ra: 0.50, doc: 0.01, ghi: 0.2 },
};
export function tinhTien(model, u = {}) {
  const g = GIA[model] || GIA["claude-sonnet-5-5"];
  return ((u.input_tokens || 0) * g.vao + (u.output_tokens || 0) * g.ra + (u.cache_read_input_tokens || 0) * g.doc + (u.cache_creation_input_tokens || 0) * g.ghi) / 1e6;
}

// Khuôn trả lời của bot thật (gọn hơn chat thử: không dịch, không giải thích → ít token ra)
export const SCHEMA_BOT = {
  type: "object", additionalProperties: false, required: ["tin", "gui_anh", "can_nguoi"],
  properties: {
    tin: { type: "array", minItems: 1, maxItems: 4, items: { type: "string" } },
    gui_anh: { type: "array", maxItems: 4, items: { type: "string" } },
    can_nguoi: { type: "boolean" },
  },
};

export class AiBotError extends Error {
  constructor(message, { khoa = false, tuChoi = false } = {}) { super(message); this.name = "AiBotError"; this.khoa = khoa; this.tuChoi = tuChoi; }
}

export function createAiBot({ layKhoa, taoClient = (apiKey) => new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 }) } = {}) {
  let client = null, khoaCu = null;
  const lay = async () => {
    const khoa = await layKhoa();
    if (!khoa) throw new AiBotError("Chưa nhập API key Anthropic cho bot (Cài đặt bot › Chạy bot).", { khoa: true });
    if (khoa !== khoaCu) { client = taoClient(khoa); khoaCu = khoa; }
    return client;
  };
  async function mot(c, model, { system, prompt, schema, suyNghi = false }) {
    const yeuCau = {
      model, max_tokens: suyNghi ? 12000 : 4000,   // token "nghĩ" tính trong max_tokens → chừa chỗ khi bật suy nghĩ
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral", ttl: "1h" } }],
      messages: [{ role: "user", content: prompt }],
      // Suy nghĩ (Cài đặt bot › Chung): bật → để model tự nghĩ (adaptive, effort trung bình) — kỹ hơn với câu khó, chậm + tốn token "nghĩ".
      // Tắt (mặc định) → Sonnet 5.5 không nhận "disabled" nên dùng "between_tools" (không có công cụ = không nghĩ); Haiku 5.5 nhận "disabled".
      output_config: { effort: suyNghi ? "medium" : "low", format: { type: "json_schema", schema } },
      ...(suyNghi ? { thinking: { type: "adaptive" } } : { thinking: model === MODEL_BOT.sonnet ? { type: "between_tools" } : { type: "disabled" } }),
    };
    const r = model === MODEL_BOT.sonnet
      ? await c.beta.messages.create({ ...yeuCau, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
      : await c.messages.create(yeuCau);
    if (r.stop_reason === "refusal") throw new AiBotError("AI từ chối trả lời câu này", { tuChoi: true });
    const chu = (r.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    let data;
    try { data = JSON.parse(chu); } catch { throw new AiBotError("AI trả kết quả không đúng định dạng"); }
    return { data, usage: r.usage || {}, model: r.model || model };
  }
  return {
    // Gọi 1 lượt; lỗi tạm thời (quá tải, mạng, 5xx, 429) → thử model còn lại đúng 1 lần
    async goi({ system, prompt, schema = SCHEMA_BOT, model = "sonnet", suyNghi = false }) {
      const c = await lay();
      const chinh = MODEL_BOT[model] || MODEL_BOT.sonnet;
      const phu = chinh === MODEL_BOT.sonnet ? MODEL_BOT.haiku : MODEL_BOT.sonnet;
      const batDau = Date.now();
      let kq;
      try { kq = await mot(c, chinh, { system, prompt, schema, suyNghi }); }
      catch (e) {
        if (e instanceof Anthropic.AuthenticationError) throw new AiBotError("API key Anthropic không hợp lệ", { khoa: true });
        const tamThoi = e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError || e instanceof Anthropic.APIConnectionError
          || (e instanceof Anthropic.APIError && (e.status === 529 || e.status >= 500));
        if (!tamThoi) throw e;
        kq = await mot(c, phu, { system, prompt, schema, suyNghi });
        kq.du_phong = true;
      }
      return { ...kq, ms: Date.now() - batDau, usd: tinhTien(kq.model, kq.usage) };
    },
  };
}
