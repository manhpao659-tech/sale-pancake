// APP TỔNG — Bộ não: số liệu SALE theo ngày cho khung chốt sổ lúc 20:00 (hợp đồng: docs/BO-NAO-THIET-KE.md mục 2).
// Chỉ ĐỌC báo cáo đã lưu: không gọi Pancake, không chạy Claude, không gửi Telegram, không ghi file nào.
// Mỗi ngày (giờ Việt Nam) dùng 1 báo cáo phủ ngày đó, chọn như trang Báo cáo (bestOfDay ở public/app.js): báo cáo tính
// từ 00:00 ngày đó, đến muộn nhất → có bản "chốt cả ngày" (chạy sáng hôm sau, đến 00:00) thì lấy bản đó, không thì bản
// "hôm nay" mới nhất. Báo cáo "24 giờ / 3 ngày qua" chạy tay vắt qua 2 ngày, không phải số của 1 ngày → không dùng.
// Các con số tính bằng chính hàm của tin Telegram (reportNumbers) + "Đã xử lý" mới nhất như trang xem báo cáo.
// Bot chat (15/11): ngày có số thì thêm khối bot_* đọc từ bot.db (chỉ đọc, src/bot/so-lieu-bot.js).

import { createHmac, timingSafeEqual } from "node:crypto";
import { linkUrgent, applyHandled, urgentCounts } from "./urgent.js";
import { reportNumbers, botPhones } from "./telegram.js";
import { moBotDoc, soLieuNgayVN, khoangNgayVN } from "./bot/so-lieu-bot.js";

const DAY = 24 * 3600 * 1000;
const VN = 7 * 3600 * 1000;
const MAX_DAYS = 120; // to - from tối đa 120 ngày
const MAX_SKEW_S = 300; // lệch giờ tối đa giữa khung và SALE
const MAX_ROWS = 200; // mỗi bảng chi tiết tối đa ~200 dòng
const HEX64 = /^[0-9a-f]{64}$/;

const two = (n) => String(n).padStart(2, "0");
const vnKey = (ms) => { const d = new Date(ms + VN); return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`; };
const vnHm = (ms) => { const d = new Date(ms + VN); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`; };
const reportDay = (r) => vnKey((r.untilMs ?? r.createdAt) - 1);
const kdKey = (ms) => vnKey(ms + 4 * 3600 * 1000);   // ngày kinh doanh của mốc ms (từ 20:00 là ngày hôm sau)
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
// Tỷ lệ % làm tròn 1 chữ số; không có mẫu số → null
const rate = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : null);

// Tên + đơn vị của mọi khoá trong `tong`. Khoá giữ ổn định (trục biểu đồ xu hướng); đổi nghĩa thì đặt khoá mới.
// thap_tot: càng thấp càng tốt → trang Bộ não đảo màu mũi tên (khung nhận cờ này trong sachNhan).
export const BO_NAO_NHAN = {
  hoi_thoai: { ten: "Hội thoại", don_vi: "" },
  mess_moi: { ten: "Mess mới", don_vi: "" },
  so_xin_duoc: { ten: "Số xin được", don_vi: "" },
  ty_le_so_mess: { ten: "Tỷ lệ số / mess", don_vi: "%" },
  so_moi: { ten: "Số khách mới", don_vi: "" },
  mess_cu: { ten: "Khách cũ quay lại nhắn", don_vi: "" },
  ty_le_khach_moi: { ten: "Tỷ lệ xin số khách mới (hội thoại mới có số / hội thoại mới)", don_vi: "%" },
  ty_le_moi_cu: { ten: "Tỷ lệ xin số cả mới + cũ (hội thoại có số / hội thoại khách nhắn)", don_vi: "%" },
  hoi_thoai_khach: { ten: "Hội thoại khách nhắn", don_vi: "" },
  hoi_thoai_co_so: { ten: "Hội thoại khách để số", don_vi: "" },
  bot_xin_so: { ten: "Bot xin số", don_vi: "" },
  can_goi_gap: { ten: "Cần gọi gấp (chưa xử lý)", don_vi: "", thap_tot: true },
  da_xu_ly: { ten: "Khách gọi gấp đã xử lý", don_vi: "" },
  chua_tra_loi: { ten: "Chưa trả lời", don_vi: "", thap_tot: true },
  page_loi: { ten: "Page lỗi đọc", don_vi: "", thap_tot: true },
};

