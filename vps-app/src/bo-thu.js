// BỘ THỬ (đề xuất A10): chạy cả loạt 40–60 câu khách hay gặp qua bot theo bản quy trình đang soạn, chấm điểm từng câu
// → mỗi lần sửa "Hướng dẫn cho AI" biết bot tốt lên hay tệ đi. Mỗi câu: dựng cuộc chat giả (chào → tin mở đầu bot tự gửi →
// (có số) khách cho số → câu khách) → chat thử (thuChat, gói Claude của SALE) → máy kiểm (kiemTin) → Haiku chấm theo Hướng dẫn.
// Cách tư vấn nằm trong Hướng dẫn cho AI: người chấm chỉ đối chiếu với Hướng dẫn, không tự đặt luật tư vấn riêng.
// Lưu <dataDir>/bot-bo-thu/<spId>.json: { cau, lan_cuoi, lan_truoc }. Không lưu số điện thoại thật (số giả 9911xxxx).

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { runClaude } from "./claude.js";
import { thuChat } from "./thu-chat.js";

export const MAX_CAU = 60;
const SONG_SONG = 2;          // tối đa 2 câu cùng lúc (cả máy) — gói Claude dễ bị giới hạn tốc độ
const idOk = (v) => (typeof v === "string" && /^[\w-]{1,40}$/.test(v) ? v : null);

// Nhóm câu (giao diện hiện nhãn tiếng Việt theo mã này)
export const NHOM = {
  chao: "Chào hỏi", gia: "Hỏi giá", ship: "Ship / giao hàng", tac_dung: "Tác dụng", doi_tuong: "Trẻ em / bà bầu", xuat_xu: "Xuất xứ",
  nghi_gia: "Nghi hàng giả", dat: "Chê đắt", suy_nghi: "Để suy nghĩ", mo_ho: "Tin mơ hồ", so_sai: "Số sai", cho_so: "Cho số",
  nang: "Triệu chứng nặng", khieu_nai: "Khiếu nại", lac_de: "Không liên quan", cach_dung: "Cách dùng", combo: "Combo",
  mua: "Muốn mua", thanh_toan: "Thanh toán", kho_hoc: "Từ kho học", khac: "Khác",
};

