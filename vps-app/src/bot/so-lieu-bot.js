// Số liệu bot chat theo khoảng thời gian / theo ngày (B2 trong docs/DE-XUAT-CAI-TIEN-BOT.md) — đọc bảng nhat_ky của bot.db.
// Dùng cho: Bộ não (sổ số liệu ngày, src/bo-nao.js thêm khối "bot"), mục Page (so_lieu h24 / d7), cảnh báo.
// Chỉ ĐỌC. Không có bot.db / chưa có bảng → trả số 0, không lỗi.
//
// Cách đếm (loại sự kiện: docs/BOT-CHAY-THAT.md mục 2):
// - hoi_thoai: số cuộc chat bot NHẬN trong khoảng = có khach_nhan / tin bot gửi / bị chặn / cần người / lỗi; cuộc chỉ có khach_nhan + bo_qua
//   (bot không nhận) thì không tính. Cuộc có số được tính (dưới) cũng cộng vào → tỷ lệ có số không bao giờ quá 100%.
// - co_so: cuộc có sự kiện co_so trong khoảng, bot từng gửi tin cho cuộc đó, và sale CHƯA vào trước lúc khách cho số (bot lấy được số).
// - ai_tra_loi, kiem_chan, loi: số lượt (sự kiện). sale_vao, can_nguoi: số cuộc.
// - usd: cộng du_lieu.usd của ai_tra_loi / nhac_ai / kiem_chan. ms_trung_vi: trung vị du_lieu.ms của ai_tra_loi (null nếu chưa có lượt nào).

import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import path from "node:path";

const DAY = 24 * 3600 * 1000;
const VN = 7 * 3600 * 1000;
// Tin bot gửi khách (bot đang giữ cuộc chat)
export const BOT_GUI = ["mo_dau", "xin_so", "ai_tra_loi", "mau_tra_loi", "nhac", "nhac_ai"];
const NHAN = new Set(["khach_nhan", ...BOT_GUI, "kiem_chan", "can_nguoi", "loi"]);
const CO_TIEN = new Set(["ai_tra_loi", "nhac_ai", "kiem_chan"]);

const rate = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
const tien = (v) => Math.round(v * 10000) / 10000;
function trungVi(ds) {
  if (!ds.length) return null;
  const a = [...ds].sort((x, y) => x - y);
  const g = a.length >> 1;
  return Math.round(a.length % 2 ? a[g] : (a[g - 1] + a[g]) / 2);
}

export const soLieuRong = () => ({
  hoi_thoai: 0, ai_tra_loi: 0, mau_tra_loi: 0, co_so: 0, ty_le_co_so: null, sale_vao: 0, can_nguoi: 0, kiem_chan: 0, loi: 0, usd: 0, ms_trung_vi: null,
});

// Mở bot.db CHỈ ĐỌC (không tạo file mới). Chưa có file → null. Người gọi tự đóng (db.close()).
export function moBotDoc(fileHoacThuMuc) {
  const file = String(fileHoacThuMuc || "").endsWith(".db") ? fileHoacThuMuc : path.join(String(fileHoacThuMuc || ""), "bot.db");
  if (!fileHoacThuMuc || !existsSync(file)) return null;
  try { return new DatabaseSync(file, { readOnly: true }); } catch { return null; }
}

