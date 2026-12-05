// Gọi Claude qua Claude Code (lệnh `claude -p`) bằng mã kết nối của gói Claude (CLAUDE_CODE_OAUTH_TOKEN),
// nên không tốn credit API. Claude chạy trong thư mục trống, tắt hết công cụ: chỉ đọc dữ liệu được đưa vào.

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const TIMEOUT_MS = 15 * 60 * 1000;

export class ClaudeError extends Error {
  constructor(message, { limit = false, auth = false, busy = false } = {}) {
    super(message);
    this.name = "ClaudeError";
    this.limit = limit; // hết hạn mức gói: dừng gọi Claude cho cả lần chạy
    this.auth = auth;
    this.busy = busy; // Claude tạm thời bận / giới hạn tốc độ: đợi rồi thử lại
  }
}

// Lời báo hết hạn mức của gói Claude: "You've hit your weekly limit · resets Dec 3, 6am (UTC)", "usage limit reached"…
export const laHetHanMuc = (text) => /hit your (?:[\w-]+ )*limit|usage limit|limit reached|weekly limit|session limit|out of (?:extra )?usage|quota/i.test(String(text || ""));

function classify(message) {
  const text = String(message || "").trim();
  if (laHetHanMuc(text)) {   // có cả "hit your weekly limit" (trước chỉ bắt "hit your limit")
    const e = new ClaudeError(`Gói Claude đã hết hạn mức tạm thời (${text.slice(0, 160)}). Lần chạy sau sẽ tổng hợp tiếp.`, { limit: true });
    e.goc = text;
    return e;
  }
  if (/rate limit|too many requests|\b429\b|overloaded|\b529\b/i.test(text)) {
    return new ClaudeError(`Claude đang bận (${text.slice(0, 120)}).`, { busy: true });
  }
  if (/oauth|authenticat|unauthori|invalid.*(token|key)|log ?in|401|403/i.test(text)) {
    return new ClaudeError("Mã kết nối Claude không hợp lệ hoặc đã hết hạn. Vào Cài đặt dán mã mới.", { auth: true });
  }
  return new ClaudeError(`Claude báo lỗi: ${text.slice(0, 300) || "không rõ"}`);
}

// Claude đôi khi bọc JSON trong ```json ... ```; lấy phần từ dấu { đầu tiên đến } cuối cùng.
function parseJsonLoose(text) {
  const s = String(text || "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start === -1 || end <= start) throw new ClaudeError("Claude trả kết quả không đúng định dạng.");
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    throw new ClaudeError("Claude trả kết quả không đúng định dạng.");
  }
}

// ── Nhiều tài khoản Claude (anh 30/11): APP TỔNG gửi mã đang còn hạn mức (claudeToken) + mã còn lại (claudeToken2, dự phòng).
// Mã nào báo hết hạn mức → nhớ tới giờ Claude báo mở lại (không đọc được → 1 giờ), các lượt sau dùng mã kia trước.
let maDuPhong = "";
export const datMaDuPhong = (t) => { maDuPhong = String(t || "").trim(); };
const hetDen = new Map();   // mã → ms mở lại
export const _datLaiHanMuc = () => { hetDen.clear(); maDuPhong = ""; };

