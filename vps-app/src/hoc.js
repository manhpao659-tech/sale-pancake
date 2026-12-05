// APP TỔNG — chatbot SALE, giai đoạn 1: LƯU HỘI THOẠI ĐỂ HỌC (SALE chỉ giữ hội thoại ~2 tuần, Pancake trả có hạn).
// Mỗi lượt tổng hợp đọc tin nhắn từng hội thoại → learningThread() (src/transcript.js) → ghi vào
// <DATA_DIR>/hoi-thoai/YYYY-MM-DD.json (ngày giờ VN của tin khách cuối), dạng { <id hội thoại>: bản ghi }, lượt sau ghi đè bản mới hơn.
// Nội dung ĐÃ CHE SỐ. Số khách gửi chỉ lưu dạng băm (so_dt_bam) để nối với đơn POS — không bao giờ lưu số gốc.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const GIU_NGAY = 400;
const VN_MS = 7 * 3600 * 1000;
export const ngayVN = (ms) => new Date(ms + VN_MS).toISOString().slice(0, 10);

// Số di động Mông Cổ 8 chữ số; có mã nước (+976 / 976…) thì lấy 8 số cuối. Ít hơn 8 chữ số → bỏ.
export function chuanSoDt(s) {
  const d = String(s || "").replace(/\D/g, "");
  return d.length >= 8 ? d.slice(-8) : null;
}
// Băm để nối với POS (POS băm cùng cách: sha256("sdt:" + 8 số cuối)). Chỉ dùng nội bộ, không gửi ra ngoài.
export const bamSoDt = (s) => {
  const c = chuanSoDt(s);
  return c ? createHash("sha256").update(`sdt:${c}`).digest("hex") : null;
};

const thuMuc = (dataDir) => path.join(dataDir, "hoi-thoai");
const tepNgay = (dataDir, ngay) => path.join(thuMuc(dataDir), `${ngay}.json`);

async function docTep(p) {
  try {
    const j = JSON.parse(await readFile(p, "utf8"));
    return j && typeof j === "object" && !Array.isArray(j) ? j : {};
  } catch (e) {
    if (e.code !== "ENOENT") console.error(`hoi-thoai: ${path.basename(p)} hỏng, coi như trống:`, e.message);
    return {};
  }
}

// Bỏ số gốc (phones) → so_dt_bam. Bản ghi không có tin khách thì bỏ qua.
export function sachBanGhi(rec) {
  if (!rec?.id || !rec.tin_khach_cuoi_luc) return null;
  const { phones = [], ...r } = rec;
  const bam = [...new Set(phones.map(bamSoDt).filter(Boolean))];
  return { ...r, so_dt_bam: bam };
}

// Hàng đợi ghi riêng (mọi lần ghi đi lần lượt, ghi file tạm rồi đổi tên).
let hangDoi = Promise.resolve();
export function luuHoiThoai(dataDir, records, nowMs = Date.now()) {
  const viec = hangDoi.catch(() => {}).then(async () => {
    const theoNgay = new Map();
    for (const rec of records) {
      const r = sachBanGhi(rec);
      if (!r) continue;
      const ngay = ngayVN(r.tin_khach_cuoi_luc);
      if (!theoNgay.has(ngay)) theoNgay.set(ngay, []);
      theoNgay.get(ngay).push(r);
    }
    if (!theoNgay.size) return 0;
    await mkdir(thuMuc(dataDir), { recursive: true, mode: 0o700 });
    let ghi = 0;
    for (const [ngay, ds] of theoNgay) {
      const p = tepNgay(dataDir, ngay);
      const cu = await docTep(p);
      for (const r of ds) {
        const old = cu[r.id];
        if (!old || (old.tin_cuoi_luc || 0) <= (r.tin_cuoi_luc || 0)) { cu[r.id] = { ...r, luu_luc: nowMs }; ghi++; }
      }
      const tmp = `${p}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(cu), { mode: 0o600 });
      await rename(tmp, p);
    }
    // Dọn tệp cũ hơn 400 ngày
    const han = ngayVN(nowMs - GIU_NGAY * 86400000);
    for (const f of await readdir(thuMuc(dataDir)).catch(() => [])) {
      if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < han) await rm(path.join(thuMuc(dataDir), f), { force: true });
    }
    return ghi;
  });
  hangDoi = viec;
  return viec;
}

// Đọc các ngày (đã kiểm dạng ngày). Trả { ngay: { id: bản ghi } }.
export async function docHoiThoai(dataDir, days) {
  const out = {};
  for (const d of days) out[d] = await docTep(tepNgay(dataDir, d));
  return out;
}
