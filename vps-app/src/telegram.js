// Gửi báo cáo vào nhóm Telegram qua Bot API (bot tạo bằng @BotFather, thêm vào nhóm).
// Tin nhắn dùng định dạng HTML của Telegram; mọi nội dung đều được escape trước khi chèn.

import { freshUrgent, urgentCounts } from "./urgent.js";

const API = "https://api.telegram.org";
const MAX_LEN = 4000; // Telegram giới hạn 4096 ký tự mỗi tin
// Telegram cho bot gửi tối đa ~20 tin/phút vào một nhóm.
const DEFAULT_GAP_MS = 3100;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cut = (s, n) => {
  const t = String(s ?? "");
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const pancakeLink = (pageId, conversationId) => `https://pancake.vn/${encodeURIComponent(pageId)}?c_id=${encodeURIComponent(conversationId)}`;


// Telegram tính giới hạn theo chữ hiển thị (không tính thẻ HTML và đường link ẩn).
const visibleLen = (html) => html.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt);/g, "x").length;

const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");
// Không có mess thì không tính được tỷ lệ: chỉ ghi số đã thu.
const saleText = (u) => (u.uniqueInbox ? `${u.phones} số/${u.uniqueInbox} mess (${pct(u.phones, u.uniqueInbox)})` : `${u.phones} số (không có mess mới)`);
const leadsText = (l) => (l.newInbox ? `${l.uniquePhones}/${l.newInbox} (${pct(l.uniquePhones, l.newInbox)})` : `${l.uniquePhones} số, không có mess mới`);
// 2 tỷ lệ (anh 18/11): KHÁCH MỚI = số mới / mess mới · CẢ MỚI + CŨ = số xin được (mới + cũ) / (mess mới + khách cũ quay lại nhắn)
export const soMoi = (l) => (l?.uniqueNew ?? l?.uniquePhones ?? 0);
export const messMoiCu = (l) => (l?.newInbox || 0) + (l?.oldInteractive || 0);
// Tỷ lệ xin số ĐẾM THEO HỘI THOẠI (cùng 1 tập): khách mới moiCoSo/moi · cả mới + cũ coSo/khach. Báo cáo cũ (chưa có) → cách cũ.
export const coTyLeHt = (ps) => ps && ps.khach != null;
export const tyLeHt = (ps) => `mới ${ps.moiCoSo}/${ps.moi} (${pct(ps.moiCoSo, ps.moi)}) · mới + cũ ${ps.coSo}/${ps.khach} (${pct(ps.coSo, ps.khach)})`;
const haiTyLe = (l, ps) => (coTyLeHt(ps) ? (ps.khach ? tyLeHt(ps) : 'không có khách nhắn')
  : l.newInbox ? `mới ${soMoi(l)}/${l.newInbox} (${pct(soMoi(l), l.newInbox)}) · mới + cũ ${l.uniquePhones}/${messMoiCu(l)} (${pct(l.uniquePhones, messMoiCu(l))})`
  : `${l.uniquePhones} số, không có mess mới`);

// Tin Telegram NGẮN (anh yêu cầu 04/11/2026): chỉ TỶ LỆ + KHÁCH CẦN XỬ LÝ. Chi tiết (việc cần làm, nhận xét nhân viên,
// khách hỏi gì, chốt đơn bị lỡ, khách chờ trả lời lâu...) xem trong app. Page không có tin mới thì không nhắc tới.
// 05/11: ghi ĐỦ mọi page có tin, mỗi page chỉ "tên: số/mess (%)"; luôn cố gói vừa 1 tin,
// còn chỗ thì hiện thêm khách cần gọi ngay cho tới gần đủ 4000 ký tự.
const MAX_STAFF_LINES = 10;
const MAX_URGENT = 10;
// Dài quá 1 tin thì rút gọn dần (tên page, mô tả khách gấp, bớt khách gấp) — không bao giờ bỏ page.
const FIT_LEVELS = [
  { pageName: 40, urgent: MAX_URGENT, vanDe: 80 },
  { pageName: 28, urgent: MAX_URGENT, vanDe: 50 },
  { pageName: 22, urgent: 5, vanDe: 50 },
  { pageName: 16, urgent: 5, vanDe: 35 },
];

export const formatReport = (report) => buildReport(report).messages;

// Bot xin số của 1 page = mọi số không do nhân viên lấy (bot xin được + khách cho sẵn, cả ở bình luận) = số của page − số tính cho
// nhân viên, theo thống kê Pancake; trên mess mới như dòng Số/mess. (Đếm theo tin nhắn chỉ đọc được tối đa 150 hội thoại/page,
// không có bình luận nên thấp hơn thật — đã so 05/11: 4 page, Pancake 18 số − 6 nhân viên = 12, đếm tin cũng ra 12.)
export const botPhones = (p) => Math.max(0, (p.leads?.uniquePhones || 0) - (p.sales || []).reduce((n, u) => n + (u.phones || 0), 0));

