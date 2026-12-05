// APP TỔNG — chatbot SALE, giai đoạn 1: KHO KỊCH BẢN BOT (mỗi kịch bản = 1 sản phẩm) + gán page + công tắc bot theo page.
// Lưu <DATA_DIR>/bot-kich-ban.json: { kich_ban: [...], page: { <page id>: { kich_ban_id, bot } } }, ghi file tạm rồi đổi tên.
// Bot CHƯA trả lời khách ở giai đoạn này: công tắc chỉ lưu trạng thái. Bật bot cần kịch bản ĐÃ DUYỆT.
// Sửa kịch bản đã duyệt → về NHÁP (phải duyệt lại); giữ 20 bản cũ để xem / quay lại.
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const GIU_BAN_CU = 20;
const tep = (dataDir) => path.join(dataDir, "bot-kich-ban.json");
// Ảnh của sản phẩm (bot gửi kèm ở đúng bước): <DATA_DIR>/bot-anh/<id sản phẩm>/<id ảnh>.<đuôi>; thông tin ảnh nằm trong kich_ban[].anh
export const LOAI_ANH = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
export const DUNG_KHI = { gioi_thieu: "Giới thiệu sản phẩm", size: "Bảng size / hướng dẫn chọn", gia: "Giá / combo / khuyến mãi", feedback: "Feedback / khách dùng thật", cach_dung: "Cách dùng", nha_may: "Nhà máy / sản xuất", chung_nhan: "Chứng nhận / giấy phép", khac: "Khác" };
export const ANH_TOI_DA = 50, ANH_CO_TOI_DA = 5 * 1024 * 1024;
const thuMucAnh = (dataDir, spId) => path.join(dataDir, "bot-anh", spId);
const idAn = (s) => /^[a-f0-9]{6,32}$/.test(String(s || ""));

const chu = (v, max = 2000) => String(v ?? "").normalize("NFC").trim().slice(0, max);
const ds = (v, max = 40, len = 1000) => (Array.isArray(v) ? v : []).map((x) => chu(x, len)).filter(Boolean).slice(0, max);
const cap = (v, k1, k2, max = 60) => (Array.isArray(v) ? v : [])
  .map((x) => ({ [k1]: chu(x?.[k1], 500), [k2]: chu(x?.[k2], 2000) }))
  .filter((x) => x[k1] || x[k2]).slice(0, max);

