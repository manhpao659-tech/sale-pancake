// Dữ liệu cho Bộ não học từ bot thật (B7 trong docs/DE-XUAT-CAI-TIEN-BOT.md): các cuộc chat bot làm CHƯA TỐT của 1 sản phẩm →
// Bộ não đọc rồi đề xuất sửa "Hướng dẫn cho AI" (portal/server/src/boNaoDeXuat.js). Chỉ ĐỌC bot.db.
// Chọn cuộc (ưu tiên theo thứ tự):
// - kiem_chan: có lượt AI bị máy kiểm chặn (kèm lý do chặn)
// - can_nguoi: bot gắn CẦN NGƯỜI (kèm lý do)
// - khong_ra_so: bot giữ ≥ 3 lượt (tin mở đầu / câu xin số / AI trả lời) mà khách không cho số, khách đã im ≥ 2 giờ (cuộc đã nguội)
// Chữ khách đã che số trong kho; ở đây che thêm lần nữa mọi dạng số (cả tin bot / sale) cho chắc. Không trả tên khách.

import { maskAllPhones } from "../../../src/transcript.js";

const GIO = 3600 * 1000;
const NGUOI_MS = 2 * GIO;          // khách im bao lâu thì coi là cuộc đã xong
const MAX_TOI_DA = 100;
const MAX_TIN = 40, MAX_CHU = 800;
const LUOT_BOT = ["mo_dau", "xin_so", "ai_tra_loi"];
const THU_TU = { kiem_chan: 0, can_nguoi: 1, khong_ra_so: 2 };

const coBang = (db, ten) => {
  try { return !!db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(ten); } catch { return false; }
};
const json = (s, mac) => { try { return JSON.parse(s); } catch { return mac; } };
const sach = (s, n) => maskAllPhones(String(s ?? "")).replace(/\s+/g, " ").trim().slice(0, n);
const vai = (v) => (v === "khach" || v === "sale" ? v : "bot");

// → { hoi_thoai: [{ conv_id, page_id, tin: [{ ai: "khach"|"bot"|"sale", chu }], co_so, ly_do, luot_bot, vi_pham: [chữ] }] }
export function duLieuHoc(db, { spId, tuMs = 0, toiDa = 40, nowMs = Date.now() } = {}) {
  if (!spId || !coBang(db, "hoi_thoai") || !coBang(db, "nhat_ky") || !coBang(db, "tin")) return { hoi_thoai: [] };
  const n = Math.min(MAX_TOI_DA, Math.max(1, Math.round(Number(toiDa)) || 40));
  const cuoc = db.prepare(`SELECT conv_id, page_id, co_so, tin_cuoi_khach, COALESCE(cap_nhat, tao_luc, 0) AS cap FROM hoi_thoai
    WHERE sp_id = ? AND COALESCE(cap_nhat, tao_luc, 0) >= ?`).all(String(spId), Number(tuMs) || 0);
  if (!cuoc.length) return { hoi_thoai: [] };
  // Đếm sự kiện từng cuộc (1 câu, dùng chỉ mục nhat_ky_conv)
  const dem = new Map();
  for (const r of db.prepare(`SELECT conv_id, loai, COUNT(*) AS n FROM nhat_ky
      WHERE conv_id IN (SELECT conv_id FROM hoi_thoai WHERE sp_id = ? AND COALESCE(cap_nhat, tao_luc, 0) >= ?) GROUP BY conv_id, loai`).all(String(spId), Number(tuMs) || 0)) {
    if (!dem.has(r.conv_id)) dem.set(r.conv_id, {});
    dem.get(r.conv_id)[r.loai] = r.n;
  }
  const chon = [];
  for (const c of cuoc) {
    const d = dem.get(c.conv_id) || {};
    const luot = LUOT_BOT.reduce((s, l) => s + (d[l] || 0), 0);
    const ly_do = d.kiem_chan ? "kiem_chan" : d.can_nguoi ? "can_nguoi"
      : !c.co_so && luot >= 3 && (Number(c.tin_cuoi_khach) || 0) <= nowMs - NGUOI_MS ? "khong_ra_so" : null;
    if (ly_do) chon.push({ ...c, ly_do, luot });
  }
  chon.sort((a, b) => THU_TU[a.ly_do] - THU_TU[b.ly_do] || b.luot - a.luot || b.cap - a.cap);
  const tinCuoi = db.prepare("SELECT ai, chu FROM tin WHERE conv_id = ? ORDER BY luc DESC, rowid DESC LIMIT ?");
  const nkLyDo = db.prepare("SELECT loai, du_lieu FROM nhat_ky WHERE conv_id = ? AND loai IN ('kiem_chan', 'can_nguoi') ORDER BY id DESC LIMIT 20");
  const out = [];
  for (const c of chon) {
    if (out.length >= n) break;
    const tin = tinCuoi.all(c.conv_id, MAX_TIN).reverse().map((t) => ({ ai: vai(t.ai), chu: sach(t.chu, MAX_CHU) })).filter((t) => t.chu);
    if (!tin.some((t) => t.ai === "khach")) continue;   // chữ tin đã dọn (giữ 30 ngày) / chưa có tin khách → không học được
    const vi_pham = new Set();
    for (const r of nkLyDo.all(c.conv_id)) {
      const x = json(r.du_lieu, {});
      const ds = r.loai === "kiem_chan" ? (Array.isArray(x.loi) ? x.loi : []) : [x.ly_do];
      for (const s of ds) { const t = sach(typeof s === "string" ? s : s?.chu || s?.loai || "", 200); if (t) vi_pham.add(`${r.loai === "kiem_chan" ? "Bị chặn" : "Cần người"}: ${t}`); }
    }
    out.push({ conv_id: c.conv_id, page_id: c.page_id || null, tin, co_so: !!c.co_so, ly_do: c.ly_do, luot_bot: c.luot, vi_pham: [...vi_pham].slice(0, 10) });
  }
  return { hoi_thoai: out };
}

// Hàm xử lý GET /api/internal/bot/hoc?sp=<id>&tu=<ms>&n=<số> (người gọi đã kiểm chữ ký bonao|mod_sale|ts bằng checkBoNaoRequest).
// tu thiếu / sai → 14 ngày qua; xa nhất 31 ngày. db null (chưa có bot.db) → danh sách rỗng.
export function apiHocBot({ url, db, nowMs = Date.now() }) {
  const u = url instanceof URL ? url : new URL(String(url || ""), "http://localhost");
  const sp = u.searchParams.get("sp") || "";
  if (!/^[\w-]{1,40}$/.test(sp)) return { status: 400, data: { error: "Thiếu hoặc sai sản phẩm (sp)" } };
  const tuQ = Number(u.searchParams.get("tu"));
  const tu = Math.max(nowMs - 31 * 24 * GIO, Number.isFinite(tuQ) && tuQ > 0 ? tuQ : nowMs - 14 * 24 * GIO);
  const toiDa = Number(u.searchParams.get("n")) || 40;
  try {
    return { status: 200, data: { sp, tu, ...duLieuHoc(db, { spId: sp, tuMs: tu, toiDa, nowMs }) } };
  } catch (e) {
    return { status: 500, data: { error: `Không đọc được kho bot: ${String(e.message).slice(0, 200)}` } };
  }
}
