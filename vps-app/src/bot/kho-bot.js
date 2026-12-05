// Kho của bot chat (SQLite <DATA_DIR>/bot.db): trạng thái từng cuộc chat, tin nhắn (để AI đọc ngữ cảnh), id tin bot đã gửi
// (phân biệt bot với sale — Pancake không cho biết tin của page do ai gửi), lịch hẹn bền (nhắc lại / bật lại bot), nhật ký sự kiện (đo lường).
// Số điện thoại KHÔNG lưu — chỉ cờ co_so; chữ tin nhắn khách được che số trước khi ghi.

import { DatabaseSync } from "node:sqlite";

export function moKhoBot(file) {
  const d = new DatabaseSync(file);
  d.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS hoi_thoai (
      conv_id TEXT PRIMARY KEY, page_id TEXT, khach_id TEXT, khach_ten TEXT, page_customer_id TEXT,
      giu TEXT DEFAULT 'bot',          -- bot | nguoi (sale đang giữ)
      tam_dung_den INTEGER,            -- sale giữ tới lúc này (null = tới khi bật lại tay)
      buoc TEXT DEFAULT 'moi',         -- moi (chưa gửi tin mở đầu) | ai
      co_so INTEGER DEFAULT 0, ad_id TEXT, sp_id TEXT,
      tin_cuoi_khach INTEGER, tin_cuoi_trang INTEGER, tao_luc INTEGER, cap_nhat INTEGER);
    CREATE TABLE IF NOT EXISTS tin (id TEXT PRIMARY KEY, conv_id TEXT, ai TEXT, chu TEXT, luc INTEGER);
    CREATE INDEX IF NOT EXISTS tin_conv ON tin (conv_id, luc);
    CREATE TABLE IF NOT EXISTS tin_bot (id TEXT PRIMARY KEY, conv_id TEXT, luc INTEGER);
    CREATE TABLE IF NOT EXISTS hen (id INTEGER PRIMARY KEY AUTOINCREMENT, conv_id TEXT, loai TEXT, luc INTEGER, du_lieu TEXT, xong INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS hen_luc ON hen (xong, luc);
    CREATE TABLE IF NOT EXISTS nhat_ky (id INTEGER PRIMARY KEY AUTOINCREMENT, luc INTEGER, page_id TEXT, conv_id TEXT, loai TEXT, du_lieu TEXT);
    CREATE INDEX IF NOT EXISTS nhat_ky_luc ON nhat_ky (luc);
    CREATE INDEX IF NOT EXISTS nhat_ky_conv ON nhat_ky (conv_id, loai);
    CREATE INDEX IF NOT EXISTS hoi_thoai_cap ON hoi_thoai (cap_nhat);
    -- khách đã bình luận (bot trả lời riêng) → khi khách nhắn inbox thì bot nhận như khách từ quảng cáo
    CREATE TABLE IF NOT EXISTS khach_bl (page_id TEXT, khach_key TEXT, luc INTEGER, PRIMARY KEY (page_id, khach_key));
    -- bot tự hỏi Pancake (không webhook): đã đọc tới mốc nào của từng page
    CREATE TABLE IF NOT EXISTS hoi_tin (page_id TEXT PRIMARY KEY, moc INTEGER);`);
  // Cột thêm sau (kho đã có dữ liệu thì thêm cột, không tạo lại bảng)
  for (const cot of ["xu_ly_den INTEGER", "the_da_gan TEXT", "ten_ad TEXT", "la_thu INTEGER DEFAULT 0"]) {
    try { d.exec(`ALTER TABLE hoi_thoai ADD COLUMN ${cot}`); } catch { /* đã có */ }
  }
  // Hẹn đang chạy dở lúc máy chủ chết đột ngột (xong = 3) → chạy lại (mở kho = tiến trình mới, không ai đang chạy chúng)
  d.exec("UPDATE hen SET xong = 0 WHERE xong = 3");
  const q = (sql) => d.prepare(sql);
  const s = {
    hc: q("SELECT * FROM hoi_thoai WHERE conv_id = ?"),
    taoHc: q(`INSERT INTO hoi_thoai (conv_id, page_id, khach_id, khach_ten, page_customer_id, ad_id, sp_id, tao_luc, cap_nhat)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(conv_id) DO NOTHING`),
    capHc: q("UPDATE hoi_thoai SET khach_ten = COALESCE(?, khach_ten), page_customer_id = COALESCE(?, page_customer_id), ad_id = COALESCE(?, ad_id), sp_id = COALESCE(?, sp_id), cap_nhat = ? WHERE conv_id = ?"),
    khachNhan: q("UPDATE hoi_thoai SET tin_cuoi_khach = MAX(COALESCE(tin_cuoi_khach, 0), ?), co_so = MAX(co_so, ?), cap_nhat = ? WHERE conv_id = ?"),
    trangNhan: q("UPDATE hoi_thoai SET tin_cuoi_trang = ?, cap_nhat = ? WHERE conv_id = ?"),
    giu: q("UPDATE hoi_thoai SET giu = ?, tam_dung_den = ?, cap_nhat = ? WHERE conv_id = ?"),
    buoc: q("UPDATE hoi_thoai SET buoc = ?, cap_nhat = ? WHERE conv_id = ?"),
    coTin: q("SELECT 1 FROM tin WHERE id = ?"),
    ghiTin: q("INSERT OR IGNORE INTO tin (id, conv_id, ai, chu, luc) VALUES (?, ?, ?, ?, ?)"),
    tinGan: q("SELECT ai, chu, luc FROM tin WHERE conv_id = ? ORDER BY luc DESC, rowid DESC LIMIT ?"),
    ghiTinBot: q("INSERT OR IGNORE INTO tin_bot (id, conv_id, luc) VALUES (?, ?, ?)"),
    laTinBot: q("SELECT 1 FROM tin_bot WHERE id = ?"),
    themHen: q("INSERT INTO hen (conv_id, loai, luc, du_lieu) VALUES (?, ?, ?, ?)"),
    huyHen: q("UPDATE hen SET xong = 2 WHERE conv_id = ? AND loai = ? AND xong = 0"),
    henDen: q("SELECT * FROM hen WHERE xong = 0 AND luc <= ? ORDER BY luc LIMIT ?"),
    xongHen: q("UPDATE hen SET xong = 1 WHERE id = ?"),
    nhanHen: q("UPDATE hen SET xong = 3 WHERE id = ?"),
    ghiNk: q("INSERT INTO nhat_ky (luc, page_id, conv_id, loai, du_lieu) VALUES (?, ?, ?, ?, ?)"),
    demNkConv: q("SELECT COUNT(*) n FROM nhat_ky WHERE conv_id = ? AND loai = ? AND luc >= ?"),
    coNk: q("SELECT 1 FROM nhat_ky WHERE conv_id = ? AND loai = ? AND du_lieu LIKE ? LIMIT 1"),
    nkGan: q("SELECT n.luc, n.page_id, n.conv_id, n.loai, n.du_lieu, h.khach_ten FROM nhat_ky n LEFT JOIN hoi_thoai h ON h.conv_id = n.conv_id ORDER BY n.id DESC LIMIT ?"),
    demNk: q("SELECT page_id, loai, COUNT(*) n, COUNT(DISTINCT conv_id) k FROM nhat_ky WHERE luc >= ? GROUP BY page_id, loai"),
    xuLy: q("UPDATE hoi_thoai SET xu_ly_den = ? WHERE conv_id = ?"),
    tenAd: q("UPDATE hoi_thoai SET ten_ad = ? WHERE page_id = ? AND ad_id = ?"),
    the: q("UPDATE hoi_thoai SET the_da_gan = ? WHERE conv_id = ?"),
    laThu: q("UPDATE hoi_thoai SET la_thu = 1 WHERE conv_id = ?"),
    dsHc: q("SELECT * FROM hoi_thoai ORDER BY cap_nhat DESC LIMIT ?"),
    tinConv: q("SELECT id, ai, chu, luc FROM tin WHERE conv_id = ? ORDER BY luc DESC, rowid DESC LIMIT ?"),
    nkConv: q("SELECT luc, loai, du_lieu FROM nhat_ky WHERE conv_id = ? ORDER BY id DESC LIMIT ?"),
    dsAd: q("SELECT page_id, ad_id, MAX(ten_ad) ten_ad, COUNT(*) n, MAX(tao_luc) cuoi FROM hoi_thoai WHERE ad_id IS NOT NULL AND ad_id <> '' GROUP BY page_id, ad_id ORDER BY cuoi DESC LIMIT 200"),
    ghiBl: q("INSERT INTO khach_bl (page_id, khach_key, luc) VALUES (?, ?, ?) ON CONFLICT(page_id, khach_key) DO UPDATE SET luc = excluded.luc"),
    daBl: q("SELECT 1 FROM khach_bl WHERE page_id = ? AND khach_key = ? AND luc >= ?"),
    mocHt: q("SELECT moc FROM hoi_tin WHERE page_id = ?"),
    datMocHt: q("INSERT INTO hoi_tin (page_id, moc) VALUES (?, ?) ON CONFLICT(page_id) DO UPDATE SET moc = excluded.moc"),
    coSoKhach: q("SELECT 1 FROM hoi_thoai WHERE page_id = ? AND page_customer_id = ? AND co_so = 1 LIMIT 1"),
    usdTu: q("SELECT SUM(CAST(json_extract(du_lieu, '$.usd') AS REAL)) u FROM nhat_ky WHERE luc >= ? AND loai IN ('ai_tra_loi', 'nhac_ai', 'kiem_chan')"),
    tienNk: q("SELECT page_id, SUM(CAST(json_extract(du_lieu, '$.usd') AS REAL)) usd FROM nhat_ky WHERE luc >= ? AND loai IN ('ai_tra_loi', 'nhac_ai', 'kiem_chan') GROUP BY page_id"),
    donNk: q("DELETE FROM nhat_ky WHERE luc < ?"),
    donTin: q("DELETE FROM tin WHERE luc < ?"),
    donHen: q("DELETE FROM hen WHERE xong <> 0 AND luc < ?"),
    donTinBot: q("DELETE FROM tin_bot WHERE luc < ?"),
    donBl: q("DELETE FROM khach_bl WHERE luc < ?"),
  };
  const json = (v, mac) => { try { return JSON.parse(v); } catch { return mac; } };
  const hc = (r) => (r ? { ...r, the_da_gan: json(r.the_da_gan, []) } : null);
  return {
    db: d,   // cho các phần chỉ đọc (số liệu bot, dữ liệu học của Bộ não)
    hoiThoai: (id) => hc(s.hc.get(String(id))),
    taoHoiThoai({ conv_id, page_id, khach_id, khach_ten, page_customer_id, ad_id, sp_id }, luc) {
      s.taoHc.run(conv_id, page_id, khach_id || null, khach_ten || null, page_customer_id || null, ad_id || null, sp_id || null, luc, luc);
      s.capHc.run(khach_ten || null, page_customer_id || null, ad_id || null, sp_id || null, luc, conv_id);
      return hc(s.hc.get(conv_id));
    },
    datXuLyDen: (id, luc) => s.xuLy.run(luc, id),
    datLaThu: (id) => s.laThu.run(id),
    datTenAd: (page, ad, ten) => s.tenAd.run(ten, page, ad),
    // Thẻ bot đã gắn cho cuộc chat (không gắn lại mỗi lượt cho đỡ tốn lệnh Pancake)
    themThe(id, ten) {
      const cu = hc(s.hc.get(id))?.the_da_gan || [];
      if (cu.includes(ten)) return false;
      s.the.run(JSON.stringify([...cu, ten].slice(-20)), id);
      return true;
    },
    dsHoiThoai: (n = 100) => s.dsHc.all(n).map(hc),
    // Tin của 1 cuộc chat cho màn xem (cũ → mới), giữ ai = khach / bot / sale
    tinCuaHoiThoai: (conv, n = 200) => s.tinConv.all(conv, n).reverse(),
    nhatKyHoiThoai: (conv, n = 100) => s.nkConv.all(conv, n).map((r) => ({ ...r, du_lieu: json(r.du_lieu, {}) })),
    dsAd: () => s.dsAd.all(),
    ghiBinhLuan: (page, key, luc) => s.ghiBl.run(page, key, luc),
    daBinhLuan: (page, key, tu) => !!s.daBl.get(page, key, tu),
    mocHoiTin: (page) => s.mocHt.get(String(page))?.moc ?? null,
    datMocHoiTin: (page, moc) => s.datMocHt.run(String(page), moc),
    coSoTheoKhach: (page, pcid) => !!(pcid && s.coSoKhach.get(page, pcid)),
    khachNhan: (id, luc, coSo) => s.khachNhan.run(luc, coSo ? 1 : 0, luc, id),
    trangNhan: (id, luc) => s.trangNhan.run(luc, luc, id),
    datGiu: (id, giu, den, luc) => s.giu.run(giu, den ?? null, luc, id),
    datBuoc: (id, buoc, luc) => s.buoc.run(buoc, luc, id),
    coTin: (id) => !!s.coTin.get(String(id)),
    ghiTin: (id, conv, ai, chu, luc) => s.ghiTin.run(String(id), conv, ai, String(chu || "").slice(0, 4000), luc),
    // N tin gần nhất (cũ → mới), dạng cho AI: khach / bot (tin page — bot hoặc sale — đều là "Page")
    tinGanNhat: (conv, n = 30) => s.tinGan.all(conv, n).reverse().map((r) => ({ ai: r.ai === "khach" ? "khach" : "bot", chu: r.chu, luc: r.luc })),
    ghiTinBot: (id, conv, luc) => s.ghiTinBot.run(String(id), conv, luc),
    laTinBot: (id) => !!s.laTinBot.get(String(id)),
    themHen: (conv, loai, luc, duLieu = {}) => s.themHen.run(conv, loai, luc, JSON.stringify(duLieu)),
    huyHen: (conv, loai) => s.huyHen.run(conv, loai),
    henDen: (luc, n = 50) => s.henDen.all(luc, n).map((r) => ({ ...r, du_lieu: json(r.du_lieu, {}) })),
    xongHen: (id) => s.xongHen.run(id),
    nhanHen: (id) => s.nhanHen.run(id),
    ghiNhatKy: (luc, page, conv, loai, duLieu = {}) => s.ghiNk.run(luc, page || null, conv || null, loai, JSON.stringify(duLieu)),
    usdTu: (tu) => s.usdTu.get(tu).u || 0,
    demNhatKy: (conv, loai, tu = 0) => s.demNkConv.get(conv, loai, tu).n,
    coNhatKy: (conv, loai, chua = "") => !!s.coNk.get(conv, loai, `%${chua}%`),
    nhatKyGan: (n = 40) => s.nkGan.all(n).map((r) => ({ ...r, du_lieu: json(r.du_lieu, {}) })),
    // Số liệu theo page từ mốc thời gian: số sự kiện + số cuộc chat từng loại, tiền AI (USD)
    thongKe(tu) {
      const out = {};
      for (const r of s.demNk.all(tu)) { out[r.page_id] ??= { su_kien: {}, usd: 0 }; out[r.page_id].su_kien[r.loai] = { n: r.n, khach: r.k }; }
      for (const r of s.tienNk.all(tu)) { out[r.page_id] ??= { su_kien: {}, usd: 0 }; out[r.page_id].usd = Math.round((r.usd || 0) * 10000) / 10000; }
      return out;
    },
    // Dọn: nhật ký giữ 120 ngày, chữ tin nhắn 30 ngày (đủ ngữ cảnh + nhắc lại), hẹn đã xong 7 ngày
    don(luc) {
      s.donNk.run(luc - 120 * 86400000);
      s.donTin.run(luc - 30 * 86400000);
      s.donHen.run(luc - 7 * 86400000);
      s.donTinBot.run(luc - 30 * 86400000);
      s.donBl.run(luc - 30 * 86400000);
    },
    dong: () => d.close(),
  };
}