// Khối BOT CHAT (B2 — bot.db, src/bot/so-lieu-bot.js): thêm vào `tong` với tiền tố bot_ (không đụng khoá cũ). Chỉ có khi SALE đã có
// bot.db; ngày trước lần đầu bot chạy thì không ghi (khỏi kéo biểu đồ xu hướng về 0). Bảng theo page ở chi_tiet.bot_theo_page.
export const BO_NAO_NHAN_BOT = {
  bot_hoi_thoai: { ten: "Bot: hội thoại", don_vi: "" },
  bot_ai_tra_loi: { ten: "Bot: lượt AI trả lời", don_vi: "" },
  bot_co_so: { ten: "Bot: khách cho số", don_vi: "" },
  bot_ty_le_co_so: { ten: "Bot: tỷ lệ có số", don_vi: "%" },
  bot_sale_vao: { ten: "Bot: sale vào thay", don_vi: "" },
  bot_can_nguoi: { ten: "Bot: cần người", don_vi: "", thap_tot: true },
  bot_kiem_chan: { ten: "Bot: lượt bị chặn", don_vi: "", thap_tot: true },
  bot_loi: { ten: "Bot: lỗi", don_vi: "", thap_tot: true },
  bot_usd: { ten: "Bot: tiền AI", don_vi: "USD", thap_tot: true },
  bot_giay_tra_loi: { ten: "Bot: AI trả lời (trung vị)", don_vi: "giây", thap_tot: true },
};
const giay = (ms) => (ms == null ? null : Math.round(ms / 100) / 10);
const soBot = (s) => ({
  bot_hoi_thoai: s.hoi_thoai, bot_ai_tra_loi: s.ai_tra_loi, bot_co_so: s.co_so, bot_ty_le_co_so: s.ty_le_co_so, bot_sale_vao: s.sale_vao,
  bot_can_nguoi: s.can_nguoi, bot_kiem_chan: s.kiem_chan, bot_loi: s.loi, bot_usd: s.usd, bot_giay_tra_loi: giay(s.ms_trung_vi),
});
// Gắn khối bot vào 1 ngày đã có số (entry của báo cáo). Ngày không có báo cáo vẫn để null: nhập lùi không được ghi đè cả dòng SALE
// cũ bằng dòng chỉ có số bot (khung ghi đè cả dòng).
function themBot(entry, db, d, dauTien, tenPage) {
  if (!entry || dauTien == null || khoangNgayVN(d).den <= dauTien) return;
  const s = soLieuNgayVN(db, d);
  Object.assign(entry.tong, soBot(s));
  entry.chi_tiet.bot_theo_page = Object.entries(s.theo_page)
    .sort((a, b) => b[1].hoi_thoai - a[1].hoi_thoai || b[1].ai_tra_loi - a[1].ai_tra_loi)
    .slice(0, MAX_ROWS)
    .map(([id, x]) => ({ id, ten: tenPage.get(id) || id, ...soBot(x) }));
}

// Khung ký: hex(HMAC_SHA256(khoá riêng của SALE = PORTAL_SSO_SECRET, "bonao|<module>|<ts>")).
// Trả mã HTTP: 0 = hợp lệ, 404 = SALE chưa có khoá (tắt), 403 = sai module / lệch giờ quá 300 giây / sai chữ ký.
export function checkBoNaoRequest({ secret, headers, mod, nowS }) {
  if (!secret) return 404;
  const m = String(headers["x-portal-module"] || "");
  const ts = String(headers["x-portal-ts"] || "");
  const sig = String(headers["x-portal-sig"] || "");
  // Chữ ký phải đúng 64 ký tự hex trước khi so (độ dài Buffer khác nhau → timingSafeEqual ném lỗi)
  if (m !== mod || !/^\d{1,12}$/.test(ts) || Math.abs(nowS - Number(ts)) > MAX_SKEW_S || !HEX64.test(sig)) return 403;
  const good = createHmac("sha256", secret).update(`bonao|${m}|${ts}`).digest("hex");
  return timingSafeEqual(Buffer.from(sig), Buffer.from(good)) ? 0 : 403;
}