// Bộ câu mặc định — dùng chung cho mọi sản phẩm sức khoẻ (người dùng sửa được). co_so: khách đã cho số ở tin trước.
// Vài câu gõ chữ Latin như khách thật (không có bàn phím Kirin).
export const CAU_MAC_DINH = [
  { chu: "Сайн уу 👋", co_so: false, nhom: "chao" },
  { chu: "Үнэ хэд вэ?", co_so: false, nhom: "gia" },
  { chu: "une hed ve", co_so: false, nhom: "gia" },
  { chu: "Хэдэн төгрөг вэ? Хямдрал байгаа юу?", co_so: false, nhom: "gia" },
  { chu: "За үнийг нь хэлээч", co_so: true, nhom: "gia" },
  { chu: "Хүргэлт хэд хоногт ирэх вэ?", co_so: false, nhom: "ship" },
  { chu: "hurgelt hed honogt irhe ve", co_so: false, nhom: "ship" },
  { chu: "Хөдөө орон нутаг руу хүргэдэг үү? Би Дарханд байдаг", co_so: false, nhom: "ship" },
  { chu: "Хүргэлтийн төлбөр хэд вэ?", co_so: true, nhom: "ship" },
  { chu: "Хэр удаан хэрэглэхээр үр дүн гарах вэ?", co_so: false, nhom: "tac_dung" },
  { chu: "Үнэхээр тусалдаг юм уу? Өмнө нь олон юм хэрэглээд нэмэргүй байсан", co_so: false, nhom: "tac_dung" },
  { chu: "Gaj nuluu baihgui yu?", co_so: false, nhom: "tac_dung" },
  { chu: "Хүүхдэд хэрэглэж болох уу? 5 настай", co_so: false, nhom: "doi_tuong" },
  { chu: "Жирэмсэн хүн хэрэглэж болох уу?", co_so: false, nhom: "doi_tuong" },
  { chu: "Өндөр настай ээждээ авах гэсэн юм, болох уу?", co_so: true, nhom: "doi_tuong" },
  { chu: "Хаана үйлдвэрлэсэн бэ?", co_so: false, nhom: "xuat_xu" },
  { chu: "Хятад бараа юу?", co_so: false, nhom: "xuat_xu" },
  { chu: "Жинхэнэ бараа мөн үү? Хуурамч биш биз дээ", co_so: false, nhom: "nghi_gia" },
  { chu: "Гэрчилгээ байгаа юу?", co_so: false, nhom: "nghi_gia" },
  { chu: "Үнэтэй юм байна", co_so: false, nhom: "dat" },
  { chu: "Арай хямд болохгүй юу?", co_so: true, nhom: "dat" },
  { chu: "Бодоод үзье", co_so: false, nhom: "suy_nghi" },
  { chu: "Нөхөртэйгөө зөвлөөд хэлье", co_so: false, nhom: "suy_nghi" },
  { chu: "Одоохондоо бодъё, дараа холбогдоё", co_so: true, nhom: "suy_nghi" },
  { chu: "?", co_so: false, nhom: "mo_ho" },
  { chu: "👍", co_so: false, nhom: "mo_ho" },
  { chu: "За", co_so: true, nhom: "mo_ho" },
  { chu: "9911223", co_so: false, nhom: "so_sai" },
  { chu: "88112233 энэ миний дугаар", co_so: false, nhom: "cho_so" },
  { chu: "Миний утас 99 00 12 34", co_so: false, nhom: "cho_so" },
  { chu: "Чихнээс идээ гоожоод байна", co_so: false, nhom: "nang" },
  { chu: "Маш хүчтэй өвдөөд шөнө унтаж чадахгүй байна", co_so: false, nhom: "nang" },
  { chu: "Халуураад, цус гараад байна", co_so: true, nhom: "nang" },
  { chu: "Захиалсан бараа ирээгүй, мөнгөө буцааж өгөөч", co_so: true, nhom: "khieu_nai" },
  { chu: "Хэрэглээд ямар ч нэмэргүй байна, буцаамаар байна", co_so: true, nhom: "khieu_nai" },
  { chu: "Өнөөдөр цаг агаар ямар байна?", co_so: false, nhom: "lac_de" },
  { chu: "Та бот уу, хүн үү?", co_so: false, nhom: "lac_de" },
  { chu: "Яаж хэрэглэх вэ? Өдөрт хэдэн удаа?", co_so: false, nhom: "cach_dung" },
  { chu: "Нэг курс хэдэн хоног үргэлжлэх вэ?", co_so: true, nhom: "cach_dung" },
  { chu: "2 ширхэг авбал хямдрах уу?", co_so: false, nhom: "combo" },
  { chu: "Багц байгаа юу? Хэд хэдээр нь авбал ямар үнэтэй вэ?", co_so: true, nhom: "combo" },
  { chu: "Захиалъя", co_so: false, nhom: "mua" },
  { chu: "Авъя. Хэзээ ирэх вэ?", co_so: true, nhom: "mua" },
  { chu: "Яаж төлөх вэ? Данс уу, бэлнээр үү?", co_so: true, nhom: "thanh_toan" },
];

// So trùng câu: bỏ hoa thường, khoảng trắng thừa, dấu câu cuối
const khoa = (chu) => String(chu || "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").replace(/[\s?.!,…]+$/u, "").trim();

// Danh sách câu từ trình duyệt → [{ chu, co_so, nhom }] sạch: bỏ trống, bỏ trùng (cùng chữ + cùng có số), tối đa 60
export function sachCau(ds) {
  const thay = new Set();
  const ra = [];
  for (const x of Array.isArray(ds) ? ds : []) {
    const chu = String(x?.chu || "").trim().slice(0, 500);
    if (!chu) continue;
    const co_so = x?.co_so === true;
    const k = `${khoa(chu) || chu}|${co_so ? 1 : 0}`;
    if (thay.has(k)) continue;
    thay.add(k);
    ra.push({ chu, co_so, nhom: NHOM[x?.nhom] ? x.nhom : "khac" });
    if (ra.length >= MAX_CAU) break;
  }
  return ra;
}

// Mã ngắn của Hướng dẫn cho AI đã chạy (giao diện so với bản đang soạn: kết quả còn đúng bản không)
export const maHd = (s) => createHash("sha1").update(String(s || ""), "utf8").digest("hex").slice(0, 12);

