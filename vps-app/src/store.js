// Lưu cài đặt, trạng thái và báo cáo dạng file JSON trong thư mục dữ liệu (không cần database).

import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { urgentKey } from "./urgent.js";

export const DEFAULT_SETTINGS = {
  pancakeUserToken: "",
  claudeToken: "",
  claudeToken2: "", // mã tài khoản Claude thứ 2 (APP TỔNG › Cài đặt › Claude): mã 1 hết hạn mức thì tự dùng
  claudeModel: "opus", // rỗng = model mặc định của gói Claude
  pages: [], // [{ id, name, platform, pageAccessToken, enabled, tokenError }]
  autoEnabled: true, // công tắc "Tự động gửi báo cáo"
  schedules: [{ time: "08:00", range: "yesterday" }], // mỗi dòng: lúc HH:MM gửi số "today" | "yesterday"
  includeComments: false,
  maxConversationsPerPage: 150,
  businessContext: "",
  doneTag: "ĐÃ XỬ LÝ TELE", // hội thoại gắn thẻ này trên Pancake = đã xử lý (trống = tắt)
  telegramToken: "",
  telegramChatId: "",
  telegramEnabled: false,
  telegramOnManual: false, // gửi cả khi bấm "Tổng hợp ngay", không chỉ khi chạy theo giờ
};

const MAX_REPORTS = 60;
const DAY = 24 * 3600 * 1000;
// Khách cần gọi ngay (urgent.json): seen = lần gần nhất mỗi hội thoại được báo, handled = đánh dấu "Đã xử lý".
const SEEN_KEEP_MS = 8 * DAY; // đủ cho báo cáo "7 ngày qua"
const HANDLED_KEEP_MS = 30 * DAY; // đủ cho mọi báo cáo còn giữ (60 báo cáo)
const MAX_HANDLED = 5000;