// ⚙️ CÀI ĐẶT BOT (anh 13/11, theo cách Botcake đang chạy page tai): chung cho mọi page. Chế độ chạy TỪNG PAGE ở page[id].che_do:
// tat · thu (chỉ trả lời người thử — dùng được cả kịch bản nháp) · tat_ca (mọi khách — cần kịch bản đã duyệt). page[id].bot = che_do === "tat_ca".
// Bot CHỈ DỪNG khi sale vào trả lời (tự bật lại sau sale_vao.bat_lai_sau_phut, như Botcake 30 phút). Không gửi sự kiện quảng cáo (anh bỏ).
export const CHE_DO = { tat: "Tắt", thu: "Chỉ trả lời người thử", tat_ca: "Trả lời mọi khách" };
export function sachCaiDat(c = {}) {
  const chon = (v, cac, mac) => (cac.includes(v) ? v : mac);
  const bat = (v, mac) => (typeof v === "boolean" ? v : mac);
  const so = (v, mac, min, max) => { const n = Math.round(Number(v)); return v !== "" && v != null && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : mac; };
  const gio = (v, mac) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || "")) ? String(v) : mac);
  const C = c.chung || {}, S = c.sale_vao || {}, P = c.pancake || {}, T = c.the || {}, B = c.binh_luan || {}, G = c.gio_chay || {};
  return {
    chung: {
      kich_hoat: chon(C.kich_hoat, ["quang_cao", "khach_moi"], "quang_cao"),   // khách nhắn từ quảng cáo / mọi khách nhắn lần đầu
      gui_anh: chon(C.gui_anh, ["album", "tung_anh"], "album"),
      model: chon(C.model, ["tiet_kiem", "sonnet", "haiku", "khong_ai"], "sonnet"),   // khong_ai = chỉ tin soạn sẵn + trả lời mẫu, câu khác chuyển sale (0đ)   // tiet_kiem = Haiku trả lời, câu bị máy kiểm chặn thì Sonnet viết lại
      kieu_tra_loi: chon(C.kieu_tra_loi, ["chi_tiet", "nhanh"], "chi_tiet"),
      suy_nghi: bat(C.suy_nghi, false),                                       // AI suy nghĩ trước khi trả lời (kỹ hơn, chậm + tốn hơn); mặc định tắt
      gom_giay: so(C.gom_giay, 8, 0, 60),                                     // chờ gom các tin khách nhắn liên tiếp
      nguoi_thu: ds(C.nguoi_thu, 30, 120),                                    // tên / ID Facebook người thử (chế độ "thu")
      ma_thu: chu(C.ma_thu ?? "#thu", 30),                                    // ai nhắn mã này vào page → cuộc chat đó thành cuộc thử (trống = tắt)
      ty_le: so(C.ty_le, 100, 0, 100),
      tran_usd_ngay: so(C.tran_usd_ngay, 0, 0, 1000),                        // trần tiền AI / ngày (giờ VN), 0 = không giới hạn                                        // bật dần: % khách MỚI bot nhận ở chế độ "tat_ca"
      tu_cam: ds(typeof C.tu_cam === "string" ? C.tu_cam.split("\n") : C.tu_cam, 50, 60),   // chữ cấm: câu AI có chữ này thì chặn
    },
    sale_vao: { bat_lai_sau_phut: so(S.bat_lai_sau_phut, 30, 0, 1440) },     // 0 = không tự bật lại
    pancake: {
      sau_tra_loi: chon(P.sau_tra_loi, ["giu_nguyen", "da_doc", "chua_doc"], "giu_nguyen"),
      loi_chua_doc: bat(P.loi_chua_doc, true),                                // bot lỗi → để chưa đọc + thẻ BOT LỖI
      co_so_phan_cong: bat(P.co_so_phan_cong, false),                         // có số → phân công cho sale
    },
    the: { co_so: chu(T.co_so ?? "ĐÃ CÓ SỐ", 40), can_nguoi: chu(T.can_nguoi ?? "CẦN NGƯỜI", 40), bot_loi: chu(T.bot_loi ?? "BOT LỖI", 40), khach_moi: chu(T.khach_moi ?? "", 40) },
    binh_luan: {
      tra_loi: bat(B.tra_loi, false), inbox: bat(B.inbox, false), ai: bat(B.ai, false),
      // Như Botcake đang chạy (2 câu trả lời bình luận + 2 kiểu inbox); {ten_khach} = tên Facebook của khách. Xoá trống = không gửi.
      noi_dung: chu(B.noi_dung ?? "Сайн байна уу, {ten_khach}! Манай бүтээгдэхүүнд сонирхол гаргасанд баярлалаа. Та мессежээ шалгаад үзээрэй!", 1000),
      noi_dung_co_so: chu(B.noi_dung_co_so ?? "Баярлалаа, {ten_khach} аа, дугаараа үлдээсэнд маш их баярлалаа. Манай зөвлөх 2–3 минутын дотор тантай утсаар холбогдон зөвлөгөө өгөх тул түр хүлээнэ үү", 1000),
      noi_dung_inbox: chu(B.noi_dung_inbox, 2000),        // bình luận KHÔNG có số → 1 tin trả lời riêng (Facebook chỉ cho 1 tin / bình luận, trong 7 ngày); trống = không nhắn; khách trả lời thì chạy tin mở đầu
      inbox_co_so: chu(B.inbox_co_so, 2000),              // bình luận CÓ số → inbox (trống = không nhắn, sale gọi)
      chi_lan_dau: bat(B.chi_lan_dau, true), bo_qua_co_so: bat(B.bo_qua_co_so, true), chi_cap_1: bat(B.chi_cap_1, true),
      bo_seeding: bat(B.bo_seeding, true), thich: bat(B.thich, false), an_sdt: bat(B.an_sdt, false),
    },
    gio_chay: { kieu: chon(G.kieu, ["ca_ngay", "lich"], "ca_ngay"), tu: gio(G.tu, "08:00"), den: gio(G.den, "22:00") },
  };
}