// Các con số của 1 báo cáo: tin Telegram và Bộ não của APP TỔNG (src/bo-nao.js) dùng chung → không tính lệch nhau.
export function reportNumbers(report) {
  const pages = report.pages || [];
  const active = pages.filter((p) => p.stats.conversations > 0 || p.error);
  const sum = (fn) => active.reduce((total, p) => total + fn(p), 0);
  const conversations = sum((p) => p.stats.conversations);
  // Chỉ báo khách MỚI: khách đã báo ở lượt trước mà chưa nhắn thêm, hoặc đã được bấm "Đã xử lý", chỉ ghi số.
  const counts = urgentCounts(active);
  const waitingCount = sum((p) => p.unanswered.length);
  const leads = { newInbox: sum((p) => p.leads?.newInbox || 0), uniquePhones: sum((p) => p.leads?.uniquePhones || 0),
    uniqueNew: sum((p) => soMoi(p.leads)), oldInteractive: sum((p) => p.leads?.oldInteractive || 0) };
  // tỷ lệ xin số theo hội thoại, cộng mọi page có số liệu mới (null = báo cáo cũ)
  const coHt = active.filter((p) => coTyLeHt(p.phoneSources));
  const ht = coHt.length ? ['khach', 'coSo', 'moi', 'moiCoSo'].reduce((o, k) => ({ ...o, [k]: coHt.reduce((s, p) => s + (p.phoneSources[k] || 0), 0) }), {}) : null;

  // Tỷ lệ từng nhân viên, cộng dồn mọi page (tên Pancake có thể mã hoá dấu khác nhau → chuẩn hoá NFC)
  const staff = new Map();
  for (const p of active) {
    for (const u of p.sales || []) {
      const name = String(u.name).normalize("NFC").trim();
      if (/^public api$/i.test(name)) continue;   // tin bot chat tự làm gửi qua API Pancake — không phải nhân viên
      const s = staff.get(name) || { name, phones: 0, uniqueInbox: 0 };
      s.phones += u.phones || 0;
      s.uniqueInbox += u.uniqueInbox || 0;
      staff.set(name, s);
    }
  }
  const staffList = [...staff.values()].sort((a, b) => b.uniqueInbox - a.uniqueInbox);

  const withLeads = active.filter((p) => p.leads);
  const botGot = withLeads.reduce((t, p) => t + botPhones(p), 0);
  return { ht, active, conversations, counts, waitingCount, leads, staffList, withLeads, botGot };
}

