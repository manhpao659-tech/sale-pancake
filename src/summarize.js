// Gửi bản ghi hội thoại cho Claude và nhận về báo cáo có cấu trúc (JSON theo schema).

import Anthropic from "@anthropic-ai/sdk";
import { REPORT_SCHEMA, ANALYSIS_GUIDE } from "./report-schema.js";

export const MODEL = "claude-opus-5-5";
// Giá Claude Opus 5.5 (USD / 1 triệu token) để ước tính chi phí mỗi lần chạy.
const PRICE_INPUT_PER_MTOK = 4;
const PRICE_OUTPUT_PER_MTOK = 20;

const SYSTEM_PROMPT = ANALYSIS_GUIDE;

export class SummarizeError extends Error {
  constructor(message) {
    super(message);
    this.name = "SummarizeError";
  }
}

export async function summarizeThreads({ apiKey, threads, periodLabel, businessContext, stats }) {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });

  const intro = [
    `Kỳ tổng hợp: ${periodLabel}.`,
    `Số hội thoại: ${threads.length}. Tổng tin nhắn trong kỳ: ${stats.messages}. Tin của khách: ${stats.customerMessages}.`,
    businessContext ? `Thông tin về doanh nghiệp (do chủ shop cung cấp): ${businessContext}` : null,
    "",
    "Bản ghi hội thoại:",
  ]
    .filter((l) => l !== null)
    .join("\n");

  let message;
  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 32000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: { type: "json_schema", schema: REPORT_SCHEMA } },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: `${intro}\n\n${threads.map((t) => t.text).join("\n\n")}` }],
    });
    message = await stream.finalMessage();
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) throw new SummarizeError("API key Claude không đúng hoặc đã bị thu hồi.");
    if (error instanceof Anthropic.PermissionDeniedError) throw new SummarizeError("API key Claude không có quyền dùng model này.");
    if (error instanceof Anthropic.RateLimitError) throw new SummarizeError("Claude đang giới hạn tốc độ hoặc tài khoản hết hạn mức. Thử lại sau.");
    if (error instanceof Anthropic.BadRequestError) throw new SummarizeError(`Claude từ chối yêu cầu: ${error.message}`);
    if (error instanceof Anthropic.APIConnectionError) throw new SummarizeError("Không kết nối được tới Claude. Kiểm tra mạng.");
    if (error instanceof Anthropic.APIError) throw new SummarizeError(`Claude báo lỗi ${error.status}: ${error.message}`);
    throw error;
  }

  if (message.stop_reason === "refusal") {
    throw new SummarizeError("Claude từ chối phân tích dữ liệu này (refusal).");
  }
  if (message.stop_reason === "max_tokens") {
    throw new SummarizeError("Báo cáo vượt độ dài cho phép. Hãy giảm số hội thoại mỗi page trong Cài đặt.");
  }
  const text = message.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    throw new SummarizeError("Không đọc được kết quả Claude trả về.");
  }

  const usage = message.usage || {};
  const inputTokens = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);
  const outputTokens = usage.output_tokens || 0;
  return {
    report,
    model: message.model,
    usage: {
      inputTokens,
      outputTokens,
      estimatedUsd: (inputTokens * PRICE_INPUT_PER_MTOK + outputTokens * PRICE_OUTPUT_PER_MTOK) / 1e6,
    },
  };
}