// Phần nội dung của 1 kịch bản (người sửa gửi lên) — làm sạch, cắt độ dài
export function sachNoiDung(b = {}) {
  const ten = chu(b.ten, 120);
  if (!ten) throw new Error("Nhập tên sản phẩm");
  return {
    ten,
    gia: chu(b.gia, 200),
    // Kịch bản DÁN NGUYÊN VĂN (vd copy cả sheet sản phẩm trong file Mongolia Telesale.xlsx): thông tin, quy trình tư vấn,
    // xử lý từ chối… Đây là phần chính bot đọc; các ô chi tiết bên dưới chỉ là tuỳ chọn.
    kich_ban: String(b.kich_ban ?? "").normalize("NFC").replace(/\r\n/g, "\n").trim().slice(0, 150000),
    khuyen_mai: chu(b.khuyen_mai, 1000),
    cong_dung: ds(b.cong_dung, 30, 500),
    cach_dung: chu(b.cach_dung, 2000),
    khong_nen_dung: chu(b.khong_nen_dung, 1000),
    buoc: ds(b.buoc, 20, 1500),
    hoi_dap: cap(b.hoi_dap, "hoi", "dap"),
    tu_choi: cap(b.tu_choi, "tu_choi", "xu_ly"),
    chinh_sach: chu(b.chinh_sach, 2000),
    ngon_ngu: ["mn", "vi", "en"].includes(b.ngon_ngu) ? b.ngon_ngu : "mn",
    ghi_chu: chu(b.ghi_chu, 2000),
  };
}

