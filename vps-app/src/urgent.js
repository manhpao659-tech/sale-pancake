// "Khách cần gọi ngay" qua các lượt báo cáo.
// Mỗi lượt đánh lại mã H1, H2… nên mã ổn định là mã hội thoại Pancake (c_id). Gắn c_id + giờ tin cuối của khách
// vào từng mục Claude trả về, rồi so với các lượt trước:
//   - đã có tên trong tin Telegram gửi nhóm ở lượt trước trong kỳ mà khách chưa nhắn thêm → u.reported
//     (không lên lại tin Telegram; app vẫn để trong danh sách gọi, có ghi chú "Đã báo nhóm");
//   - đã được bấm "Đã xử lý" mà khách chưa nhắn thêm sau tin cuối người bấm đã thấy → u.handled (bỏ khỏi danh sách gọi);
//   - TỰ xử lý: sau lần báo gần nhất (lên tin Telegram — seen, hoặc nằm trong danh sách gọi của một báo cáo — shown)
//     nhân viên người thật có nhắn lại, và khách chưa nhắn gì sau tin đó → u.staffReplied, cũng tính là đã xử lý
//     (u.handled.auto = "staff"). Khách nhắn tiếp sau tin nhân viên → hết tự xử lý, để Claude xét lại như khách có tin mới;
//   - GẮN THẺ "đã xử lý" trên Pancake (tên đặt trong Cài đặt) sau tin cuối của khách → u.tagged (u.handled.auto = "tag").
//     Thẻ thường nằm luôn trên hội thoại: khách nhắn sau lúc gắn thẻ thì hết tính là xong. Chỉ tính khi biết giờ gắn thẻ
//     (lịch sử thẻ của Pancake); không biết giờ thì KHÔNG tính (thẻ sót từ việc cũ không được giấu việc mới).
// Ba cách cùng chạy; hiện cách nào: bấm tay → thẻ → nhân viên nhắn lại.
// Bấm "Vẫn cần gọi" ở mục tự xử lý (handled dạng reopen) → bỏ tự xử lý cho tới khi có diễn biến mới sau lúc bấm.
// Chỉ TIN TELEGRAM bỏ khách "đã báo"; trong app khách đã báo vẫn nằm trong danh sách gọi (có ghi chú), chỉ khách đã xử lý mới ẩn.

import { normTag } from "../../src/transcript.js";

export { normTag };
export const urgentKey = (pageId, conversationId) => `${pageId}|${conversationId}`;

const items = (page) => page.ai?.can_xu_ly_gap || [];

// Khách nhắn thêm sau mốc → việc mới. Không biết giờ tin cuối (báo cáo cũ) thì coi như chưa nhắn thêm.
const newerThan = (u, mark) => u.lastCustomerAt != null && mark != null && u.lastCustomerAt > mark;

// Gắn mã hội thoại + giờ tin cuối của khách (Claude chỉ biết mã H của lượt này; có khi viết "h1" hay "H1, H2" → lấy mã đầu).
export function linkUrgent(page) {
  const byRef = new Map((page.threads || []).map((t) => [t.ref, t]));
  for (const u of items(page)) {
    const t = byRef.get(String(u.ref || "").match(/H\d+/i)?.[0].toUpperCase());
    if (!t) continue;
    u.conversationId = t.conversationId;
    u.lastCustomerAt = t.lastCustomerAt ?? null;
    u.lastStaffAt = t.lastStaffAt ?? null; // báo cáo cũ chưa có → null: không tự đánh dấu
    u.lastStaffName = t.lastStaffName || "";
  }
}

// handled: { "page|c_id": { at, by, lastCustomerAt } } — đánh dấu "Đã xử lý" mới nhất của từng hội thoại.
// Mốc = giờ tin cuối của khách trong mục được bấm (không phải giờ bấm): khách nhắn sau lúc báo cáo chạy nhưng trước lúc bấm
// thì người bấm chưa thấy tin đó → lượt sau vẫn báo. Đánh dấu cũ chưa có mốc này thì dùng giờ bấm.
// Không có đánh dấu bấm tay còn hiệu lực mà nhân viên đã nhắn lại sau lần báo → đã xử lý tự động (auto).
export function applyHandled(page, handled = {}) {
  for (const u of items(page)) {
    const h = u.conversationId ? handled[urgentKey(page.id, u.conversationId)] : null;
    delete u.reopened;
    if (h?.reopen) {
      // "Vẫn cần gọi": bỏ tự xử lý tới khi có diễn biến mới sau lúc bấm (khách / nhân viên nhắn mới, gắn thẻ mới)
      const moved =
        newerThan(u, h.lastCustomerAt ?? h.at) ||
        (u.lastStaffAt != null && u.lastStaffAt > Math.max(h.at, h.lastStaffAt ?? -Infinity)) ||
        (u.tagged != null && u.tagged.at > h.at);
      if (!moved) {
        u.reopened = { at: h.at, by: h.by || "" };
        delete u.handled;
        continue;
      }
    } else if (h && !newerThan(u, h.lastCustomerAt ?? h.at)) {
      u.handled = { at: h.at, by: h.by || "" };
      continue;
    }
    if (u.tagged) u.handled = { ...u.tagged, auto: "tag" };
    else if (u.staffReplied) u.handled = { ...u.staffReplied, auto: "staff" };
    else delete u.handled;
  }
}

