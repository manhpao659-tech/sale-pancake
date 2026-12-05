// BỘ MÁY BOT CHẠY THẬT (docs/BOT-CHAY-THAT.md): webhook Pancake → chống trùng → tin của khách / sale / chính bot →
// gom tin khách nhắn liên tiếp → tin mở đầu → nhánh có số (AI tư vấn luôn) / chưa số (1 câu xin số cố định) → AI → máy kiểm →
// gửi → gắn thẻ → lịch nhắc lại (chặn cứng 23h50 sau tin khách cuối — Facebook chỉ cho nhắn trong 24 giờ).
// Cách tư vấn nằm hết trong "Hướng dẫn cho AI"; ở đây chỉ có an toàn, đo lường, kết nối. Bot CHỈ dừng khi sale vào trả lời.
// Không lưu số điện thoại: chữ tin khách che số trước khi ghi, chỉ giữ cờ co_so.

import { createHash } from "node:crypto";
import { hasPhone, maskAllPhones } from "../../../src/transcript.js";
import { dungPrompt, lamSach } from "../thu-chat.js";
import { SCHEMA_BOT } from "./ai-bot.js";
import { khopMau, chuKhachMoi } from "./mau-tra-loi.js";

const PHUT = 60_000;
export const CUA_SO_MS = (23 * 60 + 50) * PHUT;   // nhắc lại không quá 23 giờ 50 phút sau tin khách cuối
const KHACH_MOI_MS = 3 * 86400000;                // cuộc chat tạo trong 3 ngày (hoặc ≤ 3 tin) = khách mới
const NHO_BINH_LUAN_MS = 7 * 86400000;            // khách bình luận rồi nhắn inbox trong 7 ngày → bot nhận như khách quảng cáo
const ANH_DEM_MS = 12 * 60 * PHUT;                // dùng lại mã ảnh (content_id) đã tải lên Pancake tới 12 giờ — Pancake báo hết hạn thì tự tải lại + gửi lại 1 lần
const VONG_LAI_MS = PHUT;                         // tin bot gửi mà Pancake chưa trả id: nhận ra (theo chữ / ảnh) khi Pancake báo lại
const TOI_DA_AI_NGAY = 30;                        // tối đa 30 lượt AI / cuộc chat / 24 giờ (khách nhắn liên tục) → CẦN NGƯỜI
const ngu = (ms) => new Promise((r) => setTimeout(r, ms));
const tron = (x) => Math.round((x || 0) * 1e6) / 1e6;

// ── Đọc tin Pancake ──
const boHtml = (s) => String(s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
function moTaDinhKem(atts) {
  const loai = (Array.isArray(atts) ? atts : []).map((a) => String(a?.type || "").toLowerCase());
  if (!loai.length || loai.every((t) => t === "system_message")) return null;
  if (loai.some((t) => /audio|voice/.test(t))) return "[Ghi âm]";
  if (loai.some((t) => /sticker/.test(t))) return "[Sticker]";
  if (loai.some((t) => /photo|image/.test(t))) return "[Khách gửi ảnh]";
  if (loai.some((t) => /video/.test(t))) return "[Khách gửi video]";
  return "[Khách gửi tệp]";
}
// Chữ của 1 tin (ưu tiên original_message — message có thể là HTML); tin chỉ có ảnh / ghi âm → mô tả; tin hệ thống → null
export function chuCua(m) {
  const t = String(m?.original_message != null && String(m.original_message).trim() ? m.original_message : boHtml(m?.message)).trim();
  return t ? t.slice(0, 2000) : moTaDinhKem(m?.attachments);
}
const chuan = (s) => boHtml(s).toLowerCase().replace(/\s+/g, " ").trim();
const chuThuan = (m) => String(m?.original_message != null && String(m.original_message).trim() ? m.original_message : boHtml(m?.message)).trim();
const coAnh = (m) => (Array.isArray(m?.attachments) ? m.attachments : []).some((a) => /photo|image/i.test(String(a?.type || "")));
// Lệnh dừng giữa lượt (tắt khẩn / tắt page / sale vào) — không phải lỗi, không gắn BOT LỖI
class DungLuot extends Error {}
const thoiGian = (s) => { if (!s) return NaN; const x = String(s); return Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(x) ? x : `${x}Z`); };

// Giờ chạy (giờ Việt Nam). Qua đêm (vd 20:00 → 02:00) cũng được.
export function trongGio(gio, t) {
  if (gio?.kieu !== "lich") return true;
  const vn = new Date(t + 7 * 3600000);
  const hm = vn.getUTCHours() * 60 + vn.getUTCMinutes();
  const p = (s) => { const [h, m] = String(s || "0:0").split(":").map(Number); return h * 60 + m; };
  const tu = p(gio.tu), den = p(gio.den);
  return tu <= den ? hm >= tu && hm < den : hm >= tu || hm < den;
}
// Bật dần: % khách mới bot nhận (chia theo băm id cuộc chat — cùng 1 khách luôn cùng nhóm)
export function trongTyLe(convId, tyLe = 100) {
  if (tyLe >= 100) return true;
  if (tyLe <= 0) return false;
  return createHash("sha256").update(String(convId)).digest().readUInt16BE(0) % 100 < tyLe;
}
// Chế độ "Chỉ trả lời người thử": khớp tên Facebook (không phân biệt hoa thường) hoặc ID
export function laNguoiThu(ds, { ten, ids = [] }) {
  const nt = (Array.isArray(ds) ? ds : []).map((x) => String(x || "").trim().toLowerCase()).filter(Boolean);
  const t = String(ten || "").trim().toLowerCase();
  return nt.some((x) => (t && x === t) || ids.some((id) => id && String(id).toLowerCase() === x));
}
// Bot có trả lời được không: API key (mọi chế độ) · gói Claude (CHỈ chế độ "Chỉ người thử" — thử nội bộ) · chế độ Không dùng AI
const coAi = (cfg, g) => cfg.co_khoa !== false || cfg.cai_dat?.chung?.model === "khong_ai" || (g?.che_do === "thu" && cfg.co_goi === true);
const tinTuDong = (m) => { const f = m?.from || {}; return Boolean(f.ai_generated || f.is_automated || /bot|^pos$/i.test(String(f.admin_name || "").trim())); };

