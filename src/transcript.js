// Chuyển dữ liệu thô của Pancake thành bản ghi hội thoại gọn để gửi cho Claude,
// đồng thời tự tính các hội thoại khách nhắn mà shop chưa trả lời.

import { parsePancakeTime } from "./pancake.js";

const MAX_CHARS_PER_MESSAGE = 600;
const CONTEXT_MESSAGES_BEFORE = 3;
const TIME_ZONE = "Asia/Ho_Chi_Minh";

const timeFmt = new Intl.DateTimeFormat("vi-VN", {
  timeZone: TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatTime(ms) {
  return ms ? timeFmt.format(new Date(ms)) : "";
}

export function maskPhones(text) {
  return text
    .replace(/(?:\+?84|0)(?:[\s.-]?\d){8,10}\b/g, "[SĐT]")
    // Số di động Mông Cổ: 8 chữ số bắt đầu bằng 6-9, có thể kèm mã +976.
    .replace(/(?:\+?976[\s.-]?)?\b[6-9]\d{3}[\s.-]?\d{4}\b/g, "[SĐT]");
}

function stripHtml(html) {
  return String(html)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

const ATTACHMENT_LABELS = { photo: "[Ảnh]", video: "[Video]", sticker: "[Sticker]", audio: "[Ghi âm]", file: "[Tệp]" };

function messageText(msg, maxChars = MAX_CHARS_PER_MESSAGE) {
  const parts = [];
  const text = msg.original_message ? String(msg.original_message).trim() : stripHtml(msg.message || "");
  if (text) parts.push(text);
  for (const att of msg.attachments || []) {
    if (att.type === "system_message") continue;
    if (att.type === "template") parts.push(`[Mẫu tin${att.title ? `: ${att.title}` : ""}]`);
    else parts.push(ATTACHMENT_LABELS[att.type] || "[Đính kèm]");
  }
  let out = parts.join(" ").replace(/\s+\n/g, "\n").trim();
  if (out.length > maxChars) out = `${out.slice(0, maxChars)}…`;
  return maskPhones(out);
}

function isSystemOnly(msg) {
  const atts = msg.attachments || [];
  const hasText = Boolean((msg.original_message || stripHtml(msg.message || "")).trim());
  return !hasText && atts.length > 0 && atts.every((a) => a.type === "system_message");
}

export function isFromShop(msg, pageIds) {
  const from = msg.from || {};
  return Boolean(
    pageIds.has(String(from.id)) || from.admin_id || from.uid || from.ai_generated || from.is_automated,
  );
}

// Tin do bot/tự động gửi (Botcake, AI, kịch bản tự động): không tính là nhân viên trả lời.
export function isBotMessage(msg) {
  const from = msg.from || {};
  return Boolean(from.ai_generated || from.is_automated || /bot|^pos$|^public api$/i.test(String(from.admin_name || "").trim()));
}

// Tin khách có số điện thoại: 8–12 chữ số (cho phép cách / gạch / chấm giữa các nhóm), vd 99001234, 077 123 4567, +976 9900-1234.
// Đúng 8 chữ số thì phải bắt đầu 5–9 (số di động Mông Cổ) để khỏi nhầm ngày (20261104) hay tiền (15000000).
const PHONE_RE = /\+?\d[\d\s.-]{6,16}\d/g;
const isPhoneDigits = (d) => (d.length === 8 && /^[5-9]/.test(d)) || (d.length > 8 && d.length <= 12);
// Các đoạn trông như số điện thoại trong chữ (giữ nguyên cách viết)
function phoneMatches(text) {
  return [...String(text || "").matchAll(PHONE_RE)].map((m) => m[0]).filter((s) => isPhoneDigits(s.replace(/\D/g, "")));
}
export function hasPhone(text) {
  return phoneMatches(text).length > 0;
}
// Che số chắc hơn maskPhones: thêm mọi dạng hasPhone nhận là số (vd số Mông Cổ đầu 5, số có gạch / chấm giữa các nhóm).
export function maskAllPhones(text) {
  return maskPhones(String(text || "")).replace(PHONE_RE, (s) => (isPhoneDigits(s.replace(/\D/g, "")) ? "[SĐT]" : s));
}

// Tin có số: Pancake tự đánh dấu (has_phone / phone_info, khớp thống kê số của Pancake); tin không có trường này thì dò theo dạng số.
function messageHasPhone(m) {
  if ("has_phone" in m || "phone_info" in m) return Boolean(m.has_phone || (Array.isArray(m.phone_info) && m.phone_info.length));
  return hasPhone(m.original_message || stripHtml(m.message || ""));
}
// Các số khách gửi trong 1 tin (chuỗi gốc): Pancake tách sẵn ở phone_info; không có thì dò theo dạng số như hasPhone.
function phonesIn(m) {
  const listed = (Array.isArray(m.phone_info) ? m.phone_info : [])
    .map((p) => String(p?.phone_number ?? p?.phone ?? ""))
    .filter((s) => s.replace(/\D/g, "").length >= 6);
  return listed.length ? listed : phoneMatches(m.original_message || stripHtml(m.message || ""));
}

// Nhân viên thật nhắn qua Pancake (có mã người dùng). Bot (Botcake, AI...) và tin page tự gửi không gắn người
// (kịch bản, chào tự động) không phải nhân viên.
function isStaffMessage(m, pageIds) {
  const from = m.from || {};
  return isFromShop(m, pageIds) && !isBotMessage(m) && Boolean(from.uid || from.admin_id);
}

// Ai lấy được số của khách trong kỳ (tin đầu tiên trong kỳ khách gửi số):
//   "self"  khách cho sẵn số — trước đó shop chưa nhắn gì;  "bot" — trước đó chỉ bot / tin tự động;  "staff" — nhân viên đã nhắn trước.
// botFirst: bot nhắn trước nhân viên (và trước khi khách cho số).
// Khách đã gửi số từ trước kỳ thì không tính (không phải số mới).
function phoneSource(ordered, firstNew, endIdx, pageIds) {
  if (firstNew === -1 || firstNew >= endIdx) return null;
  let shopBefore = false;
  let staffBefore = false;
  let botFirst = false;
  for (let i = 0; i < endIdx; i++) {
    const { m } = ordered[i];
    if (isFromShop(m, pageIds)) {
      if (isStaffMessage(m, pageIds)) staffBefore = true;
      else if (!staffBefore) botFirst = true;
      shopBefore = true;
    } else if (messageHasPhone(m)) {
      if (i < firstNew) return { botFirst, got: null, truoc: true };   // khách đã để số TRƯỚC kỳ → không tính vào tỷ lệ xin số kỳ này
      // idx: vị trí tin khách cho số trong ordered (lưu hội thoại để học ghi "tin thứ mấy")
      return { botFirst, got: !shopBefore ? "self" : staffBefore ? "staff" : "bot", idx: i };
    }
  }
  return { botFirst, got: null };
}

// Cộng nguồn số của các hội thoại một page: { conversations, self, bot, botFirst, staff } + TỶ LỆ XIN SỐ ĐẾM THEO HỘI THOẠI (anh 20/11:
// tỷ lệ cũ lấy số POS / mess Pancake — 2 tập khác nhau nên ra 85% vô lý). Cùng 1 tập hội thoại có khách nhắn trong kỳ:
//   khach = hội thoại khách nhắn trong kỳ (bỏ khách đã để số trước kỳ) · coSo = trong đó khách để số trong kỳ
//   moi = hội thoại BẮT ĐẦU trong kỳ (khách mới) · moiCoSo = trong đó khách để số
export function phoneSourceStats(threads) {
  const out = { conversations: threads.length, self: 0, bot: 0, botFirst: 0, staff: 0, khach: 0, coSo: 0, moi: 0, moiCoSo: 0 };
  for (const t of threads) {
    const nhan = (t.customerMessageCount || 0) > 0 && !t.phoneSource?.truoc;
    if (nhan) { out.khach++; if (t.moi) out.moi++; }
    if (!t.phoneSource) continue;
    if (t.phoneSource.botFirst) out.botFirst++;
    if (t.phoneSource.got) { out[t.phoneSource.got]++; out.coSo++; if (t.moi) out.moiCoSo++; }
  }
  return out;
}

// Đo thời gian nhân viên (người thật) trả lời: mỗi lượt khách nhắn (các tin liên tiếp của khách) trong kỳ
// tính từ tin đầu tiên của lượt đến tin trả lời đầu tiên của nhân viên. Bot trả lời trước thì vẫn chờ nhân viên.
function measureReplies(ordered, firstNew, endIdx, pageIds) {
  const turns = [];
  let i = firstNew === -1 ? ordered.length : firstNew;
  // Chỉ tính lượt khách bắt đầu trong kỳ; tin trả lời thì tìm cả sau kỳ (để đo đúng thời gian chờ).
  while (i < endIdx) {
    if (isFromShop(ordered[i].m, pageIds)) {
      i++;
      continue;
    }
    const start = ordered[i].t;
    let k = i;
    let bot = false;
    while (k < ordered.length && !(isFromShop(ordered[k].m, pageIds) && !isBotMessage(ordered[k].m))) {
      if (isFromShop(ordered[k].m, pageIds)) bot = true;
      k++;
    }
    if (k === ordered.length) {
      turns.push({ staff: null, minutes: null, bot });
      break;
    }
    const minutes = start !== null && ordered[k].t !== null ? Math.max(0, Math.round((ordered[k].t - start) / 60000)) : null;
    const staff = String(ordered[k].m.from?.admin_name || "").normalize("NFC").trim() || "Không rõ tên";
    turns.push({ staff, minutes, bot });
    i = k + 1;
  }
  return turns;
}

function senderLabel(msg, pageIds) {
  const from = msg.from || {};
  if (!isFromShop(msg, pageIds)) return "Khách";
  if (from.ai_generated) return "Shop (AI)";
  if (from.is_automated) return "Shop (tự động)";
  return from.admin_name ? `Shop (${from.admin_name})` : "Shop";
}

const TYPE_LABELS = { INBOX: "Tin nhắn", COMMENT: "Bình luận", LIVESTREAM: "Livestream" };

// Tên thẻ so không phân biệt hoa thường, dấu, khoảng trắng, dấu câu: "ĐÃ XỬ LÝ - TELE" = "đã xử lý tele".
export const normTag = (t) =>
  String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// conv: hội thoại từ API, messages: tin nhắn (mới -> cũ), sinceMs: mốc đầu kỳ tổng hợp.
// untilMs: hết kỳ (ví dụ 0h hôm nay khi chốt số hôm qua); tin sau mốc này không tính vào kỳ.
// Tin nhắn thật (bỏ tin đã xoá / chỉ có tin hệ thống), cũ → mới, kèm giờ (ms).
function orderMessages(messages) {
  return messages
    .filter((m) => !m.is_removed && !isSystemOnly(m))
    .map((m) => ({ m, t: parsePancakeTime(m.inserted_at) }))
    .sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
}

export function buildThread({ ref, page, conv, messages, sinceMs, untilMs = Infinity, nowMs }) {
  const pageIds = new Set([String(page.id), String(conv.page_id || "")]);
  const ordered = orderMessages(messages);

  const firstNew = ordered.findIndex(({ t }) => t !== null && t >= sinceMs);
  const afterEnd = ordered.findIndex(({ t }) => t !== null && t >= untilMs);
  const endIdx = afterEnd === -1 ? ordered.length : afterEnd;
  const inWindow = firstNew === -1 || firstNew >= endIdx ? [] : ordered.slice(firstNew, endIdx);
  const context = firstNew === -1 ? [] : ordered.slice(Math.max(0, firstNew - CONTEXT_MESSAGES_BEFORE), firstNew);

  const customerName = conv.from?.name || conv.customers?.[0]?.name || "Khách";
  const lines = [];
  if (context.length) {
    lines.push("(tin nhắn trước kỳ, để hiểu ngữ cảnh)");
    for (const { m, t } of context) lines.push(`[${formatTime(t)}] ${senderLabel(m, pageIds)}: ${messageText(m)}`);
    lines.push("(trong kỳ)");
  }
  for (const { m, t } of inWindow) lines.push(`[${formatTime(t)}] ${senderLabel(m, pageIds)}: ${messageText(m)}`);

  const customerMsgs = inWindow.filter(({ m }) => !isFromShop(m, pageIds));
  // Tin cuối của NHÂN VIÊN người thật trong kỳ (cùng cách phân biệt nhân viên / bot như thống kê "ai lấy được số"):
  // khách đã được báo mà sau đó nhân viên nhắn lại → app coi như đã xử lý.
  const lastStaff = inWindow.filter(({ m }) => isStaffMessage(m, pageIds)).at(-1);
  const last = ordered[ordered.length - 1];
  let unanswered = null;
  if (last && customerMsgs.length && !isFromShop(last.m, pageIds)) {
    // Gom các tin khách nhắn liên tiếp ở cuối để hiển thị câu hỏi đang chờ.
    const pending = [];
    for (let i = ordered.length - 1; i >= 0 && !isFromShop(ordered[i].m, pageIds); i--) pending.unshift(ordered[i]);
    unanswered = {
      ref,
      pageId: String(page.id),
      pageName: page.name,
      conversationId: String(conv.id),
      customer: customerName,
      since: pending[0].t,
      waitingMinutes: pending[0].t ? Math.round((nowMs - pending[0].t) / 60000) : null,
      lastText: pending.map(({ m }) => messageText(m)).join(" / ").slice(0, 300),
    };
  }

  const header = `### ${ref} | Page: ${page.name} | ${TYPE_LABELS[conv.type] || conv.type || "Hội thoại"} | Khách: ${customerName} | ${inWindow.length} tin trong kỳ`;
  const tagObjs = (conv.tags || []).filter((t) => t && typeof t === "object" && t.text);
  const tags = tagObjs.map((t) => t.text);
  // Giờ gắn gần nhất + người gắn của từng thẻ đang có, theo lịch sử thẻ của Pancake (tag_histories); không có lịch sử → không ghi.
  const tagAt = {};
  for (const t of tagObjs) {
    const adds = (Array.isArray(conv.tag_histories) ? conv.tag_histories : [])
      // cùng thẻ: theo mã thẻ khi có (2 bên cùng thiếu mã không tính là trùng), không thì theo tên đã chuẩn hoá
      .filter((x) => x?.payload?.action === "add" && (t.id != null ? x.payload.tag?.id === t.id : normTag(x.payload.tag?.text) === normTag(t.text)))
      .map((x) => ({ at: parsePancakeTime(x.inserted_at), by: String(x.payload.editor_name || "").normalize("NFC").trim() }))
      .filter((x) => x.at !== null)
      .sort((a, b) => b.at - a.at);
    if (adds.length) tagAt[t.text] = adds[0];
  }
  return {
    ref,
    pageId: String(page.id),
    pageName: page.name,
    conversationId: String(conv.id),
    type: conv.type || "",
    customer: customerName,
    tags,
    tagAt,
    messageCount: inWindow.length,
    customerMessageCount: customerMsgs.length,
    // Giờ tin cuối của khách mà lượt này đọc được (trong kỳ): lượt sau so với mốc này để biết khách có nhắn thêm không.
    lastCustomerAt: customerMsgs.at(-1)?.t ?? null,
    lastStaffAt: lastStaff?.t ?? null,
    lastStaffName: lastStaff ? String(lastStaff.m.from?.admin_name || "").normalize("NFC").trim() : "",
    unanswered,
    replies: measureReplies(ordered, firstNew, endIdx, pageIds),
    phoneSource: phoneSource(ordered, firstNew, endIdx, pageIds),
    // hội thoại BẮT ĐẦU trong kỳ (tin đầu tiên đọc được nằm trong kỳ) = khách mới
    moi: ordered.length > 0 && ordered[0].t !== null && ordered[0].t >= sinceMs,
    text: [header, tags.length ? `Thẻ: ${tags.join(", ")}` : null, ...lines].filter(Boolean).join("\n"),
  };
}

const GOT_BY = { self: "khach", bot: "bot", staff: "sale" };

// APP TỔNG — chatbot SALE: bản ghi 1 hội thoại để học. Mọi tin đọc được (không chỉ trong kỳ), nội dung ĐÃ CHE SỐ,
// giữ maxMessages tin gần nhất (tong_tin = số tin đọc được; tin_thu tính trên cả hội thoại, đếm từ 1).
// Kèm phones = số gốc khách gửi để bên gọi băm rồi bỏ đi — phones KHÔNG được ghi ra file.
export function learningThread({ page, conv, messages, maxMessages = 60, maxChars = 1000 }) {
  const pageIds = new Set([String(page.id), String(conv.page_id || "")]);
  const ordered = orderMessages(messages);
  const phones = [];
  const all = ordered.map(({ m, t }) => {
    const shop = isFromShop(m, pageIds);
    const ai = !shop ? "khach" : isStaffMessage(m, pageIds) ? "sale" : "bot";
    let text = maskAllPhones(messageText(m, Infinity));
    if (text.length > maxChars) text = `${text.slice(0, maxChars)}…`;
    const one = { ai, luc: t, noi_dung: text };
    if (ai === "sale") one.ten_sale = String(m.from?.admin_name || "").normalize("NFC").trim().slice(0, 60);
    if (!shop && messageHasPhone(m)) {
      one.co_so = true;
      phones.push(...phonesIn(m));
    }
    return one;
  });
  // Ai lấy được số: cùng cách tính với thống kê "ai lấy được số" của báo cáo, nhưng trên cả hội thoại
  const src = phoneSource(ordered, 0, ordered.length, pageIds);
  return {
    page_id: String(page.id),
    page_ten: String(page.name || ""),
    id: String(conv.id),
    loai: conv.type || "INBOX",
    tin_khach_cuoi_luc: ordered.filter(({ m }) => !isFromShop(m, pageIds)).at(-1)?.t ?? null,
    tin_cuoi_luc: ordered.at(-1)?.t ?? null,
    tong_tin: all.length,
    tin: all.slice(-maxMessages),
    xin_so: src?.got
      ? { duoc: true, tin_thu: src.idx + 1, ai: GOT_BY[src.got], bot_nhan_truoc: src.botFirst }
      : { duoc: false, tin_thu: null, ai: null, bot_nhan_truoc: Boolean(src?.botFirst) },
    the: (conv.tags || []).filter((x) => x && typeof x === "object" && x.text).map((x) => String(x.text)),
    phones,
  };
}