// messages: các tin sẽ gửi; listed: khách cần gọi THỰC SỰ có tên trong tin ([{ p, u }]) — chỉ những khách này
// được ghi là "đã báo" sau khi gửi được (khách mới không lọt vào tin vì hết chỗ vẫn là khách mới ở lượt sau).
export function buildReport(report) {
  const { active, conversations, counts, waitingCount, leads, staffList, withLeads, botGot, ht } = reportNumbers(report);
  const urgentCount = counts.fresh;
  const urgentMore = [counts.reported ? `+${counts.reported} đã báo trước` : null, counts.handled ? `${counts.handled} đã xử lý` : null].filter(Boolean).join(", ");

  const head = [
    `📊 <b>BÁO CÁO SALE · ${esc(report.periodLabel)}</b>`,
    report.noClaude ? "<i>Chưa kết nối Claude nên chỉ có số liệu.</i>" : null,
    active.length
      ? [`📞 Số xin được: <b>${leads.uniquePhones}</b> (khách mới + cũ)`,
        ht?.khach ? `📈 Tỷ lệ xin số (theo hội thoại): khách mới <b>${ht.moiCoSo}/${ht.moi} (${pct(ht.moiCoSo, ht.moi)})</b> · cả mới + cũ <b>${ht.coSo}/${ht.khach} (${pct(ht.coSo, ht.khach)})</b>`
          : leads.newInbox ? `📈 Tỷ lệ khách mới: <b>${soMoi(leads)}/${leads.newInbox} (${pct(soMoi(leads), leads.newInbox)})</b> · cả mới + cũ: <b>${leads.uniquePhones}/${messMoiCu(leads)} (${pct(leads.uniquePhones, messMoiCu(leads))})</b>` : null,
        `💬 ${conversations} hội thoại · 🔴 ${urgentCount} cần gọi gấp${urgentMore ? ` (${urgentMore})` : ""} · ⏳ ${waitingCount} chưa trả lời`].filter(Boolean).join("\n")
      : "Không có page nào có tin nhắn mới.",
  ].filter(Boolean).join("\n");

  // Tỷ lệ từng page (nhiều mess trước), mỗi page 1 dòng
  const byMess = [...active].sort((a, b) => (b.leads?.newInbox || 0) - (a.leads?.newInbox || 0) || b.stats.conversations - a.stats.conversations);

  // Bot xin số (botPhones): bot xin được + khách cho sẵn, trên mess mới như dòng Số/mess
  const sourceLines = withLeads.length && leads.newInbox
    ? `🤖 <b>Bot xin số:</b> ${botGot} số/${leads.newInbox} mess (${pct(botGot, leads.newInbox)}) · ${pct(botGot, leads.uniquePhones)} tổng số`
    : null;

  // Khách cần gọi ngay: lấy lần lượt từng page (page nhiều khách gấp trước) để không page nào chiếm hết chỗ
  const queues = active.map((p) => freshUrgent(p).map((u) => ({ p, u }))).filter((q) => q.length).sort((a, b) => b.length - a.length);
  const urgent = [];
  for (let i = 0; queues.some((q) => q[i]); i++) for (const q of queues) if (q[i]) urgent.push(q[i]);
  const link = ({ p, u }) => {
    const conversationId = u.conversationId || p.threads.find((x) => x.ref === u.ref)?.conversationId;
    return conversationId ? `<a href="${pancakeLink(p.id, conversationId)}">${esc(u.ref)}</a>` : esc(u.ref);
  };
  const goc = String(process.env.PORTAL_PUBLIC_URL || "").replace(/\/+$/, "");

  const build = (fit) => {
    const sections = [head];
    // Bot xin số → nhân viên → page (anh yêu cầu 05/11)
    if (sourceLines) sections.push(sourceLines);
    if (staffList.length) {
      sections.push(["<b>Tỷ lệ theo nhân viên</b>", ...staffList.slice(0, MAX_STAFF_LINES).map((u) => `• ${esc(cut(u.name, 24))}: ${saleText(u)}`)].join("\n"));
    }
    if (byMess.length) {
      sections.push(["<b>Tỷ lệ xin số theo page</b> (hội thoại có số / hội thoại: khách mới · cả mới + cũ)", ...byMess.map((p) =>
        `• ${esc(cut(p.name, fit.pageName))}: ${p.leads || coTyLeHt(p.phoneSources) ? haiTyLe(p.leads || {}, p.phoneSources) : `${p.stats.conversations} hội thoại`}${p.error ? " · ⚠️ lỗi đọc page" : ""}`)].join("\n"));
    }
    // Tin gọn (anh 16/11): chỉ số khách cần gọi, danh sách đầy đủ xem trong app (link dưới)
    if (urgentCount) sections.push(`🔴 <b>Khách cần gọi ngay:</b> ${urgentCount} khách — danh sách trong app`);
    if (goc && active.length) sections.push(`👉 Xem đầy đủ trong app: ${goc}/m/sale`);
    return sections;
  };

  // Gói vừa 1 tin (rút gọn dần nếu cần). Vừa ngay mức đầy đủ thì hiện thêm khách gấp tới khi gần đủ 4000 ký tự.
  const fits = (fit) => visibleLen(build(fit).join("\n\n")) <= MAX_LEN;
  for (const [i, fit] of FIT_LEVELS.entries()) {
    if (!fits(fit)) continue;
    let best = fit;
    if (i === 0) for (let n = fit.urgent + 1; n <= urgent.length && fits({ ...fit, urgent: n }); n++) best = { ...fit, urgent: n };
    return { messages: [build(best).join("\n\n")], listed: urgent };
  }

  // Quá nhiều page, rút gọn hết vẫn không vừa → đành chia tin, không cắt giữa một mục;
  // riêng một mục tự nó quá dài thì chia theo dòng.
  const parts = build(FIT_LEVELS[0]).flatMap((s) => {
    if (visibleLen(s) <= MAX_LEN) return [s];
    const out = [];
    let cur = "";
    for (const line of s.split("\n")) {
      if (cur && visibleLen(`${cur}\n${line}`) > MAX_LEN) { out.push(cur); cur = line; } else cur = cur ? `${cur}\n${line}` : line;
    }
    return [...out, cur];
  });
  const messages = [];
  let current = "";
  for (const s of parts) {
    const next = current ? `${current}\n\n${s}` : s;
    if (current && visibleLen(next) > MAX_LEN) {
      messages.push(current);
      current = s;
    } else {
      current = next;
    }
  }
  messages.push(current);
  return { messages, listed: urgent };
}