const THANG = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function lechPhut(tz, ms) {
  if (!tz || /^(utc|gmt)$/i.test(tz)) return 0;
  try {
    const s = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value || "";
    const m = s.match(/GMT(?:([+-])(\d{1,2})(?::?(\d{2}))?)?/);
    if (!m) return null;
    return m[1] ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0)) : 0;
  } catch { return null; }
}
// "resets Dec 3, 6am (UTC)" · "resets 3pm (Asia/Saigon)" → ms; không đọc được → null
export function gioMoLai(text, now = Date.now()) {
  const m = String(text || "").match(/resets?\s+(?:at\s+)?(?:([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b\s*(?:\(([^)]+)\))?/i);
  if (!m) return null;
  let gio = Number(m[3]) % 12; if (m[5].toLowerCase() === "pm") gio += 12;
  const phut = Number(m[4] || 0);
  const lech = lechPhut((m[6] || "UTC").trim(), now);
  if (lech == null) return null;
  const n = new Date(now + lech * 60e3);
  const y = n.getUTCFullYear(); let mo = n.getUTCMonth(), d = n.getUTCDate();
  const coNgay = m[1] && THANG[m[1].slice(0, 3).toLowerCase()] !== undefined;
  if (coNgay) { mo = THANG[m[1].slice(0, 3).toLowerCase()]; d = Number(m[2]); }
  let ms = Date.UTC(y, mo, d, gio, phut) - lech * 60e3;
  if (coNgay) { if (ms < now - 86400e3) ms = Date.UTC(y + 1, mo, d, gio, phut) - lech * 60e3; }
  else if (ms <= now) ms += 86400e3;
  return ms;
}

export async function runClaude(o = {}) {
  const ds = [...new Set([o.token, maDuPhong].map((t) => String(t || "").trim()).filter(Boolean))];
  if (ds.length < 2) return chayMot(o);
  const now = Date.now(), het = (t) => hetDen.get(t) || 0;
  const thu = [...ds.filter((t) => het(t) <= now), ...ds.filter((t) => het(t) > now).sort((a, b) => het(a) - het(b))];
  let loi = null;
  for (const token of thu) {
    try { const r = await chayMot({ ...o, token }); hetDen.delete(token); return r; }
    catch (e) {
      if (!e?.limit) throw e;
      hetDen.set(token, (gioMoLai(e.goc || e.message) ?? Date.now() + 60 * 60e3) + 2 * 60e3);   // hết hạn mức → thử mã kế
      loi = e;
    }
  }
  throw loi;
}

async function chayMot({ system, prompt, input = "", schema, model, token, bin = "claude", timeoutMs = TIMEOUT_MS }) {
  if (!token) throw new ClaudeError("Chưa nhập mã kết nối Claude trong Cài đặt.", { auth: true });

  const args = ["-p", prompt, "--output-format", "json", "--tools", "", "--strict-mcp-config", "--no-session-persistence"];
  if (system) args.push("--system-prompt", system);
  if (schema) args.push("--json-schema", JSON.stringify(schema));
  if (model) args.push("--model", model);

  // Bỏ API key nếu máy chủ có sẵn, để chắc chắn dùng gói Claude chứ không trừ credit.
  const env = { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: token };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;

  const cwd = await mkdtemp(path.join(tmpdir(), "pancake-claude-"));
  let result;
  try {
    result = await new Promise((resolve, reject) => {
      const child = spawn(bin, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e.code === "ENOENT" ? new ClaudeError("Máy chủ chưa cài Claude Code (lệnh claude).") : e);
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal, stdout, stderr });
      });
      child.stdin.on("error", () => {}); // tiến trình có thể thoát trước khi đọc hết dữ liệu
      child.stdin.end(input);
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }

  if (result.signal === "SIGKILL") throw new ClaudeError("Claude chạy quá lâu nên đã bị dừng. Hãy giảm số hội thoại mỗi page.");

  let parsed = null;
  try {
    parsed = JSON.parse(result.stdout.trim());
  } catch {
    const lastLine = result.stdout.trim().split("\n").pop();
    try {
      parsed = JSON.parse(lastLine);
    } catch {
      throw classify(result.stderr || result.stdout);
    }
  }
  if (parsed.is_error || (parsed.subtype && parsed.subtype !== "success")) {
    throw classify(parsed.result || parsed.error || result.stderr || parsed.subtype);
  }

  const data = schema ? (parsed.structured_output ?? parseJsonLoose(parsed.result)) : String(parsed.result ?? "").trim();
  return { data, durationMs: parsed.duration_ms || 0 };
}
