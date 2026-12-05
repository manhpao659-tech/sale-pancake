// Máy chủ web của app: đăng nhập bằng mật khẩu, trang báo cáo/cài đặt và API cho giao diện.
// Token Pancake và mã Claude chỉ nằm trên máy chủ, không bao giờ gửi xuống trình duyệt.

import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createStore } from "./store.js";
import { createJobRunner } from "./job.js";
import { createScheduler } from "./scheduler.js";
import { runClaude, datMaDuPhong } from "./claude.js";
import { thuChat, sachTin, khachCoSo, kiemTin } from "./thu-chat.js";
import { khopMau, chuKhachMoi } from "./bot/mau-tra-loi.js";
import { createPancakeClient } from "../../src/pancake.js";
import { createTelegram } from "./telegram.js";
import { createClaudeLogin } from "./claude-login.js";
import { cleanSchedules, rangeWindow } from "./scheduler.js";
import { linkUrgent, applyHandled } from "./urgent.js";
import { checkBoNaoRequest, boNaoDays, boNaoSale } from "./bo-nao.js";
import { createKichBan } from "./kich-ban.js";
import { docHoiThoai } from "./hoc.js";
import { taoBot } from "./bot/noi-bot.js";
import { goiNao, coNao } from "./goi-nao.js";
import { soMessTheoPage } from "./so-mess.js";
import { quetPageMoi } from "./quet-page.js";
import { createBoThu, apiBoThu, ROUTE_BO_THU } from "./bo-thu.js";

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/ui.js": ["ui.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/icon.png": ["icon.png", "image/png"],
  "/datepick.js": ["datepick.js", "text/javascript; charset=utf-8"],   // bộ chọn ngày dùng chung APP TỔNG
  "/datepick.css": ["datepick.css", "text/css; charset=utf-8"],
  "/keo-tai-lai.js": ["keo-tai-lai.js", "text/javascript; charset=utf-8"],   // kéo xuống để tải lại (dùng chung APP TỔNG)
  "/bot-thu.js": ["bot-thu.js", "text/javascript; charset=utf-8"],   // bộ thử + đề xuất sửa hướng dẫn (màn Quy trình bot)
  "/bot-thu.css": ["bot-thu.css", "text/css; charset=utf-8"],
};
const SESSION_DAYS = 30;
const SSO_HOURS = 12; // phiên vào qua APP TỔNG (/sso): bị bỏ quyền ở khung thì hết hạn trong ngày
const MAX_BODY = 1024 * 1024; // đủ cho kịch bản dán nguyên văn (tới 150.000 ký tự tiếng Việt / Mông Cổ)
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;
// APP TỔNG: FRAME_ANCESTORS (vd "https://goglobal.example.com") → cho phép hiện trong khung của app
// tổng; không đặt → giữ nguyên chặn nhúng (DENY) như bản chạy riêng.
const FRAME_ANCESTORS = (process.env.FRAME_ANCESTORS || "").trim();
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  ...(FRAME_ANCESTORS ? {} : { "x-frame-options": "DENY" }),
  "referrer-policy": "no-referrer",
  "content-security-policy": `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors ${FRAME_ANCESTORS || "'none'"}`,
};

const sha256 = (s) => createHash("sha256").update(String(s)).digest();

// APP TỔNG: các mục phân quyền của SALE (khớp sections của mod_sale trong portal/src/lib/portal.js).
export const SALE_SECTIONS = ["bao_cao", "chay_bao_cao", "page", "cai_dat"];
const RANK = { none: 0, view: 1, edit: 2 };
const LEVEL_CODE = { none: "n", view: "v", edit: "e" };
const CODE_LEVEL = { n: "none", v: "view", e: "edit" };
// API → mục: GET cần ≥ xem ở 1 trong các mục, POST cần sửa. API không có trong bảng → mục Cài đặt
// (API mới chưa xếp mục thì chỉ người sửa được Cài đặt mới gọi được). POST /api/settings xét theo dữ liệu gửi lên.
export const API_SECTIONS = {
  "GET /api/status": SALE_SECTIONS, // dùng ở mọi màn: có 1 mục được xem là đủ
  "GET /api/reports": ["bao_cao"],
  "GET /api/reports/:id": ["bao_cao"],
  "GET /api/settings": ["page", "cai_dat"], // màn Page + màn Cài đặt (chỉ trả phần của mục được xem, xem settingsFor)
  "POST /api/urgent/handled": ["bao_cao"],
  "POST /api/run": ["chay_bao_cao"],
  "POST /api/telegram/send": ["chay_bao_cao"],
  "POST /api/pages/load": ["page"],
  "POST /api/pages/token": ["page"],
  "POST /api/telegram/chats": ["cai_dat"],
  "POST /api/telegram/test": ["cai_dat"],
  "POST /api/claude/login/start": ["cai_dat"],
  "POST /api/claude/login/finish": ["cai_dat"],
  "POST /api/claude/test": ["cai_dat"],
  // Chatbot (giai đoạn 1): kho sản phẩm + kịch bản, gán page, công tắc bot — mục Page; DUYỆT kịch bản cần sửa Cài đặt (anh + quản trị)
  "GET /api/kich-ban": ["page"],
  "GET /api/kich-ban/ban-cu": ["page"],
  "POST /api/kich-ban/luu": ["page"],
  "POST /api/kich-ban/xoa": ["page"],
  "POST /api/kich-ban/gan-page": ["page"],
  // ⚙️ Cài đặt bot: xem theo mục Page, sửa cần quyền sửa Cài đặt (ảnh hưởng mọi khách)
  "GET /api/kich-ban/cai-dat": ["page"],
  "POST /api/kich-ban/cai-dat": ["cai_dat"],
  "POST /api/kich-ban/duyet": ["cai_dat"],
  // Quy trình bot (mỗi sản phẩm 1 quy trình, học trong Bộ não): xem / học theo mục Page; duyệt cần sửa Cài đặt
  "GET /api/kich-ban/quy-trinh": ["page"],
  "POST /api/kich-ban/quy-trinh/hoc": ["page"],
  "POST /api/kich-ban/quy-trinh/duyet": ["cai_dat"],
  "POST /api/kich-ban/quy-trinh/sua": ["page"],
  "GET /api/kich-ban/kho-hoc": ["page"],
  "GET /api/kich-ban/kho-hoc/cau-hay-gap": ["page"],   // gợi ý trả lời mẫu: câu khách hay hỏi + câu sale trả lời ra số
  // Chat thử bot (gọi Claude bằng gói của SALE): cần quyền sửa mục Page, như sửa quy trình
  "POST /api/kich-ban/thu-chat": ["page"],
  "GET /api/kich-ban/quy-trinh/lich-su": ["page"],
  "GET /api/kich-ban/goi-y-page": ["page"],
  "POST /api/kich-ban/kho-hoc/cap-nhat": ["page"],
  // Ảnh của sản phẩm (bot gửi kèm): xem theo mục Page, tải lên / sửa / xoá cần sửa Page
  // Bot chạy thật (src/bot/): xem trạng thái / hội thoại theo mục Page; công tắc tổng, API key, mã webhook cần sửa Cài đặt
  "GET /api/bot/trang-thai": ["page"],
  "POST /api/bot/cai-dat": ["cai_dat"],
  "GET /api/bot/hoi-thoai": ["page"],
  "POST /api/bot/hoi-thoai": ["page"],
  "POST /api/kich-ban/gan-ad": ["page"],
  // Bộ thử (chạy loạt câu khách qua chat thử, chấm điểm theo Hướng dẫn — gói Claude của SALE): như chat thử, mục Page
  "GET /api/kich-ban/bo-thu": ["page"],
  "POST /api/kich-ban/bo-thu/chay": ["page"],
  "POST /api/kich-ban/bo-thu/cau": ["page"],
  // Bộ não đề xuất sửa Hướng dẫn cho AI: xem / tạo / áp dụng vào bản NHÁP (như sửa quy trình — phải duyệt lại)
  "GET /api/kich-ban/quy-trinh/de-xuat": ["page"],
  "POST /api/kich-ban/quy-trinh/de-xuat": ["page"],
  "GET /api/kich-ban/anh": ["page"],
  "POST /api/kich-ban/anh": ["page"],
  "POST /api/kich-ban/anh/sua": ["page"],
  "POST /api/kich-ban/anh/xoa": ["page"],
};
// Mức của 1 mục trong vé, không vượt quyền cả mảng (vé ghi quyền mảng = mức cao nhất các mục); lạ / thiếu → không có quyền
const capLevel = (v, role) => (!RANK[v] ? "none" : RANK[v] > RANK[role] ? role : v);
const canSec = (perms, secs, need) => secs.some((s) => RANK[perms[s]] >= RANK[need]);
function denied(perms, secs, need) {
  if (secs === SALE_SECTIONS) return "Bạn chưa được cấp quyền mục nào trong SALE.";
  return need === "edit" && canSec(perms, secs, "view") ? "Bạn chỉ có quyền xem mục này trong SALE." : "Bạn chưa được cấp quyền mục này trong SALE.";
}