export class TelegramError extends Error {
  constructor(message, parameters) {
    super(message);
    this.name = "TelegramError";
    this.parameters = parameters || {};
  }
}

function describe(status, data) {
  const text = String(data?.description || "");
  if (status === 401 || status === 404) return "Mã bot Telegram không đúng. Kiểm tra lại mã lấy từ @BotFather.";
  if (/chat not found/i.test(text)) return "Không tìm thấy nơi nhận trên Telegram. Gửi cá nhân: mở bot và bấm Start. Gửi nhóm: thêm bot vào nhóm. Rồi bấm Tìm nơi nhận lại.";
  if (/blocked by the user/i.test(text)) return "Anh đã chặn bot trên Telegram. Mở bot, bấm Bỏ chặn/Start rồi thử lại.";
  if (/kicked|not a member|bot is not a member|have no rights|not enough rights/i.test(text)) {
    return "Bot chưa ở trong nhóm, đã bị xoá khỏi nhóm hoặc không có quyền gửi tin.";
  }
  if (/terminated by other getUpdates|webhook/i.test(text)) return "Bot đang được dùng ở nơi khác (webhook). Hãy tạo bot riêng cho app này.";
  return `Telegram báo lỗi: ${text || `HTTP ${status}`}`;
}

export function createTelegram({ token, fetchImpl = fetch, gapMs = DEFAULT_GAP_MS }) {
  if (!token) throw new TelegramError("Chưa nhập mã bot Telegram.");

  async function call(method, body = {}) {
    // APP TỔNG — bản chạy thử trên máy: không gửi tin (vẫn cho tìm nhóm/kiểm tra bot)
    if (process.env.APP_TONG_LOCAL === "1" && method === "sendMessage") {
      throw new TelegramError("Bản chạy thử trên máy (APP TỔNG) không gửi Telegram.");
    }
    // Mạng chập (lỗi "fetch failed": không tới được Telegram) → đợi rồi thử lại tối đa 3 lần (3 s, 10 s, 30 s) thay vì bỏ cả tin
    // (anh 01/12: tin SALE 13:00 bị mất vì "fetch failed"). Lỗi Telegram trả về (sai mã, bị chặn…) vẫn báo ngay như cũ.
    const choMang = Number(process.env.TELEGRAM_RETRY_MS ?? 1000);
    let loiMang = 0;
    for (let attempt = 0; attempt < 4; attempt++) {
      let res;
      try {
        res = await fetchImpl(`${API}/bot${token}/${method}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      } catch (e) {
        if (loiMang >= 3) throw e;
        await sleep([3, 10, 30][loiMang++] * choMang);
        attempt--;   // lần thử vì mạng không tính vào lượt chờ giới hạn tốc độ
        continue;
      }
      const data = await res.json().catch(() => ({}));
      if (data.ok) return data.result;
      if (res.status === 429 && data.parameters?.retry_after) {
        await sleep(data.parameters.retry_after * 1000 + 250);
        continue;
      }
      throw new TelegramError(describe(res.status, data), data.parameters);
    }
    throw new TelegramError("Telegram đang giới hạn tốc độ gửi, lần sau sẽ thử lại.");
  }

  // Gửi một tin; nếu nhóm đã được nâng cấp thành supergroup thì gửi sang ID mới và trả ID đó về.
  async function sendText(chatId, text) {
    const send = (id) => call("sendMessage", { chat_id: id, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } });
    try {
      await send(chatId);
      return String(chatId);
    } catch (e) {
      const moved = e instanceof TelegramError && e.parameters.migrate_to_chat_id;
      if (!moved) throw e;
      await send(moved);
      return String(moved);
    }
  }

  return {
    // Các nhóm/cuộc trò chuyện bot đã thấy gần đây (sau khi được thêm vào nhóm hoặc có người nhắn).
    async listChats() {
      const updates = await call("getUpdates", { allowed_updates: ["message", "my_chat_member", "channel_post"] });
      const chats = new Map();
      for (const u of updates) {
        const chat = u.message?.chat || u.my_chat_member?.chat || u.channel_post?.chat;
        if (!chat) continue;
        const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || String(chat.id);
        chats.set(String(chat.id), { id: String(chat.id), title, type: chat.type });
      }
      return [...chats.values()];
    },
    sendText,
    // Gửi hết các tin (lỗi giữa chừng → ném lỗi, coi như chưa báo ai). listed: khách cần gọi có tên trong tin.
    async sendReport(chatId, report) {
      const { messages, listed } = buildReport(report);
      let target = String(chatId);
      for (const [i, text] of messages.entries()) {
        if (i > 0) await sleep(gapMs);
        target = await sendText(target, text);
      }
      return { count: messages.length, chatId: target, listed };
    },
  };
}