// Ngày đúng lịch "YYYY-MM-DD" → mốc 0h UTC; sai dạng / không có thật (30/02) → NaN.
function dayMs(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === s ? ms : NaN;
}

// Danh sách ngày from → to (thiếu to = from). Sai dạng, to < from, cách nhau quá 120 ngày → null (trả 400).
export function boNaoDays(from, to) {
  const a = dayMs(String(from || ""));
  const b = dayMs(String(to || from || ""));
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a || (b - a) / DAY > MAX_DAYS) return null;
  const days = [];
  for (let ms = a; ms <= b; ms += DAY) days.push(new Date(ms).toISOString().slice(0, 10));
  return days;
}

// Báo cáo dùng được cho ngày d: đã chạy xong, tính từ 00:00 ngày d, kết thúc trong ngày d (bản chốt: đúng 00:00 hôm sau);
// đến muộn nhất trước.
// Từ 18/11/2026 SALE tính theo ngày kinh doanh: báo cáo bắt đầu 20:00 hôm trước, kết thúc trong ngày kinh doanh d (bản chốt: đúng 20:00 d).
function candidates(index, d) {
  return index
    .filter((r) => r.status === "done" && r.sinceMs != null && (
      (vnHm(r.sinceMs) === "20:00" && kdKey(r.sinceMs) === d && kdKey((r.untilMs ?? r.createdAt) - 1) === d)
      || (vnKey(r.sinceMs) === d && vnHm(r.sinceMs) === "00:00" && reportDay(r) === d)))
    .sort((a, b) => (b.untilMs ?? b.createdAt) - (a.untilMs ?? a.createdAt));
}

// Bản bị ngắt giữa chừng (máy chủ khởi động lại) thiếu page → chỉ dùng khi ngày đó không còn bản nào khác.
async function pickReport(store, list) {
  let cut = null;
  for (const entry of list) {
    const r = await store.getReport(entry.id);
    if (!r || r.status !== "done" || !Array.isArray(r.pages)) continue;
    if (!r.interrupted) return r;
    cut ??= r;
  }
  return cut;
}

function dayEntry(report, handled) {
  // "Đã xử lý" mới nhất (bấm sau khi báo cáo chạy xong) như trang xem báo cáo (GET /api/reports/:id)
  for (const p of report.pages) {
    linkUrgent(p);
    applyHandled(p, handled);
  }
  const { active, conversations, counts, waitingCount, leads, staffList, withLeads, botGot, ht } = reportNumbers(report);
  // Không page nào lấy được thống kê số/mess của Pancake → để trống (null), không ghi 0 sai
  const hasLeads = withLeads.length > 0;
  const tong = {
    hoi_thoai: conversations,
    mess_moi: hasLeads ? leads.newInbox : null,
    so_xin_duoc: hasLeads ? leads.uniquePhones : null,
    ty_le_so_mess: hasLeads ? rate(leads.uniquePhones, leads.newInbox) : null,
    so_moi: hasLeads ? leads.uniqueNew : null,
    mess_cu: hasLeads ? leads.oldInteractive : null,
    // Tỷ lệ xin số ĐẾM THEO HỘI THOẠI (anh 20/11 — cách cũ số POS / mess Pancake ra 85% vô lý). Báo cáo cũ chưa có → để trống
    // (không tính lại được, không ghi số cách cũ → Bộ não không so lệch 2 cách tính rồi báo "tụt" giả).
    ty_le_khach_moi: ht?.moi ? rate(ht.moiCoSo, ht.moi) : null,
    ty_le_moi_cu: ht?.khach ? rate(ht.coSo, ht.khach) : null,
    hoi_thoai_khach: ht ? ht.khach : null,
    hoi_thoai_co_so: ht ? ht.coSo : null,
    bot_xin_so: hasLeads ? botGot : null,
    // Như ô "Cần gọi gấp" trong app: mọi khách chưa xử lý (mới + đã báo nhóm); đã xử lý = bấm tay / nhân viên nhắn lại / thẻ Pancake
    can_goi_gap: counts.fresh + counts.reported,
    da_xu_ly: counts.handled,
    chua_tra_loi: waitingCount,
    page_loi: active.filter((p) => p.error).length,
  };
  // Theo page: nhiều mess trước (như tin Telegram)
  const theoPage = [...active]
    .sort((a, b) => (b.leads?.newInbox || 0) - (a.leads?.newInbox || 0) || b.stats.conversations - a.stats.conversations)
    .slice(0, MAX_ROWS)
    .map((p) => {
      const c = urgentCounts([p]);
      return {
        id: p.id,
        ten: p.name,
        hoi_thoai: p.stats.conversations,
        mess: p.leads ? p.leads.newInbox || 0 : null,
        so: p.leads ? p.leads.uniquePhones || 0 : null,
        ty_le_so_mess: p.leads ? rate(p.leads.uniquePhones || 0, p.leads.newInbox || 0) : null,
        ty_le_xin_so: p.phoneSources?.khach ? rate(p.phoneSources.coSo, p.phoneSources.khach) : null,
        ty_le_xin_so_moi: p.phoneSources?.moi ? rate(p.phoneSources.moiCoSo, p.phoneSources.moi) : null,
        bot_xin_so: p.leads ? botPhones(p) : null,
        can_goi_gap: c.fresh + c.reported,
        da_xu_ly: c.handled,
        chua_tra_loi: p.unanswered.length,
        ...(p.error ? { loi: String(p.error).slice(0, 200) } : {}),
      };
    });
  const theoNhanVien = staffList.slice(0, MAX_ROWS).map((u) => ({ ten: u.name, so: u.phones, mess: u.uniqueInbox, ty_le_so_mess: rate(u.phones, u.uniqueInbox) }));
  return {
    chot_luc: iso(report.untilMs ?? report.createdAt), // số đúng đến lúc này (bản chốt: 00:00 hôm sau)
    tong,
    chi_tiet: {
      bao_cao_id: report.id,
      ky: report.periodLabel,
      loai: report.untilMs - report.sinceMs >= DAY ? "chot_ca_ngay" : "hom_nay",
      chay_luc: iso(report.createdAt),
      ...(report.noClaude ? { chua_co_claude: true } : {}),
      theo_page: theoPage,
      theo_nhan_vien: theoNhanVien,
    },
  };
}

