// Mess mới + số điện thoại từng page trong 1 khoảng giờ — cho báo cáo MKT (khung gọi, ngày quảng cáo 20h hôm trước → 20h).
// Đọc thống kê Pancake (statistics/pages, theo giờ) bằng token page SALE đang giữ; giữ kết quả 5 phút (báo cáo gửi nhiều nơi cùng lúc).
import { createPancakeClient } from "../../src/pancake.js";

const GIU_MS = 5 * 60000;
const dem = new Map();

// nv: kèm số theo nhân viên từng page (thống kê Pancake statistics/users) — báo cáo tổng tách sale tự xin / bot xin cùng khung giờ
// bat: chỉ page đang bật trong SALE (đúng tập page báo cáo SALE đọc) — báo cáo tổng dùng để khớp báo cáo SALE
export async function soMessTheoPage({ store, fetchImpl = fetch, tu, den, songSong = 4, now = Date.now, nv = false, bat = false }) {
  const khoa = `${tu}|${den}|${nv ? 1 : 0}|${bat ? 1 : 0}`;
  const c = dem.get(khoa);
  if (c && now() - c.luc < GIU_MS) return c.v;
  const s = await store.getSettings();
  const pages = (s.pages || []).filter((p) => p.pageAccessToken && (!bat || p.enabled));
  const client = createPancakeClient({ fetchImpl });
  const out = [];
  let i = 0;
  const chay = async () => {
    while (i < pages.length) {
      const p = pages[i++];
      try {
        const st = await client.getPageStats({ pageId: p.id, pageAccessToken: p.pageAccessToken, since: Math.floor(tu / 1000), until: Math.floor(den / 1000) });
        // so = mọi lần khách để lại số, gồm khách cũ (như báo cáo SALE — anh 18/11); so_moi = chỉ số mới
        const dong = { id: String(p.id), ten: p.name || "", mess: st.newInbox || 0, so: Math.max(st.phones || 0, st.uniquePhones || 0), so_moi: st.uniquePhones || 0, mess_cu: st.oldInteractive || 0 };
        if (nv) {
          const ds = await client.getStaffStats({ pageId: p.id, pageAccessToken: p.pageAccessToken, sinceMs: tu, untilMs: den });
          dong.nv = ds.map((u) => ({ ten: u.name, so: u.phones || 0, mess: u.uniqueInbox || 0 }));
        }
        out.push(dong);
      } catch (e) {
        out.push({ id: String(p.id), ten: p.name || "", mess: null, so: null, loi: String(e.message || e).slice(0, 120) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(songSong, pages.length) }, chay));
  const v = { tu, den, pages: out.sort((a, b) => (b.mess || 0) - (a.mess || 0)) };
  dem.set(khoa, { luc: now(), v });
  if (dem.size > 20) dem.delete(dem.keys().next().value);
  return v;
}