// APP TỔNG: đăng nhập 1 lần. Khung cấp vé (HMAC với PORTAL_SSO_SECRET, sống 60 giây, dùng 1 lần);
// GET /sso?t=… kiểm vé rồi tạo phiên như khi nhập đúng mật khẩu. Không đặt khoá → /sso tắt.
const PORTAL_SSO_SECRET = process.env.PORTAL_SSO_SECRET || "";
const usedTickets = new Map();
const HEX64 = /^[0-9a-f]{64}$/;
function verifyPortalTicket(t, mod) {
  if (!PORTAL_SSO_SECRET || !t || !t.includes(".")) return null;
  const [body, sig] = t.split(".");
  const good = createHmac("sha256", PORTAL_SSO_SECRET).update(body).digest("hex");
  // Chữ ký phải là 64 ký tự hex: chuỗi có dấu dài 64 ký tự nhưng Buffer dài hơn → timingSafeEqual ném lỗi
  if (!HEX64.test(sig || "") || !timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  let p;
  try { p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
  const nowS = Math.floor(Date.now() / 1000);
  if (!p || typeof p !== "object" || p.m !== mod || !(p.exp >= nowS) || typeof p.j !== "string" || !p.j || usedTickets.has(p.j)) return null;
  usedTickets.set(p.j, p.exp);
  for (const [j, e] of usedTickets) if (e < nowS) usedTickets.delete(j);
  return p;
}

// IP người gửi để khoá dò mật khẩu: sau Caddy / cổng chung (socket là máy này) thì lấy IP đầu trong
// X-Forwarded-For — không thì cả công ty chung 1 IP, 10 lần sai là khoá tất cả.
function clientIp(req) {
  const ip = req.socket.remoteAddress || "?";
  const loopback = ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return loopback && xff ? xff : ip;
}

function publicSettings(s) {
  const { pancakeUserToken, claudeToken, telegramToken, pages, botApiKey, botWebhookKey, ...rest } = s;   // khoá bot không bao giờ xuống trình duyệt
  return {
    ...rest,
    hasPancakeToken: Boolean(pancakeUserToken),
    hasClaudeToken: Boolean(claudeToken),
    hasTelegramToken: Boolean(telegramToken),
    pages: pages.map((p) => ({ id: p.id, name: p.name, platform: p.platform, enabled: p.enabled, hasToken: Boolean(p.pageAccessToken), tokenError: p.tokenError || "" })),
  };
}

export async function createApp({ dataDir, password, fetchImpl = fetch, claudeBin = "claude", secureCookie = false, now = () => Date.now(), tickMs, telegramGapMs }) {
  let dangThuChat = 0;   // số lượt chat thử bot đang chờ Claude (giới hạn 3 cùng lúc)
  if (!password) throw new Error("Thiếu mật khẩu đăng nhập (biến môi trường APP_PASSWORD).");
  const store = await createStore(dataDir);
  const kichBan = createKichBan(dataDir);
  const bot = await taoBot({ dataDir, store, kichBan, fetchImpl, now, claudeBin });
  const boThu = createBoThu({ dataDir });
  const secret = await store.getSecret();
  datMaDuPhong((await store.getSettings()).claudeToken2);   // mã Claude dự phòng đã lưu (trước lần nhận đầu từ khung)
  const jobs = createJobRunner({ store, fetchImpl, claudeBin, now, telegramGapMs });
  await jobs.recoverInterrupted();
  const scheduler = createScheduler({ store, jobs, now, tickMs });

  // anh 03/12/2026 "nhập mã vào thì nó phải quét lại luôn": khung lưu khoá xong gọi /api/internal/lay-ket-noi → lấy kết nối ngay
  // (không chờ phút sau); token Pancake Inbox đổi → quét page + tạo token page luôn (không chờ lượt 30 phút).
  let layKetNoiNgay = null, quetNgay = null;
  // APP TỔNG: nhận kết nối từ "Cài đặt › Hệ thống" (token Pancake Inbox riêng của SALE, Claude, bot Telegram) mỗi phút.
  // Ô bên app tổng để trống → giữ mã đang có của SALE.
  if (process.env.PORTAL_URL && PORTAL_SSO_SECRET) {
    let warned403 = false;
    const pullPortal = async () => {
      try {
        const ts = String(Math.floor(Date.now() / 1000));
        const sig = createHmac("sha256", PORTAL_SSO_SECRET).update(`conn|mod_sale|${ts}`).digest("hex");
        const r = await fetch(`${process.env.PORTAL_URL}/api/internal/connections`, {
          headers: { "x-portal-module": "mod_sale", "x-portal-ts": ts, "x-portal-sig": sig }, signal: AbortSignal.timeout(10000),
        });
        if (!r.ok) {
          // Sai khoá / lệch giờ → báo 1 lần, không im lặng mãi
          if (r.status === 403 && !warned403) {
            warned403 = true;
            console.warn("[APP TỔNG] Khung từ chối lấy kết nối dùng chung (403) — kiểm tra PORTAL_SSO_SECRET và giờ máy.");
          }
          return;
        }
        warned403 = false;
        const c = await r.json();
        const cur = await store.getSettings();
        const patch = {};
        if (c.pancake_inbox_token && c.pancake_inbox_token !== cur.pancakeUserToken) patch.pancakeUserToken = c.pancake_inbox_token;
        if (c.claude_token && c.claude_token !== cur.claudeToken) patch.claudeToken = c.claude_token;
        // Mã tài khoản Claude thứ 2 (dự phòng): khung gửi mã đang còn hạn mức làm claude_token, mã còn lại làm claude_token_2
        if ((c.claude_token_2 || "") !== (cur.claudeToken2 || "")) patch.claudeToken2 = c.claude_token_2 || "";
        if (c.claude_api_key && c.claude_api_key !== cur.botApiKey) patch.botApiKey = c.claude_api_key;   // API key bot (Cài đặt › Hệ thống)
        if (c.claude_model && c.claude_model !== cur.claudeModel) patch.claudeModel = c.claude_model; // mẫu chọn ở Cài đặt › Hệ thống
        if (c.telegram_token && c.telegram_token !== cur.telegramToken) patch.telegramToken = c.telegram_token;
        const chat = c.telegram_chats?.[0]?.id; // SALE gửi tới 1 nơi
        if (chat && chat !== cur.telegramChatId) patch.telegramChatId = String(chat).slice(0, 40);
        // Giờ gửi báo cáo + công tắc: đặt ở APP TỔNG › Cài đặt › Hệ thống (anh 18/11) — SALE chỉ nhận về rồi hẹn giờ lại
        let doiLich = false;
        if (Array.isArray(c.report_schedules)) {
          const lich = cleanSchedules(c.report_schedules);
          if (JSON.stringify(lich) !== JSON.stringify(cleanSchedules(cur.schedules))) { patch.schedules = lich; doiLich = true; }
        }
        if (typeof c.report_auto === "boolean" && c.report_auto !== Boolean(cur.autoEnabled)) { patch.autoEnabled = c.report_auto; doiLich = true; }
        if (Object.keys(patch).length) await store.saveSettings(patch);
        if (patch.pancakeUserToken && quetNgay) quetNgay({ tokenMoi: true });   // token Inbox mới → quét page ngay
        datMaDuPhong(patch.claudeToken2 ?? cur.claudeToken2);
        if (doiLich) await scheduler.reschedule();
        // Hệ thống còn trống ô nào mà SALE đang có → gửi sang (chuyển cài đặt cũ, không phải nhập lại)
        const report = {};
        if (!c.pancake_inbox_token && cur.pancakeUserToken) report.pancake_inbox_token = cur.pancakeUserToken;
        if (!c.claude_token && cur.claudeToken) report.claude_token = cur.claudeToken;
        if (!c.claude_api_key && cur.botApiKey) report.claude_api_key = cur.botApiKey;
        if (!c.telegram_token && cur.telegramToken) report.telegram_token = cur.telegramToken;
        if (!c.telegram_chats && cur.telegramChatId) report.telegram_chats = [{ id: cur.telegramChatId }];
        // Hệ thống chưa có giờ gửi của SALE → gửi giờ đang chạy sang (1 lần), từ đó đặt ở Hệ thống
        if (!Array.isArray(c.report_schedules)) { report.report_schedules = cleanSchedules(cur.schedules); report.report_auto = Boolean(cur.autoEnabled); }
        if (Object.keys(report).length) {
          await fetch(`${process.env.PORTAL_URL}/api/internal/connections/report`, {
            method: "POST", signal: AbortSignal.timeout(10000),
            headers: { "content-type": "application/json", "x-portal-module": "mod_sale", "x-portal-ts": ts, "x-portal-sig": sig },
            body: JSON.stringify(report),
          });
        }
      } catch { /* app tổng chưa chạy / mạng lỗi → thử lại phút sau */ }
    };
    layKetNoiNgay = pullPortal;
    setTimeout(pullPortal, 3000).unref?.();
    setInterval(pullPortal, 60_000).unref?.();
  }
  // APP TỔNG: tự quét page Pancake mỗi 30 phút (anh 18/11) — page mới bật trong Pancake tự vào SALE, page chưa token tự thử tạo lại,
  // không xoá page nào (src/quet-page.js). Bản chạy thử trên máy không quét.
  if (process.env.PORTAL_URL && PORTAL_SSO_SECRET && process.env.APP_TONG_LOCAL !== "1") {
    const nhoToken = new Map();
    let dangQuet = false, quetLai = false;
    const quet = async () => {
      if (dangQuet) { quetLai = true; return; }   // đang quét (có thể bằng token cũ) → xong lượt này quét thêm 1 lượt
      dangQuet = true;
      try {
        const r = await quetPageMoi({ store, fetchImpl, now, nho: nhoToken });
        if (r.them?.length) console.log(`[page] thêm page mới từ Pancake: ${r.them.join(", ")}`);
        if (r.co_token?.length) console.log(`[page] đã có token: ${r.co_token.join(", ")}`);
        if (r.loi?.length) console.log(`[page] chưa tạo được token: ${r.loi.map((x) => `${x.name} (${x.error})`).join("; ")}`);
      } catch (e) { console.warn("[page] tự quét lỗi:", e.message); }
      finally {
        dangQuet = false;
        if (quetLai) { quetLai = false; setTimeout(quet, 0); }
      }
    };
    // token Inbox mới → bỏ hẹn "3 giờ mới thử lại" của từng page, thử tạo token page ngay bằng token mới
    quetNgay = ({ tokenMoi = false } = {}) => {
      if (tokenMoi) { nhoToken.clear(); console.log("[page] token Pancake Inbox mới → quét page ngay"); }
      return quet();
    };
    setTimeout(quet, 30_000).unref?.();
    setInterval(quet, 30 * 60_000).unref?.();
  }
  const loginFails = new Map();
  const claudeLogin = createClaudeLogin({ bin: claudeBin });

  // ---------- Đăng nhập ----------

  const sign = (value) => createHmac("sha256", secret).update(value).digest("hex");
  // Phiên mang quyền: "edit" (đăng nhập mật khẩu / APP TỔNG cấp quyền sửa) hoặc "view" (APP TỔNG cấp quyền xem).
  // Hạn nằm trong phần được ký → máy chủ tự kiểm (sessionOf), giữ cookie quá Max-Age cũng không dùng được.
  // who: tên người đăng nhập qua APP TỔNG (ghi ai bấm "Đã xử lý"); đăng nhập mật khẩu chung thì không có.
  // perms: quyền từng mục (vé APP TỔNG có p) → thêm phần "mã mục" (mỗi mục 1 chữ n/v/e theo thứ tự SALE_SECTIONS),
  // cũng nằm trong phần được ký: "hạn.quyền.who.mã.ký" (who có thể rỗng). Không có perms → cookie y như cũ.
  // mail: email người vào qua APP TỔNG (phần thứ 5, cũng được ký) → mỗi phút hỏi lại quyền ở khung (quyenSong).
  function makeSession(role = "edit", ttlMs = SESSION_DAYS * 24 * 3600 * 1000, who = "", perms = null, mail = "") {
    const parts = [String(now() + ttlMs), role];
    if (who || perms || mail) parts.push(who ? Buffer.from(who).toString("base64url") : "");
    if (perms || mail) parts.push(SALE_SECTIONS.map((s) => LEVEL_CODE[perms ? perms[s] : role] || "n").join(""));
    if (mail) parts.push(Buffer.from(mail).toString("base64url"));
    const head = parts.join(".");
    return `${head}.${sign(head)}`;
  }
  // Phiên đang đăng nhập { role, who, perms }; null = chưa đăng nhập. Cookie kiểu cũ "hạn.chữ ký" = quyền sửa;
  // cookie chưa có mã mục ("hạn.quyền[.who].ký", vé cũ / admin gốc / mật khẩu chung) → mọi mục theo quyền cả mảng.
  function sessionOf(req) {
    const cookie = (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith("sid="));
    if (!cookie) return null;
    const parts = cookie.slice(4).split(".");
    if (parts.length < 2 || parts.length > 6) return null;
    const sig = parts.pop();
    const [exp, role = "edit", whoB64 = "", code, mailB64 = ""] = parts;
    if (!exp || !sig || Number(exp) < now() || !["edit", "view"].includes(role)) return null;
    if (code !== undefined && !/^[nve]+$/.test(code)) return null;
    if (!/^[\w-]*$/.test(mailB64)) return null;
    const expected = Buffer.from(sign(parts.join(".")));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    const perms = Object.fromEntries(SALE_SECTIONS.map((s, i) => [s, code === undefined ? role : capLevel(CODE_LEVEL[code[i]], role)]));
    return { role, who: whoB64 ? Buffer.from(whoB64, "base64url").toString("utf8") : "", perms,
      mail: mailB64 ? Buffer.from(mailB64, "base64url").toString("utf8") : "" };
  }
  // APP TỔNG: quyền người vào qua khung hỏi lại khung mỗi phút (soát quyền 03/12/2026 — trước gỡ quyền ở APP TỔNG xong
  // phiên SALE vẫn dùng tiếp tới 12 giờ). Khung trả { r:"none" } → thoát ngay; quyền từng mục đổi → áp luôn;
  // khung lỗi / chưa rõ → giữ như cũ (không đá người dùng ra vì khung tạm tắt).
  const quyenSongNho = new Map();
  async function quyenSong(mail) {
    if (!process.env.PORTAL_URL || !PORTAL_SSO_SECRET || !mail) return null;
    const c = quyenSongNho.get(mail);
    if (c && (Date.now() - c.t < 60_000 || c.cho)) return c.q;   // còn hạn / đang hỏi dở → dùng kết quả trước
    const muc = c || { t: 0, q: null };
    muc.cho = true;
    quyenSongNho.set(mail, muc);
    try {
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = createHmac("sha256", PORTAL_SSO_SECRET).update(`conn|mod_sale|${ts}`).digest("hex");
      const r = await fetchImpl(`${process.env.PORTAL_URL}/api/internal/quyen-module?email=${encodeURIComponent(mail)}`, {
        headers: { "x-portal-module": "mod_sale", "x-portal-ts": ts, "x-portal-sig": sig }, signal: AbortSignal.timeout(3000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      muc.q = await r.json();
      muc.t = Date.now();
    } catch {
      muc.t = Date.now() - 45_000;   // khung tạm lỗi → giữ kết quả cũ, 15 giây sau hỏi lại
    } finally {
      muc.cho = false;
    }
    return muc.q;
  }
  // Cài đặt gửi xuống giao diện theo mục được xem: chỉ có mục Page → chỉ danh sách page (màn Page);
  // không có mục Page → bỏ danh sách page (màn Cài đặt ẩn khối page).
  function settingsFor(perms, s) {
    const pub = publicSettings(s);
    const out = RANK[perms.cai_dat] ? pub : { pages: pub.pages, hasPancakeToken: pub.hasPancakeToken };
    return RANK[perms.page] ? out : { ...out, pages: [] };
  }
  function sessionCookie(value, maxAgeSec) {
    return `sid=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secureCookie ? "; Secure" : ""}`;
  }

  // ---------- Tiện ích HTTP ----------

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
    res.end(body);
  }
  function json(res, status, data, headers = {}) {
    send(res, status, JSON.stringify(data), { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  }
  async function readBody(req) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw Object.assign(new Error("Dữ liệu gửi lên quá lớn"), { status: 413 });
      chunks.push(chunk);
    }
    if (!chunks.length) return {};
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw Object.assign(new Error("Dữ liệu không hợp lệ"), { status: 400 });
    }
    // Mọi API nhận một đối tượng JSON: null / số / chuỗi / mảng → 400 (không để lọt xuống thành lỗi 500)
    if (!body || typeof body !== "object" || Array.isArray(body)) throw Object.assign(new Error("Dữ liệu không hợp lệ"), { status: 400 });
    return body;
  }

  // ---------- Page Pancake ----------

  // Tải danh sách page từ API Access Token, giữ token và lựa chọn cũ, tự tạo token cho page chưa có.
  async function loadPages(userToken) {
    const client = createPancakeClient({ fetchImpl });
    const settings = await store.getSettings();
    const old = new Map(settings.pages.map((p) => [p.id, p]));
    const listed = await client.listPages(userToken);
    const pages = listed.map((p) => {
      const prev = old.get(p.id);
      return { ...p, enabled: prev ? prev.enabled : true, pageAccessToken: p.pageAccessToken || prev?.pageAccessToken || "", tokenError: "" };
    });
    const failed = [];
    let created = 0;
    for (const page of pages.filter((p) => !p.pageAccessToken)) {
      try {
        // APP TỔNG — bản chạy thử trên máy: không tạo token (Pancake thay luôn token thật đang dùng trên VPS)
        if (process.env.APP_TONG_LOCAL === "1") throw new Error("Bản chạy thử trên máy (APP TỔNG) không tạo token page.");
        page.pageAccessToken = await client.generatePageToken(userToken, page.id);
        if (page.pageAccessToken) created++;
        else page.tokenError = "Pancake không trả về token";
      } catch (e) {
        page.tokenError = e.message;
      }
      if (page.tokenError) failed.push({ name: page.name, error: page.tokenError });
    }
    const saved = await store.saveSettings({ pancakeUserToken: userToken, pages });
    return { saved, created, failed };
  }

  // ---------- Định tuyến ----------

  async function handle(req, res) {
    const url = new URL(req.url, "http://localhost");
    const route = `${req.method} ${url.pathname}`;

    // APP TỔNG: khung đăng xuất → xoá phiên SALE luôn (khung gọi ngầm trong khung ẩn)
    if (req.method === "GET" && url.pathname === "/portal-logout" && PORTAL_SSO_SECRET) {
      return send(res, 200, `<!doctype html><meta charset="utf-8"><script>parent.postMessage('portal-logout-done','*')</script>`,
        { "content-type": "text/html; charset=utf-8", "set-cookie": sessionCookie("", 0) });
    }
    if (req.method === "GET" && url.pathname === "/sso") {
      const ticket = verifyPortalTicket(url.searchParams.get("t"), "mod_sale");
      if (!ticket) {
        return send(res, 403, "Vé đăng nhập không hợp lệ hoặc đã hết hạn — mở lại từ APP TỔNG.", { "content-type": "text/plain; charset=utf-8" });
      }
      // Chỉ edit / owner mới được sửa; quyền lạ / thiếu → chỉ xem (không mặc định cho sửa)
      const role = ticket.r === "edit" || ticket.r === "owner" ? "edit" : "view";
      // Quyền từng mục (p) do khung phân quyền; vé không có p (vé cũ / admin gốc) → mọi mục theo quyền cả mảng
      const p = ticket.r !== "owner" && ticket.p && typeof ticket.p === "object" && !Array.isArray(ticket.p) ? ticket.p : null;
      const perms = p && Object.fromEntries(SALE_SECTIONS.map((s) => [s, capLevel(p[s], role)]));
      const ttl = SSO_HOURS * 3600;
      const who = String(ticket.n || ticket.e || "").normalize("NFC").trim().slice(0, 60);
      const mail = ticket.r !== "owner" ? String(ticket.e || "").trim().toLowerCase().slice(0, 120) : "";
      if (mail) quyenSongNho.delete(mail);   // vé mới = quyền mới nhất
      return send(res, 302, "", { location: "/", "set-cookie": sessionCookie(makeSession(role, ttl * 1000, who, perms, mail), ttl) });
    }
    // APP TỔNG — Bộ não: khung gọi lúc 20:00 lấy số SALE theo ngày (src/bo-nao.js). Không cần đăng nhập (như /sso, đi trước
    // phần kiểm phiên), chỉ dựa vào chữ ký bằng khoá riêng của SALE. Chỉ đọc báo cáo đã lưu, không ghi gì.
    if (route === "GET /api/internal/bo-nao") {
      const bad = checkBoNaoRequest({ secret: PORTAL_SSO_SECRET, headers: req.headers, mod: "mod_sale", nowS: Math.floor(now() / 1000) });
      if (bad === 404) return json(res, 404, { error: "Không tìm thấy" });
      if (bad) return json(res, 403, { error: "Chữ ký không hợp lệ hoặc lệch giờ" });
      const days = boNaoDays(url.searchParams.get("from"), url.searchParams.get("to"));
      if (!days) return json(res, 400, { error: "Ngày không hợp lệ: from/to dạng YYYY-MM-DD, to không trước from, cách nhau tối đa 120 ngày." });
      return json(res, 200, await boNaoSale({ store, days, now: now(), botDb: bot.kho.db }));
    }
    // APP TỔNG — khung vừa lưu khoá ở Cài đặt → lấy kết nối ngay (token Inbox đổi thì quét page luôn). Ký như Bộ não.
    if (route === "POST /api/internal/lay-ket-noi") {
      const bad = checkBoNaoRequest({ secret: PORTAL_SSO_SECRET, headers: req.headers, mod: "mod_sale", nowS: Math.floor(now() / 1000) });
      if (bad === 404 || !layKetNoiNgay) return json(res, 404, { error: "Không tìm thấy" });
      if (bad) return json(res, 403, { error: "Chữ ký không hợp lệ hoặc lệch giờ" });
      await layKetNoiNgay();
      return json(res, 200, { ok: true });
    }
    // APP TỔNG — chatbot: Bộ não kéo KHO KỊCH BẢN (sản phẩm + kịch bản + page gán + công tắc bot) để bot / Claude đọc từ não.
    if (route === "GET /api/internal/kich-ban") {
      const bad = checkBoNaoRequest({ secret: PORTAL_SSO_SECRET, headers: req.headers, mod: "mod_sale", nowS: Math.floor(now() / 1000) });
      if (bad === 404) return json(res, 404, { error: "Không tìm thấy" });
      if (bad) return json(res, 403, { error: "Chữ ký không hợp lệ hoặc lệch giờ" });
      const [kb, settings] = await Promise.all([kichBan.xem(), store.getSettings()]);
      return json(res, 200, { ...kb, pages: (settings.pages || []).map((p) => ({ id: String(p.id), name: p.name || String(p.id) })), luc: now() });
    }
    // APP TỔNG — báo cáo MKT: mess mới + số điện thoại từng page trong khoảng giờ (ngày quảng cáo 20h → 20h), ký như Bộ não
    if (route === "GET /api/internal/so-mess") {
      const bad = checkBoNaoRequest({ secret: PORTAL_SSO_SECRET, headers: req.headers, mod: "mod_sale", nowS: Math.floor(now() / 1000) });
      if (bad === 404) return json(res, 404, { error: "Không tìm thấy" });
      if (bad) return json(res, 403, { error: "Chữ ký không hợp lệ hoặc lệch giờ" });
      const tu = Number(url.searchParams.get("tu")), den = Number(url.searchParams.get("den"));
      if (!Number.isFinite(tu) || !Number.isFinite(den) || den <= tu || den - tu > 2 * 86400000) return json(res, 400, { error: "Khoảng giờ không hợp lệ (tu < den, tối đa 2 ngày, mili giây)" });
      return json(res, 200, await soMessTheoPage({ store, fetchImpl, tu, den, nv: url.searchParams.get("nv") === "1", bat: url.searchParams.get("bat") === "1" }));
    }
    // APP TỔNG — chatbot: Bộ não đọc hội thoại BOT (không ra số / bị chặn / cần người) để đề xuất sửa Hướng dẫn cho AI
    if (route === "GET /api/internal/bot/hoc") {
      const bad = checkBoNaoRequest({ secret: PORTAL_SSO_SECRET, headers: req.headers, mod: "mod_sale", nowS: Math.floor(now() / 1000) });
      if (bad === 404) return json(res, 404, { error: "Không tìm thấy" });
      if (bad) return json(res, 403, { error: "Chữ ký không hợp lệ hoặc lệch giờ" });
      const r = bot.hocBot(url);
      return json(res, r.status, r.data);
    }
    // APP TỔNG — chatbot: Bộ não đọc hội thoại đã lưu để học (hoc.js). Cùng chữ ký khung như /api/internal/bo-nao.
    // Nội dung đã che số, số chỉ ở dạng băm. Tối đa 31 ngày / lượt.
    if (route === "GET /api/internal/hoi-thoai") {
      const bad = checkBoNaoRequest({ secret: PORTAL_SSO_SECRET, headers: req.headers, mod: "mod_sale", nowS: Math.floor(now() / 1000) });
      if (bad === 404) return json(res, 404, { error: "Không tìm thấy" });
      if (bad) return json(res, 403, { error: "Chữ ký không hợp lệ hoặc lệch giờ" });
      const days = boNaoDays(url.searchParams.get("from"), url.searchParams.get("to"));
      if (!days || days.length > 31) return json(res, 400, { error: "Ngày không hợp lệ: from/to dạng YYYY-MM-DD, tối đa 31 ngày." });
      return json(res, 200, { ngay: await docHoiThoai(dataDir, days) });
    }
    // APP TỔNG: mở thẳng địa chỉ SALE (không phải trong khung app chung) → đưa về app chung, mục SALE.
    // Trình duyệt tự gửi Sec-Fetch-Dest: document (mở thẳng) / iframe (trong khung). ?direct=1 = lối vào thẳng dự phòng.
    if (req.method === "GET" && url.pathname === "/" && process.env.PORTAL_URL && PORTAL_SSO_SECRET
        && req.headers["sec-fetch-dest"] === "document" && !/(^|;\s*)vao_thang=1/.test(req.headers.cookie || "")) {
      if (url.searchParams.has("direct")) return send(res, 302, "", { location: "/", "set-cookie": "vao_thang=1; Path=/; HttpOnly; SameSite=Lax" });
      let goc = (process.env.PORTAL_PUBLIC_URL || "").replace(/\/+$/, "");
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
      if (!goc && host.split(".").length > 2) goc = `${String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim()}://${host.slice(host.indexOf(".") + 1)}`;
      if (goc) return send(res, 302, "", { location: `${goc}/m/sale` });
    }
    // Bot: Pancake gửi tin mới (không đăng nhập — mã bí mật trong URL, sai mã → 404)
    if (bot.laWebhook(req, url)) return bot.webhook(req, res, url, { json, readBody });
    if (req.method === "GET" && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      return send(res, 200, await readFile(path.join(PUBLIC_DIR, file)), { "content-type": type, "cache-control": "no-cache" });
    }
    if (!url.pathname.startsWith("/api/")) return send(res, 404, "Không tìm thấy", { "content-type": "text/plain; charset=utf-8" });
    // Chỉ nhận JSON cho mọi yêu cầu POST: trình duyệt khác trang không gửi được kiểu này nếu không qua CORS.
    // Riêng tải ảnh sản phẩm nhận image/jpeg|png|webp|gif — cũng không phải kiểu "đơn giản", trang khác gửi vẫn phải qua CORS.
    const kieuGui = String(req.headers["content-type"] || "");
    const laTaiAnh = url.pathname === "/api/kich-ban/anh" && /^image\/(jpeg|png|webp|gif)\s*(;|$)/.test(kieuGui);
    if (req.method === "POST" && !kieuGui.startsWith("application/json") && !laTaiAnh) {
      return json(res, 415, { error: "Cần gửi dữ liệu dạng JSON" });
    }

    if (route === "POST /api/login") {
      // APP TỔNG: quyền do khung cấp → mật khẩu chung sẽ vượt quyền Chỉ xem. Chủ app cũng vào qua APP TỔNG (vé owner = sửa).
      if (PORTAL_SSO_SECRET) return json(res, 403, { error: "SALE vào qua APP TỔNG — mở APP TỔNG rồi chọn SALE." });
      const ip = clientIp(req);
      const entry = loginFails.get(ip);
      if (entry && entry.until > now() && entry.count >= LOGIN_MAX_FAILS) {
        return json(res, 429, { error: "Sai mật khẩu nhiều lần, thử lại sau 15 phút." });
      }
      const body = await readBody(req);
      if (!timingSafeEqual(sha256(body.password || ""), sha256(password))) {
        const fresh = !entry || entry.until <= now();
        loginFails.set(ip, { count: fresh ? 1 : entry.count + 1, until: fresh ? now() + LOGIN_WINDOW_MS : entry.until });
        return json(res, 401, { error: "Sai mật khẩu" });
      }
      loginFails.delete(ip);
      return json(res, 200, { ok: true }, { "set-cookie": sessionCookie(makeSession(), SESSION_DAYS * 24 * 3600) });
    }
    if (route === "POST /api/logout") return json(res, 200, { ok: true }, { "set-cookie": sessionCookie("", 0) });
    let session = sessionOf(req);
    if (!session) return json(res, 401, { error: "Cần đăng nhập" });
    if (session.mail) {
      const q = await quyenSong(session.mail);
      if (q && q.r !== "unknown") {
        if (!["owner", "edit", "view"].includes(q.r)) return json(res, 401, { error: "Tài khoản đã bị gỡ quyền SALE ở APP TỔNG." });
        const r = q.r === "view" ? "view" : "edit";
        const p = q.r !== "owner" && q.p && typeof q.p === "object" && !Array.isArray(q.p) ? q.p : null;
        session = { ...session, role: r, perms: Object.fromEntries(SALE_SECTIONS.map((s) => [s, p ? capLevel(p[s], r) : r])) };
      }
    }
    const { role, perms } = session;
    // Quyền xem cả mảng: chặn mọi thao tác (chạy báo cáo, lưu cài đặt, gửi Telegram…)
    if (role === "view" && req.method !== "GET") return json(res, 403, { error: "Bạn chỉ có quyền xem trong SALE." });
    // Quyền từng mục (xem API_SECTIONS); POST /api/settings xét sau khi đọc dữ liệu gửi lên
    const reportMatch = url.pathname.match(/^\/api\/reports\/(\d+)$/);
    if (route !== "POST /api/settings") {
      const secs = API_SECTIONS[reportMatch && req.method === "GET" ? "GET /api/reports/:id" : route] || ["cai_dat"];
      const need = req.method === "GET" ? "view" : "edit";
      if (!canSec(perms, secs, need)) return json(res, 403, { error: denied(perms, secs, need) });
    }
    // Đề xuất sửa Hướng dẫn (Bộ não viết, người duyệt bấm áp dụng — không bao giờ tự áp dụng)
    if (route === "GET /api/kich-ban/quy-trinh/de-xuat" || route === "POST /api/kich-ban/quy-trinh/de-xuat") {
      if (!coNao()) return json(res, 400, { error: "Đề xuất chỉ có khi SALE chạy trong APP TỔNG (Bộ não)." });
      const idOk = (v) => (typeof v === "string" && /^[\w-]{1,40}$/.test(v) ? v : null);
      try {
        if (req.method === "GET") {
          const id = idOk(url.searchParams.get("id") || "");
          if (!id) return json(res, 400, { error: "Thiếu sản phẩm" });
          const r = await goiNao("GET", `/quy-trinh/${id}/de-xuat`);
          return json(res, r.status, r.data);
        }
        const body = await readBody(req);
        const id = idOk(body.id);
        if (!id) return json(res, 400, { error: "Thiếu sản phẩm" });
        const gui = { hanh_dong: body.hanh_dong, de_xuat_id: body.de_xuat_id, ep: body.ep === true, who: session.who || "" };
        if (body.hanh_dong === "tao") {
          gui.nguon = body.nguon === "bot_that" ? "bot_that" : "bo_thu";
          if (gui.nguon === "bo_thu") {   // kết quả bộ thử lần cuối: chỉ gửi câu chưa đạt (kèm tổng + mã bản hướng dẫn đã chạy)
            const lc = (await boThu.xem(id)).lan_cuoi;
            if (!lc) return json(res, 400, { error: "Chưa chạy bộ thử lần nào — chạy bộ thử trước rồi mới tạo đề xuất." });
            gui.bo_thu = { ...lc, ket_qua: (lc.ket_qua || []).filter((x) => x.dat === false && !x.loi).slice(0, 25) };
          }
        }
        const r = await goiNao("POST", `/quy-trinh/${id}/de-xuat`, gui, 30000);
        return json(res, r.status, r.data);
      } catch (e) { return json(res, 502, { error: `Không gọi được Bộ não: ${e.message}` }); }
    }
    if (url.pathname.startsWith("/api/bot/")) {
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
      const proto = String(req.headers["x-forwarded-proto"] || (secureCookie ? "https" : "http")).split(",")[0].trim();
      const kq = await bot.api(route, { url, readBody: () => readBody(req), who: session.who || "", suaCaiDat: canSec(perms, ["cai_dat"], "edit"), goc: host ? `${proto}://${host}` : "" });
      if (kq) return json(res, kq.status, kq.data);
    }

    if (route === "GET /api/status") {
      const [state, settings] = await Promise.all([store.getState(), store.getSettings()]);
      return json(res, 200, {
        role,
        perms, // quyền từng mục: giao diện ẩn/hiện màn và nút theo đây
        // portal: chạy trong APP TỔNG → nằm trong khung thì giao diện bỏ thanh trên (menu chính của app chung thay)
        portal: Boolean(PORTAL_SSO_SECRET),
        ...jobs.status(),
        lastRun: state.lastRun || null,
        nextRunAt: state.nextRunAt || null,
        nextRun: state.nextRunAt ? state.nextRun || null : null,
        setup: {
          claude: Boolean(settings.claudeToken),
          pages: settings.pages.filter((p) => p.enabled && p.pageAccessToken).length,
          telegram: Boolean(settings.telegramEnabled && settings.telegramToken && settings.telegramChatId),
          telegramManual: Boolean(settings.telegramEnabled && settings.telegramToken && settings.telegramChatId && settings.telegramOnManual),
        },
      });
    }
    if (route === "GET /api/reports") return json(res, 200, await store.listReports());
    if (req.method === "GET" && reportMatch) {
      const report = await store.getReport(reportMatch[1]);
      if (!report) return json(res, 404, { error: "Không tìm thấy báo cáo" });
      // Khách cần gọi: gắn mã hội thoại (cả báo cáo cũ) + đánh dấu "Đã xử lý" mới nhất (bấm sau khi báo cáo chạy xong).
      const { handled } = await store.getUrgentMemory();
      for (const p of report.pages || []) {
        linkUrgent(p);
        applyHandled(p, handled);
      }
      return json(res, 200, report);
    }
    // Bấm / bỏ "Đã xử lý" ở một khách cần gọi: lượt báo cáo sau và tin Telegram bỏ khách này, trừ khi khách nhắn thêm.
    // ── Chatbot giai đoạn 1: kho sản phẩm + kịch bản (dán nguyên văn), gán page, công tắc bot (chưa trả lời khách) ──
    if (route === "GET /api/kich-ban") {
      const [kb, settings] = await Promise.all([kichBan.xem(), store.getSettings()]);
      return json(res, 200, {
        ...kb,
        pages: (settings.pages || []).map((p) => ({ id: String(p.id), name: p.name || String(p.id), enabled: p.enabled !== false })),
        sua: canSec(perms, ["page"], "edit"),
        duyet: canSec(perms, ["cai_dat"], "edit"),
      });
    }
    if (route === "GET /api/kich-ban/cai-dat") return json(res, 200, { ...(await kichBan.caiDat()), sua: canSec(perms, ["cai_dat"], "edit") });
    if (route === "GET /api/kich-ban/ban-cu") {
      const list = await kichBan.banCu(String(url.searchParams.get("id") || ""));
      return list ? json(res, 200, { ban_cu: list }) : json(res, 404, { error: "Không tìm thấy kịch bản" });
    }
    // Ảnh của sản phẩm: xem (trả file), tải lên (thân là ảnh gốc, ≤ 5 MB; tên / lúc gửi ở query), sửa, xoá
    if (route === "GET /api/kich-ban/anh") {
      const a = await kichBan.docAnh(String(url.searchParams.get("sp") || ""), String(url.searchParams.get("id") || ""));
      if (!a) return json(res, 404, { error: "Không tìm thấy ảnh" });
      return send(res, 200, a.buf, { "content-type": a.loai, "cache-control": "private, max-age=86400" });
    }
    if (route === "POST /api/kich-ban/anh") {
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > 5 * 1024 * 1024) return json(res, 413, { error: "Ảnh lớn hơn 5 MB" });
        chunks.push(c);
      }
      try {
        const anh = await kichBan.themAnh(String(url.searchParams.get("sp") || ""), {
          buf: Buffer.concat(chunks), loai: String(req.headers["content-type"] || "").split(";")[0].trim(),
          ten: url.searchParams.get("ten") || "", dung_khi: url.searchParams.get("dung_khi") || "",
        }, { who: session.who || "", at: now() });
        return json(res, 200, { anh });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (route === "POST /api/kich-ban/anh/sua" || route === "POST /api/kich-ban/anh/xoa") {
      const body = await readBody(req);
      try {
        if (route === "POST /api/kich-ban/anh/xoa") return json(res, 200, { ok: await kichBan.xoaAnh(String(body.sp || ""), String(body.id || "")) });
        return json(res, 200, { anh: await kichBan.suaAnh(String(body.sp || ""), String(body.id || ""), { ten: body.ten, dung_khi: body.dung_khi }) });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    // Quy trình bot nằm trong Bộ não (khung): SALE hỏi qua /api/internal/quy-trinh (ký "conn|mod_sale|ts")
    if (route === "GET /api/kich-ban/quy-trinh" || route === "POST /api/kich-ban/quy-trinh/hoc" || route === "POST /api/kich-ban/quy-trinh/duyet" || route === "POST /api/kich-ban/quy-trinh/sua"
      || route === "GET /api/kich-ban/kho-hoc" || route === "GET /api/kich-ban/kho-hoc/cau-hay-gap" || route === "POST /api/kich-ban/kho-hoc/cap-nhat" || route === "GET /api/kich-ban/goi-y-page"
      || route === "POST /api/kich-ban/thu-chat" || route === "GET /api/kich-ban/quy-trinh/lich-su" || ROUTE_BO_THU.includes(route)) {
      if (!process.env.PORTAL_URL || !PORTAL_SSO_SECRET) return json(res, 400, { error: "Quy trình bot chỉ có khi SALE chạy trong APP TỔNG (Bộ não)." });
      const goiNao = async (method, p, body) => {
        const ts = String(Math.floor(Date.now() / 1000));
        const sig = createHmac("sha256", PORTAL_SSO_SECRET).update(`conn|mod_sale|${ts}`).digest("hex");
        const r = await fetch(`${process.env.PORTAL_URL}/api/internal${p}`, {
          method, headers: { "x-portal-module": "mod_sale", "x-portal-ts": ts, "x-portal-sig": sig, "content-type": "application/json" },
          body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000),
        });
        return { status: r.status, data: await r.json().catch(() => ({})) };
      };
      try {
        const idOk = (v) => (typeof v === "string" && /^[\w-]{1,40}$/.test(v) ? v : null);
        if (ROUTE_BO_THU.includes(route)) {
          const kq = await apiBoThu(route, { url, body: req.method === "POST" ? await readBody(req) : {}, boThu, kichBan, store, claudeBin, goiNao, who: session.who || "" });
          return json(res, kq.status, kq.data);
        }
        if (route === "GET /api/kich-ban/quy-trinh") {
          const id = idOk(url.searchParams.get("id") || "");
          const r = await goiNao("GET", id ? `/quy-trinh/${id}` : "/quy-trinh");
          return json(res, r.status, r.data);
        }
        // Lịch sử phiên bản quy trình: ?id=<sản phẩm> → danh sách; thêm &ban=<số> → nội dung bản đó
        if (route === "GET /api/kich-ban/quy-trinh/lich-su") {
          const id = idOk(url.searchParams.get("id") || "");
          const ban = /^\d{1,9}$/.test(url.searchParams.get("ban") || "") ? url.searchParams.get("ban") : null;
          if (!id) return json(res, 400, { error: "Thiếu sản phẩm" });
          const r = await goiNao("GET", `/quy-trinh/${id}/lich-su${ban ? `/${ban}` : ""}`);
          return json(res, r.status, r.data);
        }
        // Bộ não đề xuất gán page → sản phẩm theo đơn POS chốt 14 ngày
        if (route === "GET /api/kich-ban/goi-y-page") {
          const r = await goiNao("GET", "/goi-y-page");
          return json(res, r.status, r.data);
        }
        // Kho học từ hội thoại (nguồn ③ của bot AI) — nằm trong Bộ não
        if (route === "GET /api/kich-ban/kho-hoc/cau-hay-gap") {
          const id = idOk(url.searchParams.get("id") || "");
          if (!id) return json(res, 400, { error: "Thiếu sản phẩm" });
          const n = Math.min(100, Math.max(1, Number(url.searchParams.get("n")) || 30));
          const r = await goiNao("GET", `/kho-hoc/${id}/cau-hay-gap?n=${n}`);
          return json(res, r.status, r.data);
        }
        if (route === "GET /api/kich-ban/kho-hoc") {
          const id = idOk(url.searchParams.get("id") || "");
          if (!id) return json(res, 400, { error: "Thiếu sản phẩm" });
          const r = await goiNao("GET", `/kho-hoc/${id}`);
          return json(res, r.status, r.data);
        }
        const body = await readBody(req);
        const id = idOk(body.id);
        if (route === "POST /api/kich-ban/kho-hoc/cap-nhat") {
          const r = await goiNao("POST", "/kho-hoc/cap-nhat", { so_ngay: 14 });
          return json(res, r.status, r.data);
        }
        if (route === "POST /api/kich-ban/quy-trinh/hoc") {
          const r = await goiNao("POST", "/quy-trinh/hoc", { so_ngay: 14, ...(id ? { sp_ids: [id] } : {}) });
          return json(res, r.status, r.data);
        }
        if (!id) return json(res, 400, { error: "Thiếu sản phẩm" });
        // Chat thử: AI trả lời theo bản quy trình đang soạn (trình duyệt gửi lên, chưa cần lưu) + kịch bản + câu sale thật đã ra số
        if (route === "POST /api/kich-ban/thu-chat") {
          const kb = await kichBan.xem();
          const k = kb.kich_ban.find((x) => x.id === id);
          if (!k) return json(res, 404, { error: "Không tìm thấy sản phẩm" });
          const tin = Array.isArray(body.tin) ? body.tin : [];
          const nd = body.noi_dung && typeof body.noi_dung === "object" ? body.noi_dung : {};
          // Trả lời mẫu (giống bot thật, src/bot/mau-tra-loi.js): khớp thì không gọi Claude
          const ds = sachTin(tin);
          const daMau = Array.isArray(body.da_mau) ? body.da_mau.map(String).slice(0, 50) : [];
          const mauKhop = ds.some((x) => x.ai === "khach") ? khopMau(chuKhachMoi(ds), nd.mau_tra_loi, { coSo: khachCoSo(ds), daDung: daMau }) : null;
          if (mauKhop) {
            const chuMau = mauKhop.noi_dung.filter((x) => x?.loai !== "anh" && String(x?.mn || "").trim());
            const tinMau = chuMau.map((x) => String(x.mn).replace(/\{ten_khach\}/g, "").trim());
            return json(res, 200, {
              tin: tinMau, dich: chuMau.map((x) => String(x.vi || "").trim()),
              anh: mauKhop.noi_dung.filter((x) => x?.loai === "anh").map((x) => ({ id: x.id, ten: (k.anh || []).find((a) => a.id === x.id)?.ten || "Ảnh" })),
              the: [], kiem: kiemTin(tinMau, { k, noiDung: nd }), mau: { id: mauKhop.id, ten: mauKhop.ten || "" },
              ghi_chu: `Trả lời mẫu “${mauKhop.ten || ""}” — không tốn AI.`, ms: 0,
            });
          }
          const caiDatMau = (await kichBan.caiDat()).cai_dat;
          if (caiDatMau?.chung?.model === "khong_ai") {   // giống bot thật: không trúng mẫu → chuyển sale, không gọi AI
            return json(res, 200, { tin: [], dich: [], anh: [], the: [caiDatMau.the?.can_nguoi || "CẦN NGƯỜI"], kiem: [],
              ghi_chu: "Chế độ Không dùng AI: câu này không trúng trả lời mẫu nào → bot gắn CẦN NGƯỜI, để chưa đọc cho sale trả lời.", ms: 0 });
          }
          if (dangThuChat >= 3) return json(res, 429, { error: "Đang có nhiều người chat thử — đợi vài giây rồi gửi lại." });
          const cau = tin.filter((x) => x?.ai === "khach").slice(-2).map((x) => String(x.chu || "")).join(" ").slice(0, 500);
          let mau = [];
          try { const r = await goiNao("GET", `/kho-hoc/${id}/mau?cau=${encodeURIComponent(cau)}`); if (r.status === 200 && Array.isArray(r.data?.mau)) mau = r.data.mau; } catch { /* không có ví dụ vẫn chạy */ }
          const caiDat = (await kichBan.caiDat()).cai_dat;
          const settings = await store.getSettings();
          dangThuChat++;
          try {
            return json(res, 200, await thuChat({ k, chung: kb.kich_ban.find((x) => x.id !== id && String(x.ten || "").startsWith("📌")), noiDung: nd, tin, mau, caiDat,
              token: settings.claudeToken, bin: claudeBin, model: ["haiku", "tiet_kiem"].includes(caiDat?.chung?.model) ? "haiku" : "sonnet" }));
          } catch (e) { return json(res, e.limit || e.busy ? 503 : 400, { error: e.message }); }
          finally { dangThuChat--; }
        }
        if (route === "POST /api/kich-ban/quy-trinh/sua") {
          const r = await goiNao("POST", `/quy-trinh/${id}/sua`, { noi_dung: body.noi_dung, who: session.who || "" });
          return json(res, r.status, r.data);
        }
        const r = await goiNao("POST", `/quy-trinh/${id}/duyet`, { who: session.who || "" });
        return json(res, r.status, r.data);
      } catch (e) {
        return json(res, 502, { error: `Không gọi được Bộ não: ${e.message}` });
      }
    }
    if (route.startsWith("POST /api/kich-ban/")) {
      const body = await readBody(req);
      const ai = { who: session.who || "", at: now() };
      const id = typeof body.id === "string" ? body.id.slice(0, 32) : undefined;
      try {
        if (route === "POST /api/kich-ban/luu") return json(res, 200, { kich_ban: await kichBan.luu({ ...body, id }, ai) });
        if (route === "POST /api/kich-ban/duyet") return json(res, 200, { kich_ban: await kichBan.duyet(id, ai) });
        if (route === "POST /api/kich-ban/xoa") return json(res, 200, { ok: await kichBan.xoa(id) });
        if (route === "POST /api/kich-ban/gan-page") {
          const pageId = String(body.page_id ?? "");
          if (!/^[\w.:-]{1,64}$/.test(pageId)) return json(res, 400, { error: "Thiếu page" });
          const settings = await store.getSettings();
          if (!(settings.pages || []).some((p) => String(p.id) === pageId)) return json(res, 400, { error: "Page không có trong SALE" });
          const kbId = body.kich_ban_id === null || body.kich_ban_id === "" ? null : typeof body.kich_ban_id === "string" ? body.kich_ban_id.slice(0, 32) : undefined;
          const bot = typeof body.bot === "boolean" ? body.bot : undefined;
          const cheDo = typeof body.che_do === "string" ? body.che_do : undefined;
          return json(res, 200, { page: await kichBan.ganPage(pageId, { kich_ban_id: kbId, bot, che_do: cheDo }, ai) });
        }
        if (route === "POST /api/kich-ban/gan-ad") {
          const pageId = String(body.page_id ?? "");
          if (!/^[\w.:-]{1,64}$/.test(pageId)) return json(res, 400, { error: "Thiếu page" });
          const kbId = body.kich_ban_id === null || body.kich_ban_id === "" ? null : String(body.kich_ban_id ?? "").slice(0, 32);
          const page = await kichBan.ganAd(pageId, String(body.ad_id ?? "").slice(0, 64), kbId, ai);
          bot.may.boDem();
          return json(res, 200, { page });
        }
        if (route === "POST /api/kich-ban/cai-dat") { const kq = await kichBan.luuCaiDat(body.cai_dat || {}, ai); bot.may.boDem(); return json(res, 200, kq); }
      } catch (e) {
        return json(res, 400, { error: e.message });
      }
    }
    if (route === "POST /api/urgent/handled") {
      const body = await readBody(req);
      const pageId = String(body.pageId ?? "");
      const conversationId = String(body.conversationId ?? "");
      if (!/^[\w.:-]{1,64}$/.test(pageId) || !/^[\w.:-]{1,128}$/.test(conversationId)) return json(res, 400, { error: "Thiếu page hoặc hội thoại" });
      // reopen: true = "Vẫn cần gọi" (bỏ tự xử lý); không thì done phải đúng kiểu true/false ("false" dạng chữ không được hiểu thành đã xử lý)
      if (body.reopen !== undefined && body.reopen !== true) return json(res, 400, { error: "reopen chỉ nhận true" });
      const reopen = body.reopen === true;
      if (!reopen && typeof body.done !== "boolean") return json(res, 400, { error: "Thiếu trạng thái đã xử lý (true/false)" });
      // Giờ tin cuối của khách / nhân viên trong mục được bấm (người bấm đã thấy tới đó); không tin giờ ở tương lai
      const time = (v) => (Number.isFinite(v) ? Math.min(v, now()) : null);
      const entry = await store.setUrgentHandled({
        pageId, conversationId, done: body.done === true, reopen, by: session.who, at: now(), lastCustomerAt: time(body.lastCustomerAt), lastStaffAt: time(body.lastStaffAt),
      });
      if (entry?.reopen) return json(res, 200, { ok: true, handled: null, reopened: { at: entry.at, by: entry.by } });
      return json(res, 200, { ok: true, handled: entry && { at: entry.at, by: entry.by } });
    }
    if (route === "POST /api/run") {
      const body = await readBody(req);
      const range = ["today", "yesterday", "24h", "3d", "7d"].includes(body.range) ? body.range : { 72: "3d", 168: "7d" }[Number(body.lookbackHours)] || "24h";
      const { sinceMs, untilMs, label } = rangeWindow(range, now());
      return json(res, 200, await jobs.run({ sinceMs, untilMs, label, trigger: "manual" }));
    }

    if (route === "GET /api/settings") {
      // portalManaged: kết nối Claude + bot Telegram do APP TỔNG (Cài đặt › Hệ thống) quản lý → ẩn ô nhập ở đây
      return json(res, 200, { ...settingsFor(perms, await store.getSettings()), portalManaged: Boolean(process.env.PORTAL_URL && PORTAL_SSO_SECRET) });
    }
    if (route === "POST /api/settings") {
      const body = await readBody(req);
      // Bật/tắt page (màn Page) cần sửa mục Page; các ô còn lại (màn Cài đặt) cần sửa mục Cài đặt
      const secs = new Set(Object.keys(body).map((k) => (k === "pages" ? "page" : "cai_dat")));
      if (!secs.size) secs.add("cai_dat");
      const lack = [...secs].find((s) => perms[s] !== "edit");
      if (lack) return json(res, 403, { error: denied(perms, [lack], "edit") });
      const current = await store.getSettings();
      const patch = {};
      // APP TỔNG: giờ gửi + công tắc đặt ở Cài đặt › Hệ thống (nhận về mỗi phút) → bỏ qua ở đây
      const quanLyLich = Boolean(process.env.PORTAL_URL && PORTAL_SSO_SECRET);
      if (!quanLyLich && body.autoEnabled !== undefined) patch.autoEnabled = Boolean(body.autoEnabled);
      if (!quanLyLich && Array.isArray(body.schedules)) patch.schedules = cleanSchedules(body.schedules);
      if (body.maxConversationsPerPage !== undefined) patch.maxConversationsPerPage = Math.min(1000, Math.max(10, Math.floor(Number(body.maxConversationsPerPage)) || 150));
      if (body.includeComments !== undefined) patch.includeComments = Boolean(body.includeComments);
      if (typeof body.businessContext === "string") patch.businessContext = body.businessContext.trim().slice(0, 2000);
      if (typeof body.doneTag === "string") patch.doneTag = body.doneTag.trim().slice(0, 60); // thẻ Pancake = đã xử lý (trống = tắt)
      if (["", "opus", "sonnet", "haiku"].includes(body.claudeModel)) patch.claudeModel = body.claudeModel;
      if (typeof body.claudeToken === "string" && body.claudeToken.trim()) patch.claudeToken = body.claudeToken.trim();
      if (typeof body.telegramToken === "string" && body.telegramToken.trim()) patch.telegramToken = body.telegramToken.trim();
      if (typeof body.telegramChatId === "string") patch.telegramChatId = body.telegramChatId.trim().slice(0, 40);
      if (body.telegramEnabled !== undefined) patch.telegramEnabled = Boolean(body.telegramEnabled);
      if (body.telegramOnManual !== undefined) patch.telegramOnManual = Boolean(body.telegramOnManual);
      if (Array.isArray(body.pages)) {
        const enabled = new Map(body.pages.map((p) => [String(p.id), Boolean(p.enabled)]));
        patch.pages = current.pages.map((p) => (enabled.has(p.id) ? { ...p, enabled: enabled.get(p.id) } : p));
      }
      const saved = await store.saveSettings(patch);
      await scheduler.reschedule();
      return json(res, 200, settingsFor(perms, saved));
    }
    if (route === "POST /api/pages/load") {
      const body = await readBody(req);
      // Token Pancake (API Access Token) là kết nối, không phải việc của mục Page: APP TỔNG quản lý (Cài đặt › Hệ thống)
      // → bỏ qua token gửi lên, chỉ tải lại bằng token đang có; chạy riêng → đổi token cần quyền sửa Cài đặt.
      const portalManaged = Boolean(process.env.PORTAL_URL && PORTAL_SSO_SECRET);
      const sent = portalManaged ? "" : String(body.userToken || "").trim();
      if (sent && perms.cai_dat !== "edit") return json(res, 403, { error: denied(perms, ["cai_dat"], "edit") });
      const userToken = sent || (await store.getSettings()).pancakeUserToken;
      if (!userToken) return json(res, 400, { error: portalManaged ? "Chưa có token Pancake — đặt ở APP TỔNG › Cài đặt › Kết nối › Pancake." : "Hãy dán API Access Token của Pancake." });
      const { saved, created, failed } = await loadPages(userToken);
      return json(res, 200, { settings: settingsFor(perms, saved), created, failed });
    }
    if (route === "POST /api/pages/token") {
      const body = await readBody(req);
      const token = String(body.token || "").trim();
      const settings = await store.getSettings();
      if (!token || !settings.pages.some((p) => p.id === String(body.pageId))) return json(res, 400, { error: "Thiếu page hoặc token" });
      const pages = settings.pages.map((p) => (p.id === String(body.pageId) ? { ...p, pageAccessToken: token, tokenError: "" } : p));
      return json(res, 200, settingsFor(perms, await store.saveSettings({ pages })));
    }
    if (route === "POST /api/telegram/chats") {
      const body = await readBody(req);
      let settings = await store.getSettings();
      if (typeof body.token === "string" && body.token.trim()) settings = await store.saveSettings({ telegramToken: body.token.trim() });
      try {
        const chats = await createTelegram({ token: settings.telegramToken, fetchImpl }).listChats();
        return json(res, 200, { ok: true, chats, hasTelegramToken: true });
      } catch (e) {
        return json(res, 200, { ok: false, error: e.message });
      }
    }
    if (route === "POST /api/telegram/test") {
      const settings = await store.getSettings();
      try {
        if (!settings.telegramChatId) throw new Error("Chưa chọn nhóm Telegram.");
        const tg = createTelegram({ token: settings.telegramToken, fetchImpl });
        const chatId = await tg.sendText(settings.telegramChatId, "✅ <b>Trợ lý Pancake</b> đã kết nối. Báo cáo khách hàng sẽ được gửi vào đây khi đến giờ.");
        if (chatId !== settings.telegramChatId) await store.saveSettings({ telegramChatId: chatId });
        return json(res, 200, { ok: true });
      } catch (e) {
        return json(res, 200, { ok: false, error: e.message });
      }
    }
    if (route === "POST /api/telegram/send") {
      const body = await readBody(req);
      const report = await store.getReport(String(body.reportId || ""));
      if (!report) return json(res, 404, { error: "Không tìm thấy báo cáo" });
      if (report.status !== "done") return json(res, 400, { error: "Báo cáo chưa chạy xong" });
      const settings = await store.getSettings();
      if (!settings.telegramToken || !settings.telegramChatId) return json(res, 400, { error: "Chưa cài Telegram trong Cài đặt." });
      // Gửi lại: bỏ khách đã bấm "Đã xử lý" (khách chưa nhắn thêm); khách có tên trong tin gửi được thì nhớ là đã báo.
      const { handled } = await store.getUrgentMemory();
      for (const p of report.pages || []) {
        linkUrgent(p);
        applyHandled(p, handled);
      }
      report.telegram = await jobs.sendToTelegram(report, settings);
      await store.saveReport(report);
      return json(res, 200, report.telegram);
    }
    if (route === "POST /api/claude/login/start") {
      try {
        return json(res, 200, { ok: true, url: await claudeLogin.start() });
      } catch (e) {
        return json(res, 200, { ok: false, error: e.message });
      }
    }
    if (route === "POST /api/claude/login/finish") {
      const body = await readBody(req);
      try {
        const token = await claudeLogin.finish(body.code);
        await store.saveSettings({ claudeToken: token });
        return json(res, 200, { ok: true });
      } catch (e) {
        return json(res, 200, { ok: false, error: e.message });
      }
    }
    if (route === "POST /api/claude/test") {
      const settings = await store.getSettings();
      try {
        const { data } = await runClaude({ prompt: "Chỉ trả lời đúng một từ: OK", token: settings.claudeToken, model: settings.claudeModel, bin: claudeBin, timeoutMs: 120_000 });
        return json(res, 200, { ok: true, reply: String(data).slice(0, 200) });
      } catch (e) {
        return json(res, 200, { ok: false, error: e.message });
      }
    }
    return json(res, 404, { error: "Không tìm thấy" });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (!res.headersSent) json(res, e.status || 500, { error: e.message || "Lỗi máy chủ" });
      else res.end();
    });
  });
  server.on("close", () => {
    scheduler.stop();
    bot.dung();
    claudeLogin.cancel();
  });
  return { server, store, jobs, scheduler, bot };
}