export async function createStore(dataDir) {
  const reportsDir = path.join(dataDir, "reports");
  await mkdir(reportsDir, { recursive: true, mode: 0o700 });
  const file = (name) => path.join(dataDir, name);

  async function readJson(p, fallback) {
    try {
      return JSON.parse(await readFile(p, "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return fallback;
      throw e;
    }
  }

  // Ghi ra file tạm rồi đổi tên để file không bao giờ bị ghi dở. Mọi lần ghi đi qua một hàng đợi.
  let queue = Promise.resolve();
  function serial(fn) {
    const next = queue.catch(() => {}).then(fn);
    queue = next;
    return next;
  }
  // urgent.json chỉ là trí nhớ phụ: hỏng (ghi dở, sửa tay sai) thì coi như trống, không làm hỏng báo cáo / trang xem.
  // Lần ghi sau thay file hỏng bằng file mới.
  async function readUrgent() {
    try {
      const m = await readJson(file("urgent.json"), {});
      return m && typeof m === "object" && !Array.isArray(m) ? m : {};
    } catch (e) {
      console.error("urgent.json hỏng, coi như trống:", e.message);
      return {};
    }
  }
  function rememberIn(section, entries, nowMs) {
    return serial(async () => {
      const m = await readUrgent();
      const map = m[section] || {};
      for (const { key, ...e } of entries) if (!map[key] || map[key].at <= e.at) map[key] = e;
      for (const [k, e] of Object.entries(map)) if (!(e.at >= nowMs - SEEN_KEEP_MS)) delete map[k];
      await writeJson(file("urgent.json"), { ...m, [section]: map });
    });
  }
  async function writeJson(p, data) {
    const tmp = `${p}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
    await rename(tmp, p);
  }

  return {
    dataDir,   // chatbot: hoi-thoai/ (hoc.js), bot-kich-ban.json (kich-ban.js) nằm cạnh các file khác
    async getSettings() {
      return { ...DEFAULT_SETTINGS, ...(await readJson(file("settings.json"), {})) };
    },
    saveSettings(patch) {
      return serial(async () => {
        const next = { ...DEFAULT_SETTINGS, ...(await readJson(file("settings.json"), {})), ...patch };
        await writeJson(file("settings.json"), next);
        return next;
      });
    },

    async getState() {
      return readJson(file("state.json"), {});
    },
    setState(patch) {
      return serial(async () => {
        const next = { ...(await readJson(file("state.json"), {})), ...patch };
        await writeJson(file("state.json"), next);
        return next;
      });
    },

    // Mục lục báo cáo giữ thông tin tóm tắt để trang chủ không phải đọc từng file báo cáo.
    saveReport(report) {
      return serial(async () => {
        await writeJson(path.join(reportsDir, `${report.id}.json`), report);
        const index = (await readJson(file("reports.json"), [])).filter((r) => r.id !== report.id);
        index.unshift({ id: report.id, createdAt: report.createdAt, periodLabel: report.periodLabel, sinceMs: report.sinceMs, untilMs: report.untilMs, status: report.status, trigger: report.trigger, totals: report.totals });
        index.sort((a, b) => b.createdAt - a.createdAt);
        for (const old of index.splice(MAX_REPORTS)) await rm(path.join(reportsDir, `${old.id}.json`), { force: true });
        await writeJson(file("reports.json"), index);
      });
    },
    // Mục lục cũ (trước khi ghi khoảng thời gian) → điền bù 1 lần từ file từng báo cáo (trang chủ gom báo cáo theo ngày).
    async listReports() {
      const index = await readJson(file("reports.json"), []);
      if (!index.some((r) => r.untilMs === undefined)) return index;
      return serial(async () => {
        const fresh = await readJson(file("reports.json"), []);
        for (const r of fresh) {
          if (r.untilMs !== undefined) continue;
          const full = await readJson(path.join(reportsDir, `${r.id}.json`), null);
          r.sinceMs = full?.sinceMs ?? null;
          r.untilMs = full?.untilMs ?? null;
        }
        await writeJson(file("reports.json"), fresh);
        return fresh;
      });
    },
    // Mục lục y như trên đĩa, KHÔNG điền bù / ghi gì (Bộ não của APP TỔNG chỉ được đọc).
    async reportIndex() {
      return readJson(file("reports.json"), []);
    },
    async getReport(id) {
      if (!/^\d+$/.test(String(id))) return null;
      return readJson(path.join(reportsDir, `${id}.json`), null);
    },

    // Trí nhớ "Khách cần gọi ngay" qua các lượt (file chưa có — dữ liệu cũ → trống):
    //   seen:  { "page|c_id": { at, lastCustomerAt, lastStaffAt, reportId } } — lần gần nhất lên tin Telegram;
    //   shown: cùng dạng — lần gần nhất nằm trong danh sách gọi (chưa xử lý) của một báo cáo (mốc cho việc tự xử lý);
    //   handled: { "page|c_id": { at, by, lastCustomerAt, pageId, conversationId } } — bấm "Đã xử lý".
    //   (handled dạng { reopen: true, at, by, lastCustomerAt, lastStaffAt } = bấm "Vẫn cần gọi" ở mục tự xử lý)
    async getUrgentMemory() {
      const m = await readUrgent();
      return { seen: m.seen || {}, shown: m.shown || {}, handled: m.handled || {} };
    },
    // Ghi nhớ các mục vừa lên tin Telegram; lần báo cũ hơn bản đang nhớ (gửi lại báo cáo cũ) không đè bản mới.
    rememberUrgent(entries, nowMs = Date.now()) {
      return rememberIn("seen", entries, nowMs);
    },
    // Ghi nhớ các mục nằm trong danh sách gọi của báo cáo vừa chạy xong.
    rememberShown(entries, nowMs = Date.now()) {
      return rememberIn("shown", entries, nowMs);
    },
    // Bấm / bỏ "Đã xử lý" cho một hội thoại. Trả về đánh dấu mới (bỏ đánh dấu → null).
    // lastCustomerAt: giờ tin cuối của khách trong mục được bấm (khách nhắn sau mốc này thì lượt sau báo lại).
    // reopen: bấm "Vẫn cần gọi" ở mục tự xử lý (kèm lastStaffAt) → bỏ tự xử lý tới khi có diễn biến mới.
    setUrgentHandled({ pageId, conversationId, done, reopen = false, by = "", at = Date.now(), lastCustomerAt = null, lastStaffAt = null }) {
      return serial(async () => {
        const m = await readUrgent();
        const handled = m.handled || {};
        const key = urgentKey(pageId, conversationId);
        const entry = reopen
          ? { reopen: true, at, by, lastCustomerAt, lastStaffAt, pageId, conversationId }
          : done ? { at, by, lastCustomerAt, pageId, conversationId } : null;
        if (entry) handled[key] = entry;
        else delete handled[key];
        const keep = Object.entries(handled).filter(([, e]) => e.at >= at - HANDLED_KEEP_MS).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_HANDLED);
        await writeJson(file("urgent.json"), { ...m, handled: Object.fromEntries(keep) });
        return entry;
      });
    },

    // Khoá bí mật ký cookie đăng nhập, tạo một lần và giữ nguyên qua các lần khởi động lại.
    async getSecret() {
      return serial(async () => {
        const p = file("secret");
        try {
          return (await readFile(p, "utf8")).trim();
        } catch (e) {
          if (e.code !== "ENOENT") throw e;
          const secret = randomBytes(32).toString("hex");
          await writeFile(p, secret, { mode: 0o600 });
          return secret;
        }
      });
    },
  };
}
