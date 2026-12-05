// BOT TỰ HỎI PANCAKE (thay webhook — webhook Pancake tính thêm 2 suất / page vào gói cước): mỗi 3 giây, với từng page đang bật bot,
// lấy 60 cuộc chat cập nhật gần nhất bằng token API của page; cuộc nào có cập nhật mới thì lấy 30 tin gần nhất, tin nào chưa xử lý
// thì đưa vào bộ máy y như webhook gửi tới (may.nhanWebhook). Có webhook cùng lúc cũng không sao: bộ máy chống trùng theo id tin.
// Lần đầu bật / máy chủ tắt lâu: chỉ đọc tin trong 15 phút gần nhất (không trả lời tin cũ).

const LUI_TOI_DA_MS = 15 * 60 * 1000;
const DU_MS = 10_000;   // đồng hồ Pancake / máy chủ lệch nhau → đọc lùi 10 giây (trùng thì bộ máy bỏ qua)
const thoiGian = (s) => { if (!s) return NaN; const x = String(s); return Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(x) ? x : `${x}Z`); };

// layPageBat() → [{ id, token, binh_luan: bool }] page đang bật bot (không tắt khẩn)
export function createHoiTin({ kho, pancake, may, layPageBat, now = Date.now, log = console }) {
  const daXuLy = new Set();   // id tin đã đưa vào bộ máy (đỡ đưa lại tin mà bộ máy bỏ qua không ghi, vd tin người không phải người thử)
  const daThay = new Map();   // conv → updated_at (ms) đã xem
  let dangChay = false;
  const trangThai = { lan_cuoi: null, loi: "", so_page: 0 };

  const nho = (id) => { daXuLy.add(id); if (daXuLy.size > 20000) { const bo = [...daXuLy].slice(0, 10000); for (const x of bo) daXuLy.delete(x); } };

  async function motPage(p) {
    const t = now();
    let moc = kho.mocHoiTin(p.id);
    if (moc == null || moc < t - LUI_TOI_DA_MS) moc = t - (moc == null ? DU_MS : LUI_TOI_DA_MS);
    const ds = await pancake.hoiThoaiGan(p.id, p.token);
    may.nhoDsHoiThoai?.(p.id, ds);
    let mocMoi = moc;
    // cũ → mới để tin của các cuộc chat vào bộ máy theo đúng thứ tự thời gian
    // Pancake ghi giờ tới giây: tin thứ 2 trong cùng giây không đổi updated_at → cuộc vừa cập nhật (< 10 giây) thì xem lại
    const coMoi = (c) => { const da = daThay.get(c.id); return da == null || c.cap > da || (c.cap === da && t - c.cap < DU_MS); };
    const moi = ds.map((c) => ({ ...c, cap: thoiGian(c.updated_at) })).filter((c) => Number.isFinite(c.cap) && c.cap > moc - DU_MS && coMoi(c))
      .sort((a, b) => a.cap - b.cap);
    for (const c of moi) {
      const laBl = String(c.type || "").toUpperCase() === "COMMENT";
      if (laBl && !p.binh_luan) { daThay.set(c.id, c.cap); continue; }
      if (!laBl && !["INBOX", ""].includes(String(c.type || "INBOX").toUpperCase())) { daThay.set(c.id, c.cap); continue; }
      const tin = (await pancake.tinHoiThoai(p.id, p.token, c.id))
        .map((m) => ({ ...m, luc: thoiGian(m.inserted_at) }))
        .filter((m) => m?.id && !daXuLy.has(String(m.id)) && !kho.coTin(m.id) && (!Number.isFinite(m.luc) || m.luc > moc - DU_MS))
        .sort((a, b) => (a.luc || 0) - (b.luc || 0));
      for (const m of tin) {
        nho(String(m.id));
        await may.nhanWebhook({
          event_type: "messaging", page_id: p.id,
          data: {
            conversation: { id: c.id, type: c.type || "INBOX", from: c.from || undefined, ad_ids: c.ad_ids },
            message: { ...m, page_id: m.page_id || p.id, conversation_id: c.id, type: m.type || c.type },
            ...(c.post_id ? { post: { id: c.post_id } } : {}),
          },
        }).catch((e) => log.error?.(`[bot] hỏi tin ${c.id}: ${e.message}`));
      }
      daThay.set(c.id, c.cap);
      if (c.cap > mocMoi) mocMoi = c.cap;
    }
    if (daThay.size > 5000) { const bo = [...daThay.keys()].slice(0, 2500); for (const k of bo) daThay.delete(k); }
    kho.datMocHoiTin(p.id, Math.max(mocMoi, moc));
  }

  return {
    // 1 nhịp: các page chạy song song (mỗi page có giới hạn 5 lệnh/giây riêng); nhịp trước chưa xong thì bỏ nhịp này
    async nhip() {
      if (dangChay) return;
      dangChay = true;
      try {
        const pages = await layPageBat();
        trangThai.so_page = pages.length;
        if (!pages.length) return;
        const kq = await Promise.allSettled(pages.map((p) => motPage(p)));
        const loi = kq.filter((r) => r.status === "rejected").map((r) => String(r.reason?.message || r.reason).slice(0, 200));
        trangThai.loi = loi[0] || "";
        if (loi.length < pages.length) trangThai.lan_cuoi = now();
      } finally { dangChay = false; }
    },
    trangThai: () => ({ ...trangThai }),
  };
}