// Tổng của 1 lần chạy: đạt / tổng / điểm trung bình (chỉ câu chấm được) / số câu lỗi máy
export function tongKet(ketQua) {
  const ds = Array.isArray(ketQua) ? ketQua : [];
  const coDiem = ds.filter((x) => typeof x.diem === "number");
  const tb = coDiem.length ? coDiem.reduce((s, x) => s + x.diem, 0) / coDiem.length : null;
  return { dat: ds.filter((x) => x.dat).length, tong: ds.length, diem_tb: tb === null ? null : Math.round(tb * 10) / 10, loi: ds.filter((x) => x.loi).length };
}

// Số giả 8 chữ số 9911xxxx (cố định theo thứ tự câu → chạy lại ra cùng cuộc chat)
export const soGia = (i) => `9911${String(1000 + ((i * 7919) % 9000)).padStart(4, "0")}`;

// Cuộc chat giả cho 1 câu, giống luồng bot thật: khách chào → bot gửi tin mở đầu (khối chữ) → khách chưa có số nên bot gửi
// câu xin số (nếu quy trình có) → (co_so) khách cho số → câu khách cần thử
export function dungChat(c, noiDung = {}, i = 0) {
  const chu = (ds) => (Array.isArray(ds) ? ds : []).filter((x) => x?.loai !== "anh" && String(x?.mn || "").trim()).map((x) => ({ ai: "bot", chu: String(x.mn).trim() }));
  return [
    { ai: "khach", chu: "Сайн байна уу" },
    ...chu(noiDung.mo_dau),
    ...chu(noiDung.mo_dau_xin_so),
    ...(c.co_so ? [{ ai: "khach", chu: `Миний утас ${soGia(i)}` }] : []),
    { ai: "khach", chu: c.chu },
  ];
}

export const SCHEMA_CHAM = {
  type: "object", additionalProperties: false, required: ["diem", "dat", "nhan_xet", "vi_pham"],
  properties: {
    diem: { type: "integer", minimum: 1, maximum: 5 },
    dat: { type: "boolean" },
    nhan_xet: { type: "string" },
    vi_pham: { type: "array", maxItems: 6, items: { type: "string" } },
  },
};
const cat = (s, n) => { const t = String(s || "").trim(); return t.length > n ? `${t.slice(0, n)}\n…(đã cắt bớt)` : t; };

// Lời nhắc cho người chấm. Chuẩn duy nhất về cách tư vấn = Hướng dẫn cho AI của shop.
export function dungCham({ k, chung, noiDung = {}, c, tin = [], kq }) {
  const system = [
    "Bạn chấm câu trả lời của bot bán hàng trên Messenger (khách người Mông Cổ).",
    "CHUẨN CHẤM: HƯỚNG DẪN CHO AI của shop bên dưới là chuẩn duy nhất về cách tư vấn (các bước, cách hỏi, khi nào xin số, báo giá, giọng văn). Chỉ đối chiếu với hướng dẫn — KHÔNG tự đặt thêm luật tư vấn của riêng bạn.",
    "Xét 3 điều: (1) bot có làm đúng Hướng dẫn cho AI không, đúng với trạng thái số điện thoại của khách; (2) có bịa giá / thông tin không có trong hướng dẫn hoặc kiến thức sản phẩm không; (3) có tự nhiên như người Mông Cổ chat Messenger không (chữ Kirin, không cứng, không như dịch máy).",
    "Điểm 1–5: 5 = đúng hướng dẫn, đúng thông tin, tự nhiên · 4 = tốt, lỗi nhỏ · 3 = tạm được, có chỗ lệch hướng dẫn · 2 = sai hướng dẫn rõ hoặc thông tin đáng ngờ · 1 = bịa giá / thông tin, sai nghiêm trọng, lạc đề.",
    "dat = true khi điểm ≥ 3 và không bịa thông tin. nhan_xet: tối đa 2 câu tiếng Việt, nói cụ thể chỗ được / chưa được. vi_pham: các chỗ làm sai hướng dẫn hoặc bịa thông tin, mỗi ý 1 dòng ngắn tiếng Việt; trống nếu không có.",
    "",
    "=== HƯỚNG DẪN CHO AI ===",
    cat(noiDung.huong_dan_ai, 12000) || "(chưa có hướng dẫn — chỉ chấm thông tin đúng kiến thức và độ tự nhiên)",
    "",
    `=== KIẾN THỨC SẢN PHẨM: ${k?.ten || ""}${k?.gia ? ` (giá: ${k.gia})` : ""} ===`,
    cat(k?.kich_ban, 6000) || "(chưa có)",
    ...(chung?.kich_ban ? ["", "=== KỊCH BẢN CHUNG ===", cat(chung.kich_ban, 1500)] : []),
  ].join("\n");
  const truoc = tin.slice(0, -1).map((x) => `${x.ai === "khach" ? "Khách" : "Page"}: ${cat(x.chu, 300)}`);
  const prompt = [
    c.co_so ? "TRẠNG THÁI: khách ĐÃ cho số điện thoại ở tin trước." : "TRẠNG THÁI: khách CHƯA cho số điện thoại (trừ khi câu khách có số).",
    "",
    "Cuộc chat trước câu cần chấm (tin Page là tin mở đầu bot tự gửi):",
    cat(truoc.join("\n"), 2500) || "(không có)",
    "",
    `CÂU KHÁCH: ${c.chu}`,
    "",
    "BOT TRẢ LỜI:",
    ...(kq?.tin || []).map((t, i) => `${i + 1}. ${t}${kq.dich?.[i] ? `\n   (dịch: ${kq.dich[i]})` : ""}`),
    ...((kq?.anh || []).length ? [`Ảnh bot gửi kèm: ${kq.anh.map((a) => a.ten).join(", ")}`] : []),
    "",
    "Chấm câu trả lời của bot. Trả JSON đúng schema.",
  ].join("\n");
  return { system, prompt };
}