const coBang = (db) => {
  try { return !!db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'nhat_ky'").get(); } catch { return false; }
};

function moiNhom() {
  return { hoi: new Set(), coSo: new Set(), ai: 0, mau: 0, sale: new Set(), canNguoi: new Set(), chan: 0, loi: 0, usd: 0, ms: [] };
}
const raSo = (g) => ({
  hoi_thoai: g.hoi.size, ai_tra_loi: g.ai, mau_tra_loi: g.mau, co_so: g.coSo.size, ty_le_co_so: rate(g.coSo.size, g.hoi.size), sale_vao: g.sale.size,
  can_nguoi: g.canNguoi.size, kiem_chan: g.chan, loi: g.loi, usd: tien(g.usd), ms_trung_vi: trungVi(g.ms),
});

// Số liệu bot trong [tuMs, denMs) → { hoi_thoai, ai_tra_loi, co_so, ty_le_co_so, sale_vao, can_nguoi, kiem_chan, loi, usd, ms_trung_vi,
//   theo_page: { <page_id>: {…cùng các khoá…} } }
export function soLieuBot(db, tuMs, denMs) {
  if (!coBang(db)) return { ...soLieuRong(), theo_page: {} };
  const rows = db.prepare(`SELECT page_id, conv_id, loai, luc,
      CASE WHEN loai IN ('ai_tra_loi', 'nhac_ai', 'kiem_chan') AND json_valid(du_lieu) THEN json_extract(du_lieu, '$.usd') END AS usd,
      CASE WHEN loai = 'ai_tra_loi' AND json_valid(du_lieu) THEN json_extract(du_lieu, '$.ms') END AS ms
    FROM nhat_ky WHERE luc >= ? AND luc < ?`).all(Number(tuMs), Number(denMs));
  const tong = moiNhom();
  const theoPage = new Map();
  const nhom = (page) => { if (!page) return null; if (!theoPage.has(page)) theoPage.set(page, moiNhom()); return theoPage.get(page); };
  const cuoc = new Map();   // conv_id → { page, loai: Set, coSoLuc }
  for (const r of rows) {
    const c = r.conv_id ? (cuoc.get(r.conv_id) || { page: null, loai: new Set(), coSoLuc: null }) : null;
    if (c) {
      cuoc.set(r.conv_id, c);
      c.page ??= r.page_id || null;
      c.loai.add(r.loai);
      if (r.loai === "co_so" && (c.coSoLuc == null || r.luc < c.coSoLuc)) c.coSoLuc = r.luc;
    }
    for (const g of [tong, nhom(r.page_id || c?.page)]) {
      if (!g) continue;
      if (r.loai === "ai_tra_loi") { g.ai++; if (Number.isFinite(Number(r.ms)) && r.ms != null) g.ms.push(Number(r.ms)); }
      else if (r.loai === "mau_tra_loi") g.mau++;   // trả lời mẫu (0đ)
      else if (r.loai === "kiem_chan") g.chan++;
      else if (r.loai === "loi") g.loi++;
      else if (r.loai === "sale_vao" && r.conv_id) g.sale.add(r.conv_id);
      else if (r.loai === "can_nguoi" && r.conv_id) g.canNguoi.add(r.conv_id);
      if (CO_TIEN.has(r.loai) && r.usd != null && Number.isFinite(Number(r.usd))) g.usd += Number(r.usd);
    }
  }
  const botTungGui = db.prepare(`SELECT 1 FROM nhat_ky WHERE conv_id = ? AND loai IN (${BOT_GUI.map(() => "?").join(", ")}) LIMIT 1`);
  const saleVaoTruoc = db.prepare("SELECT 1 FROM nhat_ky WHERE conv_id = ? AND loai = 'sale_vao' AND luc < ? LIMIT 1");
  for (const [conv, c] of cuoc) {
    const guiTrongKhoang = BOT_GUI.some((l) => c.loai.has(l));
    const nhan = [...c.loai].some((l) => NHAN.has(l)) && !(c.loai.has("bo_qua") && !guiTrongKhoang && !c.loai.has("kiem_chan"));
    const coSo = c.coSoLuc != null && (guiTrongKhoang || !!botTungGui.get(conv, ...BOT_GUI)) && !saleVaoTruoc.get(conv, c.coSoLuc);
    for (const g of [tong, nhom(c.page)]) {
      if (!g) continue;
      if (nhan || coSo) g.hoi.add(conv);
      if (coSo) g.coSo.add(conv);
    }
  }
  const theo_page = {};
  for (const [page, g] of theoPage) theo_page[page] = raSo(g);
  return { ...raSo(tong), theo_page };
}

// Ngày "YYYY-MM-DD" theo giờ Việt Nam (UTC+7, không đổi giờ mùa hè): 00:00 → 24:00
export function khoangNgayVN(ngay) {
  const s = String(ngay || "");
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN;
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== s) throw new Error(`Ngày không hợp lệ: ${s}`);
  return { tu: ms - VN, den: ms - VN + DAY };
}
export function soLieuNgayVN(db, ngay) {
  const { tu, den } = khoangNgayVN(ngay);
  return soLieuBot(db, tu, den);
}

// Cho mục Page (GET /api/bot/trang-thai → so_lieu): 24 giờ và 7 ngày qua, không kèm theo_page
export function soLieuGan(db, nowMs = Date.now()) {
  const bo = ({ theo_page, ...x }) => x;
  return { h24: bo(soLieuBot(db, nowMs - DAY, nowMs + 1)), d7: bo(soLieuBot(db, nowMs - 7 * DAY, nowMs + 1)) };
}