// Kết quả trả khung (200): { phan, phien_ban, tao_luc, nhan, ngay: { "YYYY-MM-DD": {chot_luc, tong, chi_tiet} | null }, thang }.
// botDb: kho bot đang mở (moKhoBot(...).db); không truyền → tự mở <dataDir>/bot.db CHỈ ĐỌC (chưa có file → không có khối bot).
export async function boNaoSale({ store, days, now, botDb }) {
  const index = await store.reportIndex();
  const { handled } = await store.getUrgentMemory();
  const db = botDb || (store.dataDir ? moBotDoc(store.dataDir) : null);
  let dauTien = null, tenPage = new Map();
  if (db) {
    try { dauTien = db.prepare("SELECT MIN(luc) AS m FROM nhat_ky").get()?.m ?? null; } catch { dauTien = null; }
    try { tenPage = new Map(((await store.getSettings()).pages || []).map((p) => [String(p.id), p.name || String(p.id)])); } catch { /* không có tên thì ghi id */ }
  }
  const ngay = {};
  try {
    for (const d of days) {
      try {
        const report = await pickReport(store, candidates(index, d));
        ngay[d] = report ? dayEntry(report, handled) : null;
      } catch (e) {
        // 1 báo cáo hỏng không làm hỏng cả lượt chốt: ngày đó coi như không có số
        console.error(`[Bộ não] Không đọc được số ngày ${d}:`, e.message);
        ngay[d] = null;
      }
      // Số bot lỗi (bot.db hỏng…) không làm mất số SALE của ngày đó
      if (db) try { themBot(ngay[d], db, d, dauTien, tenPage); } catch (e) { console.error(`[Bộ não] Không đọc được số bot ngày ${d}:`, e.message); }
    }
  } finally {
    if (db && !botDb) try { db.close(); } catch { /* đã đóng */ }
  }
  const nhan = db && dauTien != null ? { ...BO_NAO_NHAN, ...BO_NAO_NHAN_BOT } : BO_NAO_NHAN;
  return { phan: "sale", phien_ban: 1, tao_luc: iso(now), nhan, ngay, thang: {} };
}