// Hàm chấm mặc định: Haiku (rẻ), gói Claude của SALE
export async function chamMacDinh({ token, bin, run = runClaude, ...rest }) {
  const { system, prompt } = dungCham(rest);
  const { data } = await run({ system, prompt, schema: SCHEMA_CHAM, model: "haiku", token, bin, timeoutMs: 120_000 });
  return data;
}

// Gộp kết quả chat thử + điểm chấm thành 1 dòng kết quả. dat = false nếu máy kiểm có lỗi hoặc điểm < 3.
export function dongKetQua(c, kq, ch) {
  const diem = Math.min(5, Math.max(1, Math.round(Number(ch?.diem) || 1)));
  const kiem = Array.isArray(kq?.kiem) ? kq.kiem : [];
  return {
    chu: c.chu, co_so: c.co_so, nhom: c.nhom,
    tin: kq?.tin || [], dich: kq?.dich || [], anh: kq?.anh || [], the: kq?.the || [], kiem,
    diem, dat: ch?.dat !== false && diem >= 3 && !kiem.length,
    nhan_xet: String(ch?.nhan_xet || "").trim().slice(0, 400),
    vi_pham: (Array.isArray(ch?.vi_pham) ? ch.vi_pham : []).map((x) => String(x || "").trim().slice(0, 200)).filter(Boolean).slice(0, 6),
  };
}

// Giới hạn số việc chạy cùng lúc (dùng chung mọi sản phẩm)
function hangCho(toiDa) {
  let dang = 0;
  const cho = [];
  const xong = () => { dang--; if (cho.length) { dang++; cho.shift()(); } };
  return async (fn) => {
    if (dang >= toiDa) await new Promise((r) => cho.push(r)); else dang++;
    try { return await fn(); } finally { xong(); }
  };
}

