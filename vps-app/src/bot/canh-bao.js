// Cảnh báo Telegram khi bot chat có vấn đề (A11 trong docs/DE-XUAT-CAI-TIEN-BOT.md). Người điều phối gọi kiem() mỗi 5 phút.
// 3 loại, mỗi loại báo tối đa 1 lần / giờ (nhớ trong bộ nhớ — khởi động lại thì tính lại từ đầu):
// - ty_le_loi: 1 giờ qua có ≥ 10 lượt AI (trả lời + nhắc AI + bị chặn + lỗi) mà (lỗi + bị chặn) > 5%. Lỗi khoá AI không tính ở đây (loại riêng).
// - webhook: có page đang bật bot, đang trong giờ bot chạy, mà 15 phút không nhận webhook Pancake nào.
// - ai_khoa: AI báo lỗi khoá (nhat_ky loai "loi", du_lieu.buoc = "ai_khoa") — bot không trả lời được tới khi dán khoá mới.
// Tin tiếng Việt ngắn, có số. Không in khoá bí mật, không in chữ lỗi gốc (có thể lộ một phần khoá), không in số điện thoại.

const PHUT = 60 * 1000;
const GIO = 60 * PHUT;
const VN = 7 * GIO;
const two = (n) => String(n).padStart(2, "0");
const gioVN = (ms) => { const d = new Date(ms + VN); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`; };
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pct = (a, b) => `${Math.round((a / b) * 1000) / 10}%`;
const LA_KHOA = "loai = 'loi' AND json_valid(du_lieu) AND json_extract(du_lieu, '$.buoc') = 'ai_khoa'";

export const NGUONG_MAC_DINH = { luot_toi_thieu: 10, ty_le: 0.05, cua_so_ms: GIO, im_lang_ms: 15 * PHUT, lap_lai_ms: GIO };

// layDb(): kho bot đang mở (DatabaseSync, vd moKhoBot(...).db) hoặc null · kho: đối tượng moKhoBot (dùng kho.db)
// guiTelegram(text): gửi 1 tin (HTML Telegram), lỗi thì ném · now(): đồng hồ (ms) · layPageDangBat(): [{ id, name }] page đang bật bot
// layWebhookCuoi(): lúc nhận webhook gần nhất (ms | null) hoặc { <page_id>: ms } — cũng truyền được qua kiem({ webhookCuoi })
// trongGio(ms, page): đang trong giờ bot chạy không (mặc định luôn đúng — truyền cùng cách may-bot.js xét "ngoai_gio")
export function createCanhBao({ layDb, kho, guiTelegram, now = Date.now, layPageDangBat = () => [], layWebhookCuoi, trongGio = () => true, nguong = {} } = {}) {
  if (typeof guiTelegram !== "function") throw new Error("Thiếu guiTelegram");
  const N = { ...NGUONG_MAC_DINH, ...nguong };
  const batDau = now();
  const lanCuoi = {};        // loại → lúc báo gần nhất (ms)
  let vaoGioLuc = null;      // lúc bắt đầu có page đang bật trong giờ chạy (đếm im lặng từ đây, không từ đêm qua)
  let dangKiem = false;

  const layKho = () => { try { return (layDb ? layDb() : kho?.db) || null; } catch { return null; } };
  const duocBao = (loai, t) => lanCuoi[loai] == null || t - lanCuoi[loai] >= N.lap_lai_ms;

  // Lỗi + bị chặn trong 1 giờ qua (không tính lỗi khoá)
  function tyLeLoi(db, t) {
    const dem = { ai_tra_loi: 0, nhac_ai: 0, kiem_chan: 0, loi: 0 };
    for (const r of db.prepare(`SELECT loai, COUNT(*) AS n FROM nhat_ky WHERE luc > ? AND luc <= ?
        AND loai IN ('ai_tra_loi', 'nhac_ai', 'kiem_chan', 'loi') AND NOT (${LA_KHOA}) GROUP BY loai`).all(t - N.cua_so_ms, t)) dem[r.loai] = r.n;
    const tong = dem.ai_tra_loi + dem.nhac_ai + dem.kiem_chan + dem.loi;
    const xau = dem.loi + dem.kiem_chan;
    if (tong < N.luot_toi_thieu || xau / tong <= N.ty_le) return null;
    const buoc = dem.loi ? db.prepare(`SELECT CASE WHEN json_valid(du_lieu) THEN json_extract(du_lieu, '$.buoc') END AS buoc, COUNT(*) AS n
        FROM nhat_ky WHERE luc > ? AND luc <= ? AND loai = 'loi' AND NOT (${LA_KHOA}) GROUP BY buoc ORDER BY n DESC LIMIT 3`).all(t - N.cua_so_ms, t) : [];
    const chiTiet = [`lỗi ${dem.loi}`, `bị chặn ${dem.kiem_chan}`].join(", ");
    const theoBuoc = buoc.length ? ` (lỗi ở: ${buoc.map((b) => `${esc(String(b.buoc || "khác").slice(0, 30))} ${b.n}`).join(", ")})` : "";
    return { so: { ...dem, tong, xau }, chu: `⚠️ <b>Bot chat</b>: 1 giờ qua ${xau}/${tong} lượt AI lỗi hoặc bị chặn (${pct(xau, tong)}) — ${chiTiet}${theoBuoc}. Xem SALE › Page › Nhật ký bot.` };
  }

  // Lỗi khoá AI mới (sau lần báo trước) trong 1 giờ qua
  function loiKhoa(db, t) {
    const tu = Math.max(t - N.cua_so_ms, lanCuoi.ai_khoa ?? -Infinity);
    const r = db.prepare(`SELECT COUNT(*) AS n, MAX(luc) AS cuoi FROM nhat_ky WHERE luc > ? AND luc <= ? AND ${LA_KHOA}`).get(tu, t);
    if (!r?.n) return null;
    return { so: { n: r.n, cuoi: r.cuoi }, chu: `⛔ <b>Bot chat</b>: AI báo lỗi khoá API ${r.n} lần (lần cuối ${gioVN(r.cuoi)}) — bot KHÔNG trả lời được khách. Vào SALE › Kịch bản bot › Cài đặt › Chạy bot dán lại API key Anthropic.` };
  }

  // Webhook im lặng: page đang bật + trong giờ chạy mà ≥ 15 phút không nhận webhook (tính từ lúc nhận cuối / lúc khởi động / lúc vào giờ)
  async function imLang(t, webhookCuoi) {
    let pages = [];
    try { pages = (await layPageDangBat()) || []; } catch { pages = []; }
    pages = pages.map((p) => (typeof p === "object" ? p : { id: String(p) })).filter((p) => { try { return trongGio(t, p); } catch { return false; } });
    if (!pages.length) { vaoGioLuc = null; return null; }
    vaoGioLuc ??= t;
    const coMoc = webhookCuoi && typeof webhookCuoi === "object";
    const moc = (p) => Math.max(Number(coMoc ? webhookCuoi[p.id] : webhookCuoi) || 0, batDau, vaoGioLuc);
    const im = pages.filter((p) => t - moc(p) >= N.im_lang_ms);
    if (!im.length) return null;
    const phut = Math.round((t - Math.min(...im.map(moc))) / PHUT);
    const ten = im.slice(0, 5).map((p) => esc(String(p.name || p.ten || p.id).slice(0, 40))).join(", ") + (im.length > 5 ? `… (+${im.length - 5})` : "");
    return { so: { phut, pages: im.length }, chu: `⚠️ <b>Bot chat</b>: ${phut} phút chưa nhận webhook nào từ Pancake trong giờ bot chạy — ${im.length} page đang bật: ${ten}. Kiểm tra webhook ở Pancake (URL ở Cài đặt bot › Chạy bot).` };
  }

  async function kiem({ webhookCuoi } = {}) {
    if (dangKiem) return { gui: [], loi: [], bo_qua: "dang_kiem" };
    dangKiem = true;
    const t = now();
    const ket = { gui: [], loi: [] };
    try {
      const viec = [];
      const db = layKho();
      if (db) {
        try {
          if (duocBao("ai_khoa", t)) viec.push(["ai_khoa", loiKhoa(db, t)]);
          if (duocBao("ty_le_loi", t)) viec.push(["ty_le_loi", tyLeLoi(db, t)]);
        } catch (e) { ket.loi.push(`Đọc nhật ký bot: ${e.message}`); }
      }
      const wh = webhookCuoi !== undefined ? webhookCuoi : layWebhookCuoi?.();
      const w = await imLang(t, wh);   // luôn chạy để nhớ lúc vào giờ, kể cả khi chưa được báo lại
      if (duocBao("webhook", t)) viec.push(["webhook", w]);
      for (const [loai, x] of viec) {
        if (!x) continue;
        try { await guiTelegram(x.chu); lanCuoi[loai] = t; ket.gui.push({ loai, so: x.so }); }
        catch (e) { ket.loi.push(`Gửi Telegram (${loai}): ${e.message}`); }
      }
    } finally { dangKiem = false; }
    return ket;
  }

  return { kiem, trangThai: () => ({ lan_cuoi: { ...lanCuoi }, vao_gio_luc: vaoGioLuc }) };
}
