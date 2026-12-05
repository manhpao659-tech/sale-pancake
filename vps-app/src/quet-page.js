// Tự quét page Pancake (anh 18/11: "page này anh có thêm rồi mà, hay hệ thống không tự lấy thêm page"): danh sách page của SALE trước
// chỉ đổi khi bấm "Tải lại page" → page mới bật trong Pancake không vào SALE, báo cáo thiếu số. Mỗi lượt:
//   • page Pancake đang kích hoạt mà SALE chưa có → thêm (bật sẵn, như "Tải lại page")
//   • page chưa có token → thử tạo token (gói cước Pancake hết hạn / chưa có thì lỗi; mỗi page thử lại tối đa 1 lần / 3 giờ)
//   • KHÔNG xoá page nào (page Pancake tạm không liệt kê vẫn có thể còn token đọc được) — Pancake trả rỗng thì bỏ cả lượt
// Ghi lại bằng cách hoà vào cài đặt MỚI NHẤT lúc lưu (người dùng vừa bật / tắt page trong lúc quét không bị ghi đè).
import { createPancakeClient } from "../../src/pancake.js";

export const THU_LAI_TOKEN_MS = 3 * 3600 * 1000;

export async function quetPageMoi({ store, fetchImpl = fetch, now = Date.now, nho = new Map(), thuLaiMs = THU_LAI_TOKEN_MS, taoToken = process.env.APP_TONG_LOCAL !== "1" }) {
  const s = await store.getSettings();
  const userToken = s.pancakeUserToken;
  if (!userToken) return { bo_qua: "Chưa có token Pancake" };
  const client = createPancakeClient({ fetchImpl });
  const listed = await client.listPages(userToken);
  if (!listed.length) return { bo_qua: "Pancake không trả page nào" };
  const cu = new Map((s.pages || []).map((p) => [String(p.id), p]));
  const doi = new Map();   // id → phần thay đổi (hoặc page mới đầy đủ)
  const them = [], coToken = [], loi = [];
  for (const l of listed) {
    const p = cu.get(l.id);
    const x = p ? {} : { id: l.id, name: l.name, platform: l.platform, enabled: true, pageAccessToken: l.pageAccessToken || "", tokenError: "", moi: true };
    if (!p) them.push(l.name);
    else {
      if (l.name && l.name !== p.name) x.name = l.name;
      if (l.pageAccessToken && !p.pageAccessToken) { x.pageAccessToken = l.pageAccessToken; x.tokenError = ""; coToken.push(l.name); }
    }
    const coSan = (p?.pageAccessToken || x.pageAccessToken);
    const lanTruoc = nho.get(l.id);   // chưa thử lần nào → thử ngay; đã thử → đợi đủ thuLaiMs
    if (!coSan && taoToken && (lanTruoc == null || now() - lanTruoc >= thuLaiMs)) {
      nho.set(l.id, now());
      try {
        const t = await client.generatePageToken(userToken, l.id);
        if (t) { x.pageAccessToken = t; x.tokenError = ""; coToken.push(l.name); } else x.tokenError = "Pancake không trả về token";
      } catch (e) {
        x.tokenError = String(e?.message || e).slice(0, 200);
        loi.push({ name: l.name, error: x.tokenError });
      }
    }
    if (Object.keys(x).length) doi.set(l.id, x);
  }
  if (!doi.size) return { them, co_token: coToken, loi, tong: cu.size };
  const moiNhat = await store.getSettings();   // hoà vào bản mới nhất
  const pages = (moiNhat.pages || []).map((p) => {
    const x = doi.get(String(p.id));
    if (!x) return p;
    const { moi, ...phan } = x;
    return moi ? p : { ...p, ...phan };
  });
  for (const [id, x] of doi) if (x.moi && !pages.some((p) => String(p.id) === id)) { const { moi, ...page } = x; pages.push(page); }
  await store.saveSettings({ pages });
  return { them, co_token: coToken, loi, tong: pages.length };
}