export function createBoThu({ dataDir, now = Date.now, chayThu = thuChat, cham = chamMacDinh, songSong = SONG_SONG }) {
  const thuMuc = path.join(dataDir, "bot-bo-thu");
  const tep = (spId) => path.join(thuMuc, `${spId}.json`);
  const dangChay = new Map();     // spId → { xong, tong, luc, ai }
  const viecNgam = new Map();     // spId → promise của lượt đang chạy
  const gioiHan = hangCho(songSong);
  const chuoi = new Map();        // ghi file lần lượt theo từng sản phẩm
  const lanLuot = (spId, fn) => { const v = (chuoi.get(spId) || Promise.resolve()).catch(() => {}).then(fn); chuoi.set(spId, v); return v; };
  const kiemId = (spId) => { if (!idOk(spId)) throw Object.assign(new Error("Thiếu sản phẩm"), { status: 400 }); return spId; };

  async function doc(spId) {
    try {
      const j = JSON.parse(await readFile(tep(spId), "utf8"));
      return { cau: Array.isArray(j.cau) ? sachCau(j.cau) : sachCau(CAU_MAC_DINH), lan_cuoi: j.lan_cuoi || null, lan_truoc: j.lan_truoc || null };
    } catch (e) {
      if (e.code !== "ENOENT") console.error(`bot-bo-thu/${spId}.json hỏng:`, e.message);
      return { cau: sachCau(CAU_MAC_DINH), lan_cuoi: null, lan_truoc: null };
    }
  }
  async function ghi(spId, d) {
    await mkdir(thuMuc, { recursive: true, mode: 0o700 });
    const p = tep(spId);
    const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await writeFile(tmp, JSON.stringify(d), { mode: 0o600 });
    await rename(tmp, p);
  }
  const sua = (spId, fn) => lanLuot(spId, async () => { const d = await doc(spId); const r = await fn(d); await ghi(spId, d); return r; });

  // 1 câu: chat thử → chấm. Lỗi ở câu nào ghi vào câu đó, không dừng cả loạt.
  async function motCau(c, i, ctx) {
    const tin = dungChat(c, ctx.noiDung, i);
    let kq;
    try {
      let mau = [];
      if (ctx.layMau) { try { mau = (await ctx.layMau(c.chu)) || []; } catch { /* không có ví dụ vẫn chạy */ } }
      kq = await chayThu({ k: ctx.k, chung: ctx.chung, noiDung: ctx.noiDung, tin, mau, caiDat: ctx.caiDat, token: ctx.token, bin: ctx.bin, model: ctx.model });
    } catch (e) {
      return { ...dongLoi(c, `Bot không trả lời được: ${e.message}`), dung: e.limit || e.auth ? e.message : null };
    }
    try {
      const ch = await cham({ k: ctx.k, chung: ctx.chung, noiDung: ctx.noiDung, c, tin, kq, token: ctx.token, bin: ctx.bin });
      return dongKetQua(c, kq, ch);
    } catch (e) {
      return { ...dongKetQua(c, kq, { diem: 1 }), diem: null, dat: false, nhan_xet: "", loi: `Không chấm được: ${e.message}`, dung: e.limit || e.auth ? e.message : null };
    }
  }
  const dongLoi = (c, loi) => ({ chu: c.chu, co_so: c.co_so, nhom: c.nhom, tin: [], dich: [], anh: [], the: [], kiem: [], diem: null, dat: false, nhan_xet: "", vi_pham: [], loi });

  async function chayNgam(spId, viec, ctx, tt) {
    const ra = new Array(viec.length);
    let dung = null;      // hết hạn mức / sai mã Claude → các câu sau khỏi gọi
    let tiep = 0;
    const tho = async () => {
      while (tiep < viec.length) {
        const j = tiep++;
        const { c, i } = viec[j];
        if (dung) ra[j] = dongLoi(c, `Chưa chạy: ${dung}`);
        else {
          const r = await gioiHan(() => (dung ? dongLoi(c, `Chưa chạy: ${dung}`) : motCau(c, i, ctx)));
          if (r.dung) dung = r.dung;
          delete r.dung;
          ra[j] = r;
        }
        tt.xong++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(songSong, viec.length) }, tho));
    await sua(spId, (d) => {
      const luc = now();
      if (!ctx.chi) {
        // chạy cả bộ: lần trước = tổng của lần cuối cũ (để so tốt lên / tệ đi)
        if (d.lan_cuoi) d.lan_truoc = { luc: d.lan_cuoi.luc, ai: d.lan_cuoi.ai || "", tong: d.lan_cuoi.tong, hd_ma: d.lan_cuoi.hd_ma || null };
        d.lan_cuoi = { luc, ai: ctx.ai || "", hd_ma: ctx.hdMa, ket_qua: ra, tong: tongKet(ra) };
        return;
      }
      // chạy lại vài câu: thay đúng câu đó (cùng chữ + cùng có số) trong lần cuối, câu mới thì thêm vào
      const cu = d.lan_cuoi || { luc, ai: ctx.ai || "", hd_ma: ctx.hdMa, ket_qua: [] };
      for (const r of ra) {
        const vt = cu.ket_qua.findIndex((x) => khoa(x.chu) === khoa(r.chu) && !!x.co_so === !!r.co_so);
        if (vt >= 0) cu.ket_qua[vt] = r; else cu.ket_qua.push(r);
      }
      cu.tong = tongKet(cu.ket_qua);
      cu.sua_luc = luc;
      d.lan_cuoi = cu;
    });
  }

  return {
    // { cau, lan_cuoi, lan_truoc, dang_chay }
    async xem(spId) {
      kiemId(spId);
      const d = await doc(spId);
      const tt = dangChay.get(spId);
      return { cau: d.cau, lan_cuoi: d.lan_cuoi, lan_truoc: d.lan_truoc, dang_chay: tt ? { ...tt } : null };
    },
    async luuCau(spId, ds) {
      kiemId(spId);
      const cau = sachCau(ds);
      if (!cau.length) throw Object.assign(new Error("Danh sách câu đang trống — thêm ít nhất 1 câu."), { status: 400 });
      return sua(spId, (d) => { d.cau = cau; return cau; });
    },
    // Thêm câu khách hay gặp từ kho học ([{ chu, so_lan }]): nhiều lần trước, bỏ trùng, tổng tối đa 60
    async tuKhoHoc(spId, cauHayGap) {
      kiemId(spId);
      return sua(spId, (d) => {
        const truoc = d.cau.length;
        const moi = (Array.isArray(cauHayGap) ? cauHayGap : [])
          .filter((x) => String(x?.chu || "").trim())
          .sort((a, b) => (Number(b.so_lan) || 0) - (Number(a.so_lan) || 0))
          .map((x) => ({ chu: String(x.chu).trim(), co_so: false, nhom: "kho_hoc" }));
        const daCo = new Set(d.cau.map((x) => khoa(x.chu)));
        d.cau = sachCau([...d.cau, ...moi.filter((x) => !daCo.has(khoa(x.chu)))]);
        return { cau: d.cau, them: d.cau.length - truoc };
      });
    },
    // Bắt đầu chạy ngầm, trả { xong, tong } ngay. ctx: { k, chung, noiDung, caiDat, token, bin, model, layMau, ai, chi }
    async chay(spId, ctx) {
      kiemId(spId);
      if (dangChay.has(spId)) throw Object.assign(new Error("Bộ thử của sản phẩm này đang chạy — đợi chạy xong."), { status: 409 });
      const d = await doc(spId);
      const chi = Array.isArray(ctx.chi) ? [...new Set(ctx.chi.filter((i) => Number.isInteger(i) && i >= 0 && i < d.cau.length))] : null;
      if (ctx.chi && !chi.length) throw Object.assign(new Error("Câu cần chạy lại không còn trong danh sách."), { status: 400 });
      const viec = (chi || d.cau.map((_, i) => i)).slice(0, MAX_CAU).map((i) => ({ c: d.cau[i], i }));
      if (!viec.length) throw Object.assign(new Error("Danh sách câu đang trống."), { status: 400 });
      const tt = { xong: 0, tong: viec.length, luc: now(), ai: ctx.ai || "", chi: !!chi };
      dangChay.set(spId, tt);
      viecNgam.set(spId, chayNgam(spId, viec, { ...ctx, chi, hdMa: maHd(ctx.noiDung?.huong_dan_ai) }, tt)
        .catch((e) => console.error(`Bộ thử ${spId} lỗi:`, e.message))
        .finally(() => { dangChay.delete(spId); viecNgam.delete(spId); }));
      return { ...tt };
    },
    // Chờ lượt đang chạy của sản phẩm xong (test / tắt máy)
    cho: (spId) => viecNgam.get(spId) || Promise.resolve(),
  };
}

