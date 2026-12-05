// TRẢ LỜI MẪU (docs/BOT-CHAY-THAT.md mục 7): câu khách hay hỏi (giá, ship, cách dùng…) → gửi câu soạn sẵn anh đã duyệt, KHÔNG gọi AI (0đ).
// Dùng chung bot thật (may-bot.js) và chat thử (server.js) để 2 nơi khớp giống nhau.
import { dsTu, gocCacTu, ganGiong } from "./chuan-hoa.js";

export const MAX_TU_KHACH = 15;   // tin khách dài hơn → câu phức tạp, để AI

// Chữ các tin khách từ sau tin cuối của page (lượt khách đang chờ trả lời)
export function chuKhachMoi(tin) {
  const out = [];
  for (let i = tin.length - 1; i >= 0 && tin[i].ai === "khach"; i--) out.unshift(tin[i].chu);
  return out.join(" ").trim();
}

// Mẫu khớp tốt nhất (từ khoá dài nhất) hoặc null. Từ khoá nhiều chữ: mọi chữ phải có trong tin (theo gốc từ, chịu đuôi + gõ sai 1 chữ).
export function khopMau(chu, dsMau, { coSo = false, daDung = [] } = {}) {
  const soTu = dsTu(chu).length;
  if (!soTu || soTu > MAX_TU_KHACH) return null;
  const goc = gocCacTu(chu);
  let tot = null, diem = 0;
  for (const m of Array.isArray(dsMau) ? dsMau : []) {
    if (!m?.id || m.bat === false || !Array.isArray(m.noi_dung) || !m.noi_dung.length || daDung.includes(m.id)) continue;
    if ((m.cho === "chua_so" && coSo) || (m.cho === "co_so" && !coSo)) continue;
    for (const kw of Array.isArray(m.tu_khoa) ? m.tu_khoa : []) {
      const kg = gocCacTu(kw);
      if (!kg.length || !kg.every((k) => goc.some((g) => ganGiong(k, g)))) continue;
      const d = kg.join("").length;
      if (d > diem) { diem = d; tot = m; }
    }
  }
  return tot;
}