async function doc(dataDir) {
  try {
    const j = JSON.parse(await readFile(tep(dataDir), "utf8"));
    return { kich_ban: Array.isArray(j.kich_ban) ? j.kich_ban : [], page: j.page && typeof j.page === "object" ? j.page : {},
      cai_dat: j.cai_dat && typeof j.cai_dat === "object" ? j.cai_dat : {} };
  } catch (e) {
    if (e.code !== "ENOENT") console.error("bot-kich-ban.json hỏng:", e.message);
    return { kich_ban: [], page: {}, cai_dat: {} };
  }
}
async function ghi(dataDir, data) {
  const p = tep(dataDir);
  const tmp = `${p}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
  await rename(tmp, p);
}

let hangDoi = Promise.resolve();
const lanLuot = (fn) => { const v = hangDoi.catch(() => {}).then(fn); hangDoi = v; return v; };

export function createKichBan(dataDir) {
  return {
    // Trả cả danh sách (không kèm bản cũ cho gọn — chỉ đếm) + bảng gán page
    async xem() {
      const d = await doc(dataDir);
      return { kich_ban: d.kich_ban.map(({ ban_cu = [], ...k }) => ({ ...k, so_ban_cu: ban_cu.length })), page: d.page, cai_dat: sachCaiDat(d.cai_dat) };
    },
    async banCu(id) {
      const k = (await doc(dataDir)).kich_ban.find((x) => x.id === id);
      return k ? k.ban_cu || [] : null;
    },
    // Tạo (không id) / sửa (có id). Sửa thì đưa bản cũ vào lịch sử, về nháp.
    luu(body, { who, at }) {
      return lanLuot(async () => {
        const noi = sachNoiDung(body);
        const d = await doc(dataDir);
        if (body.id) {
          const i = d.kich_ban.findIndex((x) => x.id === body.id);
          if (i < 0) throw new Error("Không tìm thấy kịch bản");
          const cu = d.kich_ban[i];
          const { ban_cu = [], ...goc } = cu;
          d.kich_ban[i] = { ...goc, ...noi, trang_thai: "nhap", duyet_boi: null, duyet_luc: null, sua_boi: who, sua_luc: at,
            ban_cu: [goc, ...ban_cu].slice(0, GIU_BAN_CU) };
          await ghi(dataDir, d);
          return d.kich_ban[i];
        }
        const moi = { id: randomBytes(6).toString("hex"), ...noi, trang_thai: "nhap", tao_boi: who, tao_luc: at, sua_boi: who, sua_luc: at, ban_cu: [] };
        d.kich_ban.push(moi);
        await ghi(dataDir, d);
        return moi;
      });
    },
    duyet(id, { who, at }) {
      return lanLuot(async () => {
        const d = await doc(dataDir);
        const k = d.kich_ban.find((x) => x.id === id);
        if (!k) throw new Error("Không tìm thấy kịch bản");
        Object.assign(k, { trang_thai: "da_duyet", duyet_boi: who, duyet_luc: at });
        await ghi(dataDir, d);
        return k;
      });
    },
    // Xoá kịch bản: page đang gán thì bỏ gán + tắt bot
    xoa(id) {
      return lanLuot(async () => {
        const d = await doc(dataDir);
        const n = d.kich_ban.length;
        d.kich_ban = d.kich_ban.filter((x) => x.id !== id);
        if (d.kich_ban.length === n) throw new Error("Không tìm thấy kịch bản");
        for (const g of Object.values(d.page)) {
          if (g.kich_ban_id === id) Object.assign(g, { kich_ban_id: null, bot: false, che_do: "tat" });
          for (const [ad, kb] of Object.entries(g.quang_cao || {})) if (kb === id) delete g.quang_cao[ad];
        }
        await ghi(dataDir, d);
        if (idAn(id)) await rm(thuMucAnh(dataDir, id), { recursive: true, force: true });
        return true;
      });
    },
    // ── Ảnh của sản phẩm ──
    themAnh(spId, { buf, loai, ten, dung_khi }, { who, at }) {
      return lanLuot(async () => {
        const duoi = LOAI_ANH[loai];
        if (!duoi) throw new Error("Chỉ nhận ảnh JPG, PNG, WEBP hoặc GIF");
        if (!buf?.length || buf.length > ANH_CO_TOI_DA) throw new Error("Ảnh rỗng hoặc lớn hơn 5 MB");
        const d = await doc(dataDir);
        const k = d.kich_ban.find((x) => x.id === spId);
        if (!k || !idAn(spId)) throw new Error("Không tìm thấy kịch bản");
        k.anh = Array.isArray(k.anh) ? k.anh : [];
        if (k.anh.length >= ANH_TOI_DA) throw new Error(`Mỗi sản phẩm tối đa ${ANH_TOI_DA} ảnh`);
        const id = randomBytes(6).toString("hex");
        await mkdir(thuMucAnh(dataDir, spId), { recursive: true, mode: 0o700 });
        const p = path.join(thuMucAnh(dataDir, spId), `${id}.${duoi}`);
        await writeFile(`${p}.tmp`, buf, { mode: 0o600 });
        await rename(`${p}.tmp`, p);
        const a = { id, duoi, loai, ten: chu(ten, 80) || "Ảnh", dung_khi: DUNG_KHI[dung_khi] ? dung_khi : "khac", kich_thuoc: buf.length, them_boi: who, them_luc: at };
        k.anh.push(a);
        await ghi(dataDir, d);
        return a;
      });
    },
    suaAnh(spId, anhId, { ten, dung_khi }) {
      return lanLuot(async () => {
        const d = await doc(dataDir);
        const a = d.kich_ban.find((x) => x.id === spId)?.anh?.find((x) => x.id === anhId);
        if (!a) throw new Error("Không tìm thấy ảnh");
        if (ten !== undefined) a.ten = chu(ten, 80) || a.ten;
        if (dung_khi !== undefined && DUNG_KHI[dung_khi]) a.dung_khi = dung_khi;
        await ghi(dataDir, d);
        return a;
      });
    },
    xoaAnh(spId, anhId) {
      return lanLuot(async () => {
        const d = await doc(dataDir);
        const k = d.kich_ban.find((x) => x.id === spId);
        const a = k?.anh?.find((x) => x.id === anhId);
        if (!a) throw new Error("Không tìm thấy ảnh");
        k.anh = k.anh.filter((x) => x.id !== anhId);
        await ghi(dataDir, d);
        if (idAn(spId) && idAn(anhId)) await rm(path.join(thuMucAnh(dataDir, spId), `${anhId}.${a.duoi}`), { force: true });
        return true;
      });
    },
    async docAnh(spId, anhId) {
      if (!idAn(spId) || !idAn(anhId)) return null;
      const a = (await doc(dataDir)).kich_ban.find((x) => x.id === spId)?.anh?.find((x) => x.id === anhId);
      if (!a) return null;
      try { return { buf: await readFile(path.join(thuMucAnh(dataDir, spId), `${a.id}.${a.duoi}`)), loai: a.loai }; } catch { return null; }
    },
    // Gán page vào kịch bản (null = bỏ gán) + bật/tắt bot. Bật bot cần kịch bản đã duyệt.
    async caiDat() {
      const d = await doc(dataDir);
      return { cai_dat: sachCaiDat(d.cai_dat), sua_boi: d.cai_dat?.sua_boi || null, sua_luc: d.cai_dat?.sua_luc || null };
    },
    luuCaiDat(c, { who, at }) {
      return lanLuot(async () => {
        const d = await doc(dataDir);
        d.cai_dat = { ...sachCaiDat(c), sua_boi: who, sua_luc: at };
        await ghi(dataDir, d);
        return { cai_dat: sachCaiDat(d.cai_dat), sua_boi: who, sua_luc: at };
      });
    },
    // Quảng cáo → sản phẩm (khách bấm quảng cáo nào thì bot tư vấn sản phẩm đó; ad chưa gán dùng sản phẩm của page). null = bỏ gán.
    ganAd(pageId, adId, kbId, { who, at }) {
      return lanLuot(async () => {
        const d = await doc(dataDir);
        if (!/^[\w.:-]{1,64}$/.test(String(adId || ""))) throw new Error("Mã quảng cáo không hợp lệ");
        if (kbId !== null && !d.kich_ban.some((x) => x.id === kbId)) throw new Error("Không tìm thấy kịch bản");
        const g = { kich_ban_id: null, bot: false, che_do: "tat", ...(d.page[pageId] || {}) };
        const qc = { ...(g.quang_cao || {}) };
        if (kbId === null) delete qc[adId]; else qc[adId] = kbId;
        if (Object.keys(qc).length > 200) throw new Error("Tối đa 200 quảng cáo / page");
        d.page[pageId] = { ...g, quang_cao: qc, sua_boi: who, sua_luc: at };
        await ghi(dataDir, d);
        return d.page[pageId];
      });
    },
    ganPage(pageId, { kich_ban_id, bot, che_do }, { who, at }) {
      return lanLuot(async () => {
        const d = await doc(dataDir);
        const g = { kich_ban_id: null, bot: false, ...(d.page[pageId] || {}) };
        if (!g.che_do) g.che_do = g.bot ? "tat_ca" : "tat";   // dữ liệu cũ chỉ có công tắc bot
        if (kich_ban_id !== undefined) {
          if (kich_ban_id !== null && !d.kich_ban.some((x) => x.id === kich_ban_id)) throw new Error("Không tìm thấy kịch bản");
          g.kich_ban_id = kich_ban_id;
          if (!kich_ban_id) Object.assign(g, { bot: false, che_do: "tat" });
        }
        const cd = che_do !== undefined ? che_do : bot !== undefined ? (bot ? "tat_ca" : "tat") : undefined;
        if (cd !== undefined) {
          if (!CHE_DO[cd]) throw new Error("Chế độ chạy không hợp lệ");
          const k = d.kich_ban.find((x) => x.id === g.kich_ban_id);
          if (cd !== "tat" && !k) throw new Error("Page chưa gán kịch bản — gán kịch bản trước khi bật bot");
          if (cd === "tat_ca" && k.trang_thai !== "da_duyet") throw new Error("Kịch bản chưa được duyệt — duyệt xong mới bật bot cho mọi khách (chế độ thử thì được)");
          Object.assign(g, { che_do: cd, bot: cd === "tat_ca" });
        }
        d.page[pageId] = { ...g, sua_boi: who, sua_luc: at };
        await ghi(dataDir, d);
        return d.page[pageId];
      });
    },
  };
}