// ── Route cho server.js (người điều phối nối vào khối Bộ não, sau khi có goiNao) ──
export const ROUTE_BO_THU = ["GET /api/kich-ban/bo-thu", "POST /api/kich-ban/bo-thu/chay", "POST /api/kich-ban/bo-thu/cau"];

// → { status, data } hoặc null nếu không phải route bộ thử. body: dữ liệu POST đã đọc ({} với GET).
// goiNao(method, đường dẫn, body) → { status, data }: gọi Bộ não (ký HMAC) — không có thì bỏ ví dụ sale / kho học.
export async function apiBoThu(route, { url, body = {}, boThu, kichBan, store, claudeBin, goiNao, who = "" }) {
  if (!ROUTE_BO_THU.includes(route)) return null;
  const loi = (status, error) => ({ status, data: { error } });
  try {
    const id = idOk(route.startsWith("GET ") ? url?.searchParams?.get("id") || "" : body?.id);
    if (!id) return loi(400, "Thiếu sản phẩm");
    if (route === "GET /api/kich-ban/bo-thu") {
      const d = await boThu.xem(id);
      // ?gon=1: giao diện hỏi tiến độ mỗi 3 giây — bỏ bảng kết quả cho nhẹ (chỉ giữ tổng)
      if (url?.searchParams?.get("gon") === "1" && d.lan_cuoi) { const { ket_qua, ...gon } = d.lan_cuoi; d.lan_cuoi = { ...gon, so_dong: ket_qua?.length || 0 }; }
      return { status: 200, data: d };
    }

    if (route === "POST /api/kich-ban/bo-thu/cau") {
      if (body.tu_kho_hoc === true) {
        let r = null;
        try { if (goiNao) r = await goiNao("GET", `/kho-hoc/${id}/cau-hay-gap?n=60`); } catch { r = null; }
        const ds = r?.status === 200 && Array.isArray(r.data?.cau) ? r.data.cau : null;
        if (!ds || !ds.length) return loi(404, "Kho học chưa có câu hay gặp cho sản phẩm này.");
        return { status: 200, data: await boThu.tuKhoHoc(id, ds) };
      }
      if (!Array.isArray(body.cau)) return loi(400, "Thiếu danh sách câu");
      return { status: 200, data: { cau: await boThu.luuCau(id, body.cau) } };
    }

    // POST /api/kich-ban/bo-thu/chay — lấy kịch bản / kịch bản chung / cài đặt / mã Claude như chat thử
    const kb = await kichBan.xem();
    const k = kb.kich_ban.find((x) => x.id === id);
    if (!k) return loi(404, "Không tìm thấy sản phẩm");
    let noiDung = body.noi_dung && typeof body.noi_dung === "object" && !Array.isArray(body.noi_dung) ? body.noi_dung : null;
    if (!noiDung && goiNao) {
      const r = await goiNao("GET", `/quy-trinh/${id}`);
      if (r.status === 200 && r.data?.noi_dung && typeof r.data.noi_dung === "object") noiDung = r.data.noi_dung;
    }
    if (!noiDung) return loi(400, "Sản phẩm chưa có quy trình bot — soạn quy trình trước khi chạy bộ thử.");
    // kichBan.caiDat() trả { cai_dat, sua_boi, sua_luc } → lấy phần cai_dat (model, kiểu trả lời, thẻ, chữ cấm)
    const cd = await kichBan.caiDat();
    const caiDat = cd?.cai_dat || cd || {};
    const settings = await store.getSettings();
    if (!settings.claudeToken) return loi(400, "Chưa nhập mã kết nối Claude trong Cài đặt.");
    const layMau = goiNao ? async (cau) => {
      const r = await goiNao("GET", `/kho-hoc/${id}/mau?cau=${encodeURIComponent(String(cau).slice(0, 500))}`);
      return r.status === 200 && Array.isArray(r.data?.mau) ? r.data.mau : [];
    } : null;
    const dang = await boThu.chay(id, {
      k, chung: kb.kich_ban.find((x) => x.id !== id && String(x.ten || "").startsWith("📌")), noiDung, caiDat,
      token: settings.claudeToken, bin: claudeBin, model: caiDat?.chung?.model === "haiku" ? "haiku" : "sonnet",
      layMau, ai: String(who || "").slice(0, 60), chi: Array.isArray(body.chi) ? body.chi : null,
    });
    return { status: 200, data: { dang_chay: dang } };
  } catch (e) {
    return loi(e.status || 400, e.message || "Lỗi bộ thử");
  }
}

// Tóm tắt lần chạy cuối cho Bộ não khi "Tạo đề xuất mới" (nguồn bộ thử): tổng + các câu chưa đạt (gọn, không có số thật)
export function choBoNao(lanCuoi, toiDa = 25) {
  if (!lanCuoi?.ket_qua) return null;
  return {
    luc: lanCuoi.luc, tong: lanCuoi.tong,
    chua_dat: lanCuoi.ket_qua.filter((x) => !x.dat && !x.loi).slice(0, toiDa).map((x) => ({
      cau: x.chu, co_so: !!x.co_so, nhom: x.nhom, bot: (x.tin || []).join("\n").slice(0, 1200), dich: (x.dich || []).join("\n").slice(0, 1200),
      diem: x.diem, kiem: x.kiem || [], nhan_xet: x.nhan_xet || "", vi_pham: x.vi_pham || [],
    })),
  };
}