// nguon: { cauHinh() → { bat, cai_dat, page, kich_ban }, trangPage(id) → { id, name, token }, quyTrinh(spId) → { trang_thai, noi_dung },
//          mau(spId, cau) → [ví dụ sale], docAnh(spId, anhId) → { buf, loai } }
export function createBotMay({ kho, pancake, ai, nguon, now = Date.now, log = console, henGio = setTimeout, boHen = clearTimeout,
  toiDaAi = 6, choVongLaiMs = 4000, choLaiMs = 3000 }) {
  let webhookCuoi = null, cfgDem = null, donCuoi = 0;
  const khoa = new Map();        // conv → đuôi hàng (mỗi cuộc chat chạy tuần tự)
  const dangChay = new Set();    // việc đang chạy (cho())
  const henGom = new Map();      // conv → hẹn giờ gom tin
  const vuaGui = new Map();      // conv → [{ chu? | anh: số ảnh, luc }] — chỉ tin Pancake CHƯA trả id (có id thì nhận theo id)
  const dangGui = new Map();     // conv → số lệnh gửi đang chờ Pancake trả lời
  const blDang = new Set();      // cuộc bình luận đang xử lý (2 webhook cùng lúc không trả lời 2 lần)
  const idKhop = new Set();      // page đã thấy id Pancake trả khi gửi = id tin trong webhook → nhận tin vọng lại theo id, thôi so chữ
  const nghiSale = new Set();    // cuộc chat có tin page lạ đang xét (có thể là sale) → tạm không gửi gì
  const khoaNhan = new Map();    // conv → đuôi hàng xử lý webhook (tin cùng cuộc chat xử lý tuần tự)
  const anhDem = new Map();      // `${page}|${anh}` → { id, luc }
  const theDem = new Map();      // page → { luc, ds }
  const hcDem = new Map();       // page → { luc, ds } (60 cuộc chat gần nhất: ad_ids, inserted_at)
  const daBao = new Set();
  const dangNhan = new Set();    // id tin đang xử lý
  const daHoiAd = new Map();     // `${page}|${ad}` → lúc hỏi tên quảng cáo
  let dangAi = 0;
  const choAi = [];

  const nk = (luc, page, conv, loai, duLieu = {}) => kho.ghiNhatKy(luc, page, conv, loai, duLieu);
  const theo = (p) => { dangChay.add(p); p.finally(() => dangChay.delete(p)).catch(() => {}); return p; };
  function tuanTu(conv, fn) {
    const p = (khoa.get(conv) || Promise.resolve()).then(fn);
    const duoi = p.catch(() => {});
    khoa.set(conv, duoi);
    duoi.then(() => { if (khoa.get(conv) === duoi) khoa.delete(conv); });
    return theo(p);
  }
  async function voiAi(fn) {   // giới hạn số lượt AI chạy cùng lúc (cả máy)
    while (dangAi >= toiDaAi) await new Promise((r) => choAi.push(r));
    dangAi++;
    try { return await fn(); } finally { dangAi--; choAi.shift()?.(); }
  }
  async function cauHinh() {
    if (cfgDem && now() - cfgDem.luc < 5000) return cfgDem.v;
    const v = await nguon.cauHinh();
    cfgDem = { luc: now(), v };
    return v;
  }
  const conHan = (y) => now() - y.luc < VONG_LAI_MS;
  function nhoGui(conv, x) {
    const muc = { ...x, luc: now() };
    vuaGui.set(conv, [...(vuaGui.get(conv) || []).filter(conHan), muc].slice(-20));
    return muc;
  }
  function boNho(conv, muc) {
    const ds = (vuaGui.get(conv) || []).filter((y) => y !== muc && conHan(y));
    if (ds.length) vuaGui.set(conv, ds); else vuaGui.delete(conv);
  }
  // Tin vọng lại khớp theo id → page này id gửi = id webhook (biết rồi thì không cần so chữ nữa)
  function khopId(conv, pageId, id) {
    const ds = vuaGui.get(conv) || [];
    const muc = ds.find((y) => y.id && y.id === String(id));
    if (!muc) return;
    idKhop.add(String(pageId));
    if (muc.anh > 1) { muc.anh--; muc.id = null; } else boNho(conv, muc);
  }
  // Có id rồi: page đã biết id khớp → bỏ mục so chữ; chưa biết → giữ để so chữ / ảnh (id gửi có thể khác id webhook)
  function daCoId(ct, muc, id) {
    if (idKhop.has(String(ct.page.id))) { if (muc.anh > 1) muc.anh--; else boNho(ct.hc.conv_id, muc); }
    else muc.id = String(id);
  }
  // Tin page khớp 1 tin bot vừa gửi (cùng chữ, hoặc là ảnh khi bot vừa gửi ảnh) → của bot
  function laVongLai(conv, m) {
    const ds = (vuaGui.get(conv) || []).filter(conHan);
    const c = chuan(chuThuan(m));
    const muc = c ? ds.find((y) => y.chu && chuan(y.chu) === c) : coAnh(m) ? ds.find((y) => y.anh > 0) : null;
    if (!muc) return false;
    if (muc.anh > 1) muc.anh--; else boNho(conv, muc);
    kho.ghiTinBot(m.id, conv, now());
    return true;
  }
  async function voiDangGui(conv, fn) {
    dangGui.set(conv, (dangGui.get(conv) || 0) + 1);
    try { return await fn(); } finally { const n = (dangGui.get(conv) || 1) - 1; if (n > 0) dangGui.set(conv, n); else dangGui.delete(conv); }
  }

  // ── Webhook ──
  async function nhanWebhook(p) {
    webhookCuoi = now();
    if (!p || p.event_type !== "messaging") return { bo: "khong_phai_tin" };
    const c = p.data?.conversation || {}, m = p.data?.message || {};
    const pageId = String(m.page_id || p.page_id || c.page_id || "");
    const convId = String(c.id || m.conversation_id || "");
    if (!pageId || !convId || !m.id) return { bo: "thieu" };
    const cfg = await cauHinh();
    const g = cfg.page?.[pageId];
    if (!g || !g.che_do || g.che_do === "tat" || !g.kich_ban_id) return { bo: "page_tat" };   // page tắt: không lưu gì
    if (kho.coTin(m.id) || dangNhan.has(m.id)) {   // Pancake gửi lại / gửi 2 lần cùng lúc / tin bot vọng lại đúng id
      if (String(m.from?.id) === pageId && kho.laTinBot(m.id)) khopId(convId, pageId, m.id);
      return { bo: "trung" };
    }
    dangNhan.add(m.id);
    try { return await phanLoai({ p, c, m, pageId, convId, cfg, g }); } finally { dangNhan.delete(m.id); }
  }
  function phanLoai({ p, c, m, pageId, convId, cfg, g }) {
    if (String(c.type || m.type || "").toUpperCase() === "COMMENT") return binhLuan({ p, m, pageId, convId, cfg, g, t: now() });
    // Tin của page: xét ngay (không xếp sau tin khách đang chờ Pancake) để sale vào là bot dừng liền
    if (String(m.from?.id) === pageId) return tinTrang({ m, pageId, convId, t: now() });
    // Tin khách cùng cuộc chat: tuần tự (gom tin đúng, không trả lời 2 lượt khi máy bận)
    const p2 = (khoaNhan.get(convId) || Promise.resolve()).then(() => tinKhach({ c, m, pageId, convId, cfg, g, t: now() }));
    const duoi = p2.catch(() => {});
    khoaNhan.set(convId, duoi);
    duoi.then(() => { if (khoaNhan.get(convId) === duoi) khoaNhan.delete(convId); });
    return p2;
  }

  // Tin của page: tin bot vừa gửi (Pancake báo lại) / tin tự động / SALE vào trả lời → bot dừng
  async function tinTrang({ m, pageId, convId, t }) {
    const hc = kho.hoiThoai(convId);
    if (!hc) return { bo: "truoc_khach" };   // lời chào của quảng cáo trước khi khách nhắn
    const chu = chuCua(m);
    if (chu == null) return { bo: "he_thong" };   // tin hệ thống của page
    const laBot = () => {
      if (kho.laTinBot(m.id)) { khopId(convId, pageId, m.id); return true; }
      return kho.coTin(m.id) || laVongLai(convId, m);
    };
    if (laBot()) return { bo: "tin_bot" };
    // Bot đang gửi / vừa gửi cho cuộc này: webhook có thể tới trước khi lệnh gửi trả id → hỏi lại mỗi 100 ms (tối đa ~4 giây),
    // trong lúc xét thì bot tạm không gửi gì (nếu là sale thì không chen thêm tin). Tin có admin_id (người bấm gửi trong Pancake)
    // mà không khớp tin bot nào → sale luôn. Không có lệnh gửi nào → quyết ngay.
    const nguoiGui = Boolean(m.from?.admin_id || m.from?.uid);
    if (!nguoiGui && choVongLaiMs && (dangGui.get(convId) || (vuaGui.get(convId) || []).some((y) => now() - y.luc < 5000) || now() - (hc.tin_cuoi_trang || 0) < 5000)) {
      nghiSale.add(convId);
      try {
        for (let da = 0; da < choVongLaiMs; da += 100) {
          await ngu(100);
          if (laBot()) return { bo: "tin_bot" };
        }
      } finally { nghiSale.delete(convId); }
    }
    if (tinTuDong(m) || !hc.tin_cuoi_khach) { kho.ghiTin(m.id, convId, "bot", maskAllPhones(chu), t); return { bo: "tu_dong" }; }
    kho.ghiTin(m.id, convId, "sale", maskAllPhones(chu), t);
    kho.trangNhan(convId, t);
    await saleVao(convId, pageId, t);
    return { ok: "sale_vao" };
  }
  async function saleVao(conv, pageId, t) {
    const cfg = await cauHinh();
    const phut = cfg.cai_dat?.sale_vao?.bat_lai_sau_phut ?? 30;
    const den = phut > 0 ? t + phut * PHUT : null;   // mỗi tin sale lại lùi giờ bật lại → không chen vào lúc sale đang xử lý
    kho.datGiu(conv, "nguoi", den, t);
    kho.datBuoc(conv, "ai", t);   // sale đã chào → bật lại thì không gửi tin mở đầu giữa cuộc chat
    for (const loai of ["nhac", "tra_loi", "bat_lai"]) kho.huyHen(conv, loai);
    boHen(henGom.get(conv)); henGom.delete(conv);
    if (den) kho.themHen(conv, "bat_lai", den, {});
    nk(t, pageId, conv, "sale_vao", { den });
  }

  async function thongTinHc(pageId, convId, moi = false) {
    const tim = (ds) => ds.find((x) => x.id === convId) || null;
    const c = hcDem.get(pageId);
    if (c?.dang) { const ds = await c.dang.catch(() => null); if (ds && tim(ds)) return tim(ds); }   // lệnh đang chạy của khách khác
    else if (!moi && c?.ds && now() - c.luc < 15000 && tim(c.ds)) return tim(c.ds);
    const dang = (async () => {
      const page = await nguon.trangPage(pageId);
      if (!page?.token) throw new Error("Page chưa có token Pancake");
      let ds = await pancake.hoiThoaiGan(pageId, page.token);
      if (!tim(ds) && ds.length >= 60) ds = [...ds, ...(await pancake.hoiThoaiGan(pageId, page.token, { sau: ds[ds.length - 1].id }))];   // đợt khách đông
      return ds;
    })();
    hcDem.set(pageId, { ...c, dang });
    try {
      const ds = await dang;
      hcDem.set(pageId, { luc: now(), ds });
      return tim(ds);
    } catch (e) { hcDem.set(pageId, { ...c, dang: null }); throw e; }
  }

  // Tên quảng cáo cho màn Quảng cáo → sản phẩm (chạy nền, lỗi bỏ qua; mỗi ad hỏi tối đa 1 lần / 6 giờ)
  function layTenAd(pageId, adId) {
    const kh = `${pageId}|${adId}`;
    if (!pancake.tenQuangCao || (daHoiAd.get(kh) || 0) > now() - 6 * 3600000) return;
    daHoiAd.set(kh, now());
    if (daHoiAd.size > 5000) daHoiAd.clear();
    theo((async () => {
      const page = await nguon.trangPage(pageId);
      if (!page?.token) return;
      const ten = (await pancake.tenQuangCao(pageId, page.token, [adId]))[adId];
      if (ten?.ten) kho.datTenAd(pageId, adId, ten.chien_dich ? `${ten.ten} · ${ten.chien_dich}` : ten.ten);
    })()).catch(() => {});
  }

  // Tin của khách
  async function tinKhach({ c, m, pageId, convId, cfg, g, t }) {
    const goc = chuCua(m);
    if (goc == null) return { bo: "he_thong" };
    const coSo = Boolean(m.has_phone || (Array.isArray(m.phone_info) && m.phone_info.length) || hasPhone(goc));
    const ten = String(m.from?.name || c.from?.name || "").slice(0, 120);
    const khachKey = m.from?.page_customer_id || m.from?.id || c.from?.id;
    const cd = cfg.cai_dat || {};
    const boQua = (lyDo) => {
      if (!kho.coNhatKy(convId, "bo_qua", `"${lyDo}"`)) nk(t, pageId, convId, "bo_qua", { ly_do: lyDo, ten });
      return { bo: lyDo };
    };
    if (cfg.bat === false) return boQua("tat_khan");
    if (!coAi(cfg, g)) return boQua("chua_co_khoa");   // chưa có khoá AI cho chế độ này → không bắt đầu (khỏi gắn BOT LỖI lên khách)
    let hc = kho.hoiThoai(convId);
    // Chế độ thử: người trong danh sách, hoặc cuộc chat đã nhắn mã thử (#thu) — khỏi phải thêm tên từng người
    const maThu = String(cd.chung?.ma_thu || "").trim().toLowerCase();
    const nhanMaThu = Boolean(maThu && goc.toLowerCase().includes(maThu));
    if (g.che_do === "thu" && !hc?.la_thu && !nhanMaThu && !laNguoiThu(cd.chung?.nguoi_thu, { ten, ids: [m.from?.id, c.from?.id, m.from?.page_customer_id] })) return { bo: "nguoi_thu" };
    const ngoaiGio = !trongGio(cd.gio_chay, t);
    if (!hc && ngoaiGio) return boQua("ngoai_gio");
    if (!hc) {
      // Cuộc chat MỚI với bot → xét có bắt đầu không (chế độ thử: người thử luôn được)
      let info = null, loiDoc = null;
      for (let lan = 0; lan < 2; lan++) {   // Pancake lỗi / danh sách chưa kịp có cuộc mới → hỏi lại 1 lần sau 3 giây
        try { info = await thongTinHc(pageId, convId, lan > 0); loiDoc = null; } catch (e) { loiDoc = e; }
        if (info || g.che_do !== "tat_ca") break;
        if (lan === 0 && choLaiMs) await ngu(choLaiMs);
      }
      if (loiDoc) nk(t, pageId, convId, "loi", { buoc: "hoi_thoai", loi: String(loiDoc.message).slice(0, 300) });
      if (g.che_do === "tat_ca") {
        const daBl = kho.daBinhLuan(pageId, String(khachKey || ""), t - NHO_BINH_LUAN_MS);
        if (!daBl && loiDoc) return boQua("khong_doc_duoc_pancake");
        const moi = daBl || Boolean(info && (info.message_count <= 3 || t - thoiGian(info.inserted_at) <= KHACH_MOI_MS));
        if (!moi) return boQua("khach_cu");
        if (cd.chung?.kich_hoat !== "khach_moi" && !daBl && !info?.ad_ids?.length) return boQua("khong_quang_cao");
        if (!trongTyLe(convId, cd.chung?.ty_le ?? 100)) return boQua("ty_le");
      }
      const adId = info?.ad_ids?.[0] || null;
      const spId = (adId && g.quang_cao?.[adId]) || g.kich_ban_id;
      hc = kho.taoHoiThoai({ conv_id: convId, page_id: pageId, khach_id: c.from?.id || m.from?.id, khach_ten: ten,
        page_customer_id: m.from?.page_customer_id, ad_id: adId, sp_id: spId }, t);
      if (adId) layTenAd(pageId, adId);
    }
    if (nhanMaThu && !hc.la_thu) { kho.datLaThu(convId); hc = kho.hoiThoai(convId); nk(t, pageId, convId, "thu_bat", { ten }); }
    const t2 = now();   // sau khi chờ Pancake (cuộc mới) — các tin khách cùng cuộc chat giữ đúng thứ tự
    kho.ghiTin(m.id, convId, "khach", maskAllPhones(goc), t2);
    kho.khachNhan(convId, t2, coSo);
    if (coSo && !hc.co_so) nk(t, pageId, convId, "co_so", {});
    nk(t, pageId, convId, "khach_nhan", { co_so: coSo });
    kho.huyHen(convId, "nhac");   // khách trả lời → hết chuỗi nhắc cũ
    if (ngoaiGio) return boQua("ngoai_gio");   // ngoài giờ: vẫn ghi tin (AI đọc được lần sau), không trả lời
    if (hc.giu === "nguoi") {
      if (!(hc.tam_dung_den && hc.tam_dung_den <= t)) return { bo: "sale_giu" };
      kho.datGiu(convId, "bot", null, t);
      nk(t, pageId, convId, "bat_lai", { tay: false });
    }
    henTraLoi(convId, now() + Math.max(0, Number(cd.chung?.gom_giay ?? 8)) * 1000);
    return { ok: "cho_tra_loi" };
  }
  function henTraLoi(conv, luc, duLieu = {}) {
    kho.huyHen(conv, "tra_loi");
    kho.themHen(conv, "tra_loi", luc, duLieu);
    boHen(henGom.get(conv));
    henGom.set(conv, henGio(() => { henGom.delete(conv); tick().catch((e) => log.error?.("[bot] tick:", e.message)); }, Math.max(0, luc - now())));
  }

  // ── Hẹn giờ: trả lời (sau khi gom tin) / nhắc lại / bật lại bot sau khi sale vào ──
  let dangTick = false, tickLai = false;
  async function tick() {
    if (dangTick) { tickLai = true; return; }
    dangTick = true;
    try {
      do {
        tickLai = false;
        for (const h of kho.henDen(now(), 100)) {
          kho.nhanHen(h.id);   // "đang chạy" (SQLite đồng bộ → lượt tick sau không lấy lại; máy chết giữa chừng → mở lại chạy lại)
          theo(xuLyHen(h)).catch((e) => log.error?.(`[bot] hẹn ${h.loai} ${h.conv_id}: ${e.message}`)).finally(() => kho.xongHen(h.id));
        }
      } while (tickLai);
      for (const [conv, ds] of vuaGui) { const con = ds.filter(conHan); if (con.length) vuaGui.set(conv, con); else vuaGui.delete(conv); }
      if (now() - donCuoi > 86400000) { donCuoi = now(); kho.don(now()); }
    } finally { dangTick = false; }
  }
  async function xuLyHen(h) {
    const conv = h.conv_id;
    if (h.loai === "tra_loi") return tuanTu(conv, () => luot(conv, h.du_lieu || {}));
    if (h.loai === "nhac") return tuanTu(conv, () => nhac(conv, h.du_lieu || {}));
    if (h.loai === "bat_lai") {
      const hc = kho.hoiThoai(conv);
      if (hc?.giu !== "nguoi" || !hc.tam_dung_den || hc.tam_dung_den > now()) return;
      kho.datGiu(conv, "bot", null, now());
      nk(now(), hc.page_id, conv, "bat_lai", { tay: false });
      if ((hc.tin_cuoi_khach || 0) > (hc.tin_cuoi_trang || 0) && now() - hc.tin_cuoi_khach < CUA_SO_MS) henTraLoi(conv, now());   // khách nhắn mà sale chưa trả lời
    }
  }

  // Mọi thứ 1 lượt cần: cấu hình, page, sản phẩm (theo ad hoặc theo page), quy trình. null = không chạy (đã ghi lý do).
  async function nguCanh(hc) {
    const t = now();
    const cfg = await cauHinh();
    const cd = cfg.cai_dat || {};
    const g = cfg.page?.[hc.page_id];
    const bo = (lyDo) => { nk(t, hc.page_id, hc.conv_id, "bo_qua", { ly_do: lyDo }); return null; };
    if (cfg.bat === false) return bo("tat_khan");
    if (!g || !g.che_do || g.che_do === "tat") return null;
    if (!coAi(cfg, g)) return bo("chua_co_khoa");
    // Chế độ thử: chỉ cuộc chat của người thử (đổi page từ "mọi khách" sang "thử" thì khách thật không nhận bản nháp)
    if (g.che_do === "thu" && !hc.la_thu && !laNguoiThu(cd.chung?.nguoi_thu, { ten: hc.khach_ten, ids: [hc.khach_id, hc.page_customer_id] })) return bo("nguoi_thu");
    if (!trongGio(cd.gio_chay, t)) return bo("ngoai_gio");
    const ds = cfg.kich_ban || [];
    const k = ds.find((x) => x.id === hc.sp_id) || ds.find((x) => x.id === g.kich_ban_id);
    if (!k) return bo("khong_san_pham");
    const qt = await nguon.quyTrinh(k.id);
    if (!qt?.noi_dung) return bo("chua_quy_trinh");
    if (g.che_do === "tat_ca" && (k.trang_thai !== "da_duyet" || qt.trang_thai !== "da_duyet")) return bo("chua_duyet");
    const page = await nguon.trangPage(hc.page_id);
    if (!page?.token) { nk(t, hc.page_id, hc.conv_id, "loi", { buoc: "token", loi: "Page chưa có token Pancake" }); return null; }
    const chung = ds.find((x) => x.id !== k.id && String(x.ten || "").startsWith("📌"));
    return { cfg, cd, g, k, nd: qt.noi_dung, page, chung, hc };
  }

  // 1 lượt trả lời sau khi gom tin
  async function luot(conv, d = {}) {
    let hc = kho.hoiThoai(conv);
    if (!hc || hc.giu === "nguoi") return;
    const den = hc.tin_cuoi_khach || 0;
    if ((hc.xu_ly_den || 0) >= den) return;   // đã trả lời tới tin này
    if (now() - den > CUA_SO_MS) {   // tin khách quá 24 giờ (máy chủ tắt lâu / bật lại tay): Facebook chặn, câu trả lời đã cũ
      kho.datXuLyDen(conv, den);
      nk(now(), hc.page_id, conv, "bo_qua", { ly_do: "qua_24h" });
      return;
    }
    let ct;
    try { ct = await nguCanh(hc); }
    catch (e) {   // Bộ não / kho lỗi → ghi lỗi (cảnh báo Telegram đếm được), hẹn lại sau 2 phút, tối đa 3 lần
      nk(now(), hc.page_id, conv, "loi", { buoc: "bo_nao", loi: String(e?.message || e).slice(0, 300) });
      if ((d.lan || 0) < 3) kho.themHen(conv, "tra_loi", now() + 2 * PHUT, { lan: (d.lan || 0) + 1 });
      return;
    }
    if (!ct) return;
    try {
      if (hc.buoc === "moi") {
        const t0 = now();
        kho.datBuoc(conv, "ai", t0);   // đặt trước khi gửi: gửi lỗi giữa chừng thì không gửi lại từ đầu (khách nhận trùng)
        const n = await guiKhoi(ct, ct.nd.mo_dau || []);
        if (n) nk(now(), hc.page_id, conv, "mo_dau", { so_khoi: n, ms: now() - t0 });
        hc = kho.hoiThoai(conv);
        if (hc.giu === "nguoi") return;   // sale vào giữa lúc gửi
        // Chưa có số → 1 câu xin số cố định rồi chờ khách; có số → AI tư vấn luôn
        if (!hc.co_so && (ct.nd.mo_dau_xin_so || []).length) {
          await guiKhoi(ct, ct.nd.mo_dau_xin_so);
          nk(now(), hc.page_id, conv, "xin_so", {});
          lenLichNhac(ct, kho.hoiThoai(conv));
          return;
        }
      }
      await luotAi(ct, kho.hoiThoai(conv));
    } catch (e) { if (!(e instanceof DungLuot)) await baoLoi(ct, conv, "gui", e); }
    finally { kho.datXuLyDen(conv, den); }   // tin khách tới trong lúc đang gửi (sau mốc den) → lượt sau
  }
  // Kiểm ngay trước MỖI lệnh gửi: tắt khẩn / tắt page / sale vào giữa lúc AI đang viết hay đang gửi dở → dừng cả lượt
  async function kiemTruocGui(ct) {
    const cfg = await cauHinh();
    const g = cfg.page?.[ct.hc.page_id];
    if (cfg.bat === false || !g || !g.che_do || g.che_do === "tat") throw new DungLuot("bot đã tắt");
    if (kho.hoiThoai(ct.hc.conv_id)?.giu === "nguoi") throw new DungLuot("sale đang giữ");
    // Đang xét 1 tin page lạ (có thể sale vừa nhắn) → đợi xét xong rồi kiểm lại
    for (let i = 0; nghiSale.has(ct.hc.conv_id) && i < 60; i++) await ngu(100);
    if (kho.hoiThoai(ct.hc.conv_id)?.giu === "nguoi") throw new DungLuot("sale đang giữ");
  }

  // Gửi các khối cố định (tin mở đầu, câu xin số, tin nhắc cố định) đúng thứ tự; ảnh liền nhau gom thành 1 album
  async function guiKhoi(ct, khoi) {
    const album = ct.cd.chung?.gui_anh !== "tung_anh";
    let n = 0;
    for (let i = 0; i < khoi.length; i++) {
      if (kho.hoiThoai(ct.hc.conv_id)?.giu === "nguoi") break;   // sale vào giữa chừng → dừng
      const x = khoi[i];
      if (x?.loai === "anh") {
        const nhom = [{ id: x.id }];
        if (album) while (khoi[i + 1]?.loai === "anh" && nhom.length < 10) nhom.push({ id: khoi[++i].id });
        if (await guiAnh(ct, nhom)) n++;
        continue;
      }
      const chu = String(x?.mn || "").replace(/\{ten_khach\}/g, ct.hc.khach_ten || "").trim();
      if (!chu) continue;
      await guiChu(ct, chu);
      n++;
    }
    return n;
  }
  const idTam = (conv) => `bot-${conv}-${now()}-${Math.random().toString(36).slice(2, 8)}`;
  async function guiChu(ct, chu) {
    const conv = ct.hc.conv_id;
    await kiemTruocGui(ct);
    const muc = nhoGui(conv, { chu });
    let id;
    try { id = await voiDangGui(conv, () => pancake.guiChu(ct.page.id, conv, ct.page.token, chu)); }
    catch (e) { boNho(conv, muc); throw e; }
    if (id) daCoId(ct, muc, id);
    const t = now();
    kho.ghiTin(id || idTam(conv), conv, "bot", chu, t);
    if (id) kho.ghiTinBot(id, conv, t);
    kho.trangNhan(conv, t);
    return id;
  }
  async function taiAnh(ct, anhId, moi = false) {
    const key = `${ct.page.id}|${anhId}`;
    const c = anhDem.get(key);
    if (!moi && c && now() - c.luc < ANH_DEM_MS) return c.dang;
    const dang = (async () => {
      const f = await nguon.docAnh(ct.k.id, anhId);
      if (!f) { nk(now(), ct.page.id, ct.hc.conv_id, "loi", { buoc: "anh", loi: `Không đọc được ảnh ${anhId} của sản phẩm` }); return null; }
      return pancake.taiAnh(ct.page.id, ct.page.token, { buf: f.buf, loai: f.loai, ten: `${anhId}.${(f.loai || "image/jpeg").split("/")[1] || "jpg"}` });
    })();
    anhDem.set(key, { dang, luc: now() });
    try { const id = await dang; if (!id) anhDem.delete(key); return id; }
    catch (e) { anhDem.delete(key); throw e; }
  }
  async function guiAnh(ct, ds) {
    const conv = ct.hc.conv_id;
    const tai = async (moi) => (await Promise.all(ds.map((a) => taiAnh(ct, a.id, moi)))).filter(Boolean);
    let ids = await tai(false);
    if (!ids.length) return false;
    await kiemTruocGui(ct);
    // Facebook có thể tách album thành nhiều tin (mỗi ảnh 1 id, Pancake chỉ trả 1) → nhớ số ảnh để nhận các tin vọng lại còn lại
    const muc = nhoGui(conv, { anh: ids.length });
    let id;
    try { id = await voiDangGui(conv, () => pancake.guiAnh(ct.page.id, conv, ct.page.token, ids)); }
    catch (e) {
      if (!/upload|attachment|content/i.test(`${e.message} ${e.code || ""}`)) { boNho(conv, muc); throw e; }
      ids = await tai(true);   // content_id hết hạn → tải lại 1 lần
      if (!ids.length) { boNho(conv, muc); return false; }
      muc.anh = ids.length;
      id = await voiDangGui(conv, () => pancake.guiAnh(ct.page.id, conv, ct.page.token, ids));
    }
    if (id) daCoId(ct, muc, id);
    const t = now();
    const ten = ds.map((a) => a.ten || (ct.k.anh || []).find((x) => x.id === a.id)?.ten || "ảnh").join(", ");
    kho.ghiTin(id || idTam(conv), conv, "bot", `[Ảnh: ${ten}]`, t);
    if (id) kho.ghiTinBot(id, conv, t);
    kho.trangNhan(conv, t);
    return true;
  }

  // Lượt AI (trả lời khách, hoặc tin nhắc lại kiểu AI khi có nhac). Máy kiểm chặn → AI viết lại 1 lần → vẫn sai: không gửi, CẦN NGƯỜI.
  async function luotAi(ct, hc, nhacLai = null) {
    const conv = hc.conv_id, t0 = now();
    const tin = kho.tinGanNhat(conv, 30);
    if (!tin.some((x) => x.ai === "khach")) return;
    // Trả lời mẫu (0đ, không gọi AI): khách hỏi trúng từ khoá anh đã duyệt; mỗi mẫu 1 lần / cuộc chat — hỏi lại thì AI trả lời.
    // Đứng trước trần tiền: hết ngân sách AI thì câu hay hỏi vẫn được trả lời.
    const dsMau = Array.isArray(ct.nd.mau_tra_loi) ? ct.nd.mau_tra_loi : [];
    if (!nhacLai && dsMau.length) {
      const daDung = dsMau.filter((m) => m?.id && kho.coNhatKy(conv, "mau_tra_loi", `"id":"${m.id}"`)).map((m) => m.id);
      const mau = khopMau(chuKhachMoi(tin), dsMau, { coSo: Boolean(hc.co_so), daDung });
      if (mau) {
        const n = await guiKhoi(ct, mau.noi_dung);
        if (n) {
          nk(now(), hc.page_id, conv, "mau_tra_loi", { id: mau.id, ten: String(mau.ten || "").slice(0, 80), so_khoi: n });
          if (hc.co_so) await ganThe(ct, [ct.cd.the?.co_so || "ĐÃ CÓ SỐ"]);
          lenLichNhac(ct, kho.hoiThoai(conv));
          return;
        }
      }
    }
    // Chế độ Không dùng AI: không có mẫu khớp → sale trả lời (CẦN NGƯỜI + để chưa đọc); tin nhắc kiểu AI bỏ qua
    if (ct.cd.chung?.model === "khong_ai") {
      if (nhacLai) { nk(now(), hc.page_id, conv, "nhac_bo", { buoc: nhacLai.i, ly_do: "khong_ai" }); return; }
      await ganThe(ct, [ct.cd.the?.can_nguoi || "CẦN NGƯỜI"]);
      await danhDau(ct, false);
      if (!kho.coNhatKy(conv, "can_nguoi", '"khong_ai"')) nk(now(), hc.page_id, conv, "can_nguoi", { ly_do: "khong_ai" });
      lenLichNhac(ct, kho.hoiThoai(conv));   // bot vẫn giữ cuộc chat: tin nhắc chạy tiếp tới khi có NGƯỜI nhắn
      return;
    }
    // Trần chi phí AI / ngày (giờ VN): chạm trần → không gọi AI; khách đang cần trả lời → CẦN NGƯỜI cho sale
    const tran = Number(ct.cd.chung?.tran_usd_ngay) || 0;
    if (tran > 0) {
      const dauNgay = Math.floor((t0 + 7 * 3600000) / 86400000) * 86400000 - 7 * 3600000;
      if (kho.usdTu(dauNgay) >= tran) {
        if (nhacLai) { nk(now(), hc.page_id, conv, "nhac_bo", { buoc: nhacLai.i, ly_do: "het_tran_chi_phi" }); return; }
        if (!kho.coNhatKy(conv, "can_nguoi", '"het_tran_chi_phi"')) {
          await ganThe(ct, [ct.cd.the?.can_nguoi || "CẦN NGƯỜI"]);
          await danhDau(ct, false);
          nk(now(), hc.page_id, conv, "can_nguoi", { ly_do: "het_tran_chi_phi" });
        }
        lenLichNhac(ct, kho.hoiThoai(conv));
        return;
      }
    }
    if (!nhacLai && kho.demNhatKy(conv, "ai_tra_loi", t0 - 86400000) >= TOI_DA_AI_NGAY) {   // khách nhắn liên tục: dừng AI, báo sale
      if (!kho.coNhatKy(conv, "can_nguoi", '"qua_nhieu_luot"')) {
        await ganThe(ct, [ct.cd.the?.can_nguoi || "CẦN NGƯỜI"]);
        await danhDau(ct, false);
        nk(now(), hc.page_id, conv, "can_nguoi", { ly_do: "qua_nhieu_luot" });
      }
      lenLichNhac(ct, kho.hoiThoai(conv));
      return;
    }
    const cau = tin.filter((x) => x.ai === "khach").slice(-2).map((x) => x.chu).join(" ").slice(0, 500);
    let mau = [];
    try { mau = (await nguon.mau(ct.k.id, cau)) || []; } catch { /* không có ví dụ vẫn chạy */ }
    const coSo = Boolean(hc.co_so);
    let { system, prompt } = dungPrompt({ k: ct.k, chung: ct.chung, noiDung: ct.nd, tin, mau, caiDat: ct.cd, thu: false, coSo });
    if (nhacLai) {
      const gio = nhacLai.sau >= 60 ? `${Math.round(nhacLai.sau / 6) / 10} giờ` : `${nhacLai.sau} phút`;
      prompt += `\n\nĐÂY LÀ TIN NHẮC LẠI (khách im lặng khoảng ${gio} từ tin cuối), không phải trả lời câu mới. ${nhacLai.goi_y ? `Gợi ý cho lần nhắc này: ${nhacLai.goi_y}. ` : ""}`
        + `${nhacLai.giam ? `Được nói ưu đãi giảm tối đa ${nhacLai.giam}%.` : "KHÔNG hứa giảm giá / ưu đãi mới."} 1–2 tin ngắn, tự nhiên, không chào lại. Trả JSON đúng schema.`;
    }
    // tiet_kiem: Haiku viết trước, bị máy kiểm chặn thì Sonnet viết lại (đa số lượt theo giá Haiku)
    const cheDoModel = ct.cd.chung?.model;
    const modelLan = (lan) => (cheDoModel === "haiku" ? "haiku" : cheDoModel === "tiet_kiem" ? (lan === 0 ? "haiku" : "sonnet") : "sonnet");
    let usd = 0, r = null, kq = null, lan = 0;
    for (; lan < 2; lan++) {
      const model = modelLan(lan);
      try { r = await voiAi(() => ai.goi({ system, prompt, schema: SCHEMA_BOT, model, cheDo: ct.g.che_do, suyNghi: ct.cd.chung?.suy_nghi === true })); }
      catch (e) { if (lan === 0 || !kq) throw e; break; }   // lần viết lại lỗi → coi như vẫn bị chặn (giữ tiền lần đầu)
      usd += r.usd || 0;
      kq = lamSach(r.data, { k: ct.k, noiDung: ct.nd, ds: tin, caiDat: ct.cd, coSo });
      if (kq.tin.length && !kq.kiem.length) break;
      prompt += `\n\nBẢN VỪA VIẾT BỊ MÁY KIỂM CHẶN: ${kq.kiem.join("; ") || "không có tin nào"}. Viết lại cho đúng (chỉ dùng giá / thông tin có trong hướng dẫn và kiến thức). Trả JSON đúng schema.`;
    }
    const tenCanNguoi = ct.cd.the?.can_nguoi || "CẦN NGƯỜI";
    if (!kq.tin.length || kq.kiem.length) {
      nk(now(), hc.page_id, conv, "kiem_chan", { loi: kq.kiem, usd: tron(usd), model: r.model, ...(nhacLai ? { nhac: nhacLai.i } : {}) });
      if (!nhacLai) {
        await ganThe(ct, [tenCanNguoi]);
        await danhDau(ct, false);
        nk(now(), hc.page_id, conv, "can_nguoi", { ly_do: "kiem_chan" });
        lenLichNhac(ct, kho.hoiThoai(conv));
      }
      return;
    }
    if (kho.hoiThoai(conv)?.giu === "nguoi") return;   // sale vào trong lúc AI đang viết → không gửi
    for (const chu of kq.tin) await guiChu(ct, chu);
    if (kq.anh.length) {
      if (ct.cd.chung?.gui_anh === "tung_anh") for (const a of kq.anh) await guiAnh(ct, [a]);
      else await guiAnh(ct, kq.anh);
    }
    const the = nhacLai ? [] : kq.the;
    await ganThe(ct, the);
    if (the.includes(tenCanNguoi)) { nk(now(), hc.page_id, conv, "can_nguoi", { ly_do: "ai" }); await danhDau(ct, false); }
    else if (!nhacLai && ct.cd.pancake?.sau_tra_loi === "da_doc") await danhDau(ct, true);
    else if (!nhacLai && ct.cd.pancake?.sau_tra_loi === "chua_doc") await danhDau(ct, false);
    const u = r.usage || {};
    nk(now(), hc.page_id, conv, nhacLai ? "nhac_ai" : "ai_tra_loi", {
      model: r.model, ms: now() - t0, usd: tron(usd), vao: u.input_tokens || 0, ra: u.output_tokens || 0,
      doc_dem: u.cache_read_input_tokens || 0, ghi_dem: u.cache_creation_input_tokens || 0,
      so_tin: kq.tin.length, so_anh: kq.anh.length, the, du_phong: Boolean(r.du_phong), lan: lan + 1, ...(nhacLai ? { buoc: nhacLai.i } : {}),
    });
    if (!nhacLai) lenLichNhac(ct, kho.hoiThoai(conv));
  }

  // Lịch nhắc tính từ tin khách cuối; mốc quá 23h50 thì không đặt (Facebook chặn ngoài 24 giờ)
  function lenLichNhac(ct, hc) {
    kho.huyHen(hc.conv_id, "nhac");
    const L = ct.nd.luat || {};
    if (L.nhac_lai === false || !hc.tin_cuoi_khach || hc.giu !== "bot") return;   // sale đang giữ → không đặt nhắc
    (Array.isArray(L.nhac) ? L.nhac : []).forEach((b, i) => {
      const sau = Number(b?.sau) || 0;
      const luc = hc.tin_cuoi_khach + sau * PHUT;
      if (sau <= 0 || sau * PHUT > CUA_SO_MS || luc <= now()) return;
      kho.themHen(hc.conv_id, "nhac", luc, { i, khach: hc.tin_cuoi_khach });
    });
  }
  async function nhac(conv, d) {
    const hc = kho.hoiThoai(conv);
    if (!hc || hc.tin_cuoi_khach !== d.khach) return;   // khách đã nhắn lại → mốc cũ hết hiệu lực
    const bo = (lyDo) => nk(now(), hc.page_id, conv, "nhac_bo", { buoc: d.i, ly_do: lyDo });
    if (hc.giu === "nguoi") return bo("sale_giu");
    if (now() - hc.tin_cuoi_khach > CUA_SO_MS) return bo("qua_24h");
    let ct;
    try { ct = await nguCanh(hc); }
    catch (e) { nk(now(), hc.page_id, conv, "loi", { buoc: "bo_nao", loi: String(e?.message || e).slice(0, 300) }); return; }
    if (!ct) return;
    const b = ct.nd.luat?.nhac?.[d.i];
    if (!b || ct.nd.luat?.nhac_lai === false) return bo("da_bo_moc");
    if (b.cho === "chua_so" && hc.co_so) return bo("da_co_so");
    if (b.cho === "co_so" && !hc.co_so) return bo("chua_co_so");
    try {
      if (b.cach === "co_dinh") {
        const n = await guiKhoi(ct, b.noi_dung || []);
        if (n) nk(now(), hc.page_id, conv, "nhac", { buoc: d.i });
      } else await luotAi(ct, hc, { ...b, i: d.i });
    } catch (e) { if (!(e instanceof DungLuot)) await baoLoi(ct, conv, "nhac", e); }
  }

  // ── Thẻ / đọc ──
  async function dsThe(ct) {
    const c = theDem.get(ct.page.id);
    if (c && now() - c.luc < 10 * PHUT) return c.dang;
    const dang = pancake.dsThe(ct.page.id, ct.page.token);
    theDem.set(ct.page.id, { dang, luc: now() });
    try { return await dang; } catch (e) { theDem.delete(ct.page.id); throw e; }
  }
  async function ganThe(ct, ten) {
    try {
      const daCo = kho.hoiThoai(ct.hc.conv_id)?.the_da_gan || [];
      const can = [...new Set((ten || []).filter(Boolean))].filter((x) => !daCo.includes(x));
      if (!can.length) return;
      const ds = await dsThe(ct);
      for (const x of can) {
        const tag = ds.find((d) => d.ten.trim().toLowerCase() === x.trim().toLowerCase());
        if (!tag) {
          const kh = `${ct.page.id}|${x}`;
          if (!daBao.has(kh)) { daBao.add(kh); nk(now(), ct.page.id, null, "loi", { buoc: "the", loi: `Page chưa có thẻ "${x}" trong Pancake — tạo thẻ này để bot gắn được` }); }
          continue;
        }
        await pancake.ganThe(ct.page.id, ct.hc.conv_id, ct.page.token, tag.id);
        kho.themThe(ct.hc.conv_id, x);
      }
    } catch (e) { nk(now(), ct.page.id, ct.hc.conv_id, "loi", { buoc: "the", loi: String(e.message).slice(0, 300) }); }
  }
  async function danhDau(ct, daDoc) {
    try { await pancake.danhDau(ct.page.id, ct.hc.conv_id, ct.page.token, daDoc); }
    catch (e) { nk(now(), ct.page.id, ct.hc.conv_id, "loi", { buoc: "doc", loi: String(e.message).slice(0, 300) }); }
  }
  async function baoLoi(ct, conv, buoc, e) {
    nk(now(), ct?.hc?.page_id, conv, "loi", { buoc: e?.khoa ? "ai_khoa" : buoc, loi: String(e?.message || e).slice(0, 300) });
    log.error?.(`[bot] ${buoc} ${conv}: ${e?.message || e}`);
    if (ct && ct.cd?.pancake?.loi_chua_doc !== false) { await ganThe(ct, [ct.cd.the?.bot_loi || "BOT LỖI"]); await danhDau(ct, false); }
  }

  // ── Bình luận: trả lời công khai + 1 tin nhắn riêng (Facebook chỉ cho 1 tin / bình luận, trong 7 ngày) ──
  async function binhLuan({ p, m, pageId, convId, cfg, g, t }) {
    if (String(m.from?.id) === pageId) return { bo: "tin_trang" };
    const b = cfg.cai_dat?.binh_luan || {};
    if (!b.tra_loi && !b.inbox) return { bo: "tat_binh_luan" };
    if (cfg.bat === false) return { bo: "tat_khan" };
    const ten = String(m.from?.name || "").slice(0, 120);
    if (g.che_do === "thu" && !laNguoiThu(cfg.cai_dat?.chung?.nguoi_thu, { ten, ids: [m.from?.id, m.from?.page_customer_id] })) return { bo: "nguoi_thu" };
    if (!trongGio(cfg.cai_dat?.gio_chay, t)) return { bo: "ngoai_gio" };
    const postId = p.data?.post?.id || m.post_id || null;
    if (b.chi_cap_1 !== false && m.parent_id && m.parent_id !== postId) return { bo: "cap_2" };
    const goc = chuCua(m) || "";
    kho.ghiTin(m.id, convId, "khach", maskAllPhones(goc), t);   // chống trùng
    if (b.chi_lan_dau !== false && (blDang.has(convId) || kho.coNhatKy(convId, "binh_luan"))) return { bo: "khong_lan_dau" };
    blDang.add(convId);
    try { return await traLoiBinhLuan({ b, m, pageId, convId, t, goc, postId }); } finally { blDang.delete(convId); }
  }
  async function traLoiBinhLuan({ b, m, pageId, convId, t, goc, postId }) {
    const ten = String(m.from?.name || "").slice(0, 120);
    const coSo = Boolean(m.has_phone || (Array.isArray(m.phone_info) && m.phone_info.length) || hasPhone(goc));
    if (b.bo_qua_co_so && !coSo && kho.coSoTheoKhach(pageId, m.from?.page_customer_id)) return { bo: "da_co_so" };
    const page = await nguon.trangPage(pageId);
    if (!page?.token) { nk(t, pageId, convId, "loi", { buoc: "token", loi: "Page chưa có token Pancake" }); return { bo: "token" }; }
    const thay = (s) => String(s || "").replace(/\{ten_khach\}/g, ten).trim();
    let traLoi = false, inbox = false;
    try {
      const chuTra = b.tra_loi ? thay(coSo ? b.noi_dung_co_so : b.noi_dung) : "";
      if (chuTra) { await pancake.traLoiBinhLuan(pageId, convId, page.token, { message_id: m.id, message: chuTra }); traLoi = true; }
      const chuIb = b.inbox ? thay(coSo ? b.inbox_co_so : b.noi_dung_inbox) : "";
      if (chuIb) {
        await pancake.nhanRieng(pageId, convId, page.token, { post_id: postId, message_id: m.id, from_id: m.from?.id, message: chuIb });
        inbox = true;
        kho.ghiBinhLuan(pageId, String(m.from?.page_customer_id || m.from?.id || ""), t);   // khách trả lời inbox → bot nhận
      }
    } catch (e) { nk(t, pageId, convId, "loi", { buoc: "binh_luan", loi: String(e.message).slice(0, 300) }); }
    nk(t, pageId, convId, "binh_luan", { tra_loi: traLoi, inbox, co_so: coSo, ten });
    return { ok: "binh_luan" };
  }

  // ── Bấm tay ở màn Hội thoại ──
  function tamDung(conv, ai = "") {
    const hc = kho.hoiThoai(conv);
    if (!hc) throw new Error("Không có cuộc chat này");
    const t = now();
    kho.datGiu(conv, "nguoi", null, t);
    kho.datBuoc(conv, "ai", t);
    for (const loai of ["nhac", "tra_loi", "bat_lai"]) kho.huyHen(conv, loai);
    boHen(henGom.get(conv)); henGom.delete(conv);
    nk(t, hc.page_id, conv, "tam_dung", { ai });
    return kho.hoiThoai(conv);
  }
  function batLai(conv, ai = "") {
    const hc = kho.hoiThoai(conv);
    if (!hc) throw new Error("Không có cuộc chat này");
    const t = now();
    kho.datGiu(conv, "bot", null, t);
    kho.huyHen(conv, "bat_lai");
    nk(t, hc.page_id, conv, "bat_lai", { tay: true, ai });
    if ((hc.tin_cuoi_khach || 0) > (hc.tin_cuoi_trang || 0) && t - hc.tin_cuoi_khach < CUA_SO_MS) henTraLoi(conv, t);
    return kho.hoiThoai(conv);
  }

  return {
    nhanWebhook, tick, tamDung, batLai,
    get webhookCuoi() { return webhookCuoi; },
    boDem() { cfgDem = null; },   // cấu hình vừa đổi → đọc lại ngay
    // Bộ hỏi tin vừa lấy danh sách hội thoại của page → dùng luôn (khỏi gọi Pancake lần nữa khi có khách mới)
    nhoDsHoiThoai(pageId, ds) { const c = hcDem.get(pageId); if (!c?.dang) hcDem.set(pageId, { luc: now(), ds }); },
    async cho() { while (dangChay.size) await Promise.allSettled([...dangChay]); },
    dung() { for (const h of henGom.values()) boHen(h); henGom.clear(); },
  };
}