// Hội thoại đang gắn thẻ "đã xử lý" (tagName; trống = tắt) → u.tagged, khi thẻ gắn từ tin cuối của khách trở về sau.
// Giờ gắn thẻ lấy từ lịch sử thẻ của Pancake (thread.tagAt). Không có giờ gắn đáng tin → KHÔNG tính: thẻ có thể còn sót
// từ một việc cũ, lấy "lúc app thấy thẻ" làm mốc sẽ giấu nhầm việc mới.
export function markTagged(page, tagName) {
  const want = normTag(tagName);
  const byConv = new Map((page.threads || []).map((t) => [t.conversationId, t]));
  for (const u of items(page)) {
    delete u.tagged;
    if (!want || !u.conversationId) continue;
    const t = byConv.get(u.conversationId);
    const tag = (Array.isArray(t?.tags) ? t.tags : []).find((x) => typeof x === "string" && normTag(x) === want);
    const hist = tag ? t.tagAt?.[tag] : null;
    if (Number.isFinite(hist?.at) && !newerThan(u, hist.at)) u.tagged = { at: hist.at, by: hist.by || "", tag };
  }
}

// Lần báo dùng được cho báo cáo này: nằm trong kỳ và trước lượt này.
const usable = (s, report) => s && s.reportId !== report.id && s.at >= report.sinceMs && s.at < report.createdAt;

// Nhân viên nhắn sau lần báo: tin phải sau GIỜ BÁO và sau tin nhân viên đã thấy lúc báo (mốc ghi cùng lần báo).
// Phải so cả giờ báo: báo cáo "Hôm qua (chốt)" chạy 08:00 không thấy tin nhân viên 07:30 hôm nay (ngoài kỳ, mốc null)
// → tin 07:30 vẫn là TRƯỚC lúc báo, không tính.
function staffAfter(u, ref) {
  return u.lastStaffAt != null && u.lastStaffAt > Math.max(ref.at, ref.lastStaffAt ?? -Infinity);
}

// seen: { "page|c_id": { at, lastCustomerAt, lastStaffAt, reportId } } — lần gần nhất hội thoại lên tin Telegram;
// shown: cùng dạng — lần gần nhất hội thoại nằm trong danh sách gọi (chưa xử lý) của một báo cáo.
// Chỉ tính lần báo nằm trong kỳ của báo cáo này (báo cáo hôm nay: các lượt từ 00:00 hôm nay; chốt hôm qua: các lượt hôm qua).
export function markRepeats(page, report, seen = {}, shown = {}) {
  for (const u of items(page)) {
    delete u.reported;
    delete u.staffReplied;
    if (!u.conversationId) continue;
    const key = urgentKey(page.id, u.conversationId);
    const s = usable(seen[key], report) ? seen[key] : null;
    if (s && !newerThan(u, s.lastCustomerAt ?? s.at)) u.reported = { at: s.at, reportId: s.reportId };
    // Lần báo gần nhất (Telegram hoặc trong app) → nhân viên nhắn lại sau đó, khách chưa nhắn tiếp → tự xử lý
    const ref = [s, usable(shown[key], report) ? shown[key] : null].filter(Boolean).sort((a, b) => b.at - a.at)[0];
    const customerAfterStaff = u.lastCustomerAt != null && u.lastStaffAt != null && u.lastCustomerAt > u.lastStaffAt;
    if (ref && staffAfter(u, ref) && !customerAfterStaff) u.staffReplied = { at: u.lastStaffAt, by: u.lastStaffName || "" };
  }
}

export const urgentState = (u) => (u.handled ? "handled" : u.reported ? "reported" : "new");

// Mỗi hội thoại 1 lần (Claude có khi ghi 2 mục cho cùng khách); mục không gắn được mã hội thoại giữ nguyên.
function uniqueItems(page) {
  const seen = new Set();
  return items(page).filter((u) => !u.conversationId || (!seen.has(u.conversationId) && seen.add(u.conversationId)));
}

// Khách còn phải báo trong tin Telegram (chưa báo, chưa xử lý), mỗi khách 1 lần.
export const freshUrgent = (page) => uniqueItems(page).filter((u) => urgentState(u) === "new");

// Đếm theo khách (bỏ trùng hội thoại).
export function urgentCounts(pages) {
  const out = { fresh: 0, reported: 0, handled: 0 };
  for (const p of pages) for (const u of uniqueItems(p)) out[{ new: "fresh", reported: "reported", handled: "handled" }[urgentState(u)]]++;
  return out;
}

const memoryEntry = (report, p, u) => ({
  key: urgentKey(p.id, u.conversationId),
  at: report.createdAt,
  lastCustomerAt: u.lastCustomerAt ?? null,
  lastStaffAt: u.lastStaffAt ?? null,
  reportId: report.id,
});

// Khách vừa có tên trong tin Telegram đã gửi được (listed: [{ p, u }] do buildReport trả về) → ghi nhớ cho các lượt sau.
export function announced(report, listed = []) {
  return listed.filter(({ u }) => u.conversationId).map(({ p, u }) => memoryEntry(report, p, u));
}

// Khách nằm trong danh sách gọi (chưa xử lý) của báo cáo vừa chạy xong → mốc "đã báo" cho việc tự xử lý ở lượt sau.
// Khách đã xử lý (bấm tay / tự động) không ghi: lời báo cũ vẫn là mốc, không bị đẩy lên sau tin nhân viên.
export function shownEntries(report) {
  const out = [];
  for (const p of report.pages || []) for (const u of uniqueItems(p)) if (u.conversationId && !u.handled) out.push(memoryEntry(report, p, u));
  return out;
}
