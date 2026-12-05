// Bộ máy bot chạy thật với Pancake giả + AI giả + đồng hồ giả (không gọi gì ra ngoài)
import { test } from "node:test";
import assert from "node:assert/strict";
import { moKhoBot } from "../src/bot/kho-bot.js";
import { createBotMay, trongGio, trongTyLe, laNguoiThu, chuCua, CUA_SO_MS } from "../src/bot/may-bot.js";

const PAGE = "111", PHUT = 60000;
const K = { id: "sp1", ten: "Earcare", ngon_ngu: "mn", kich_ban: "Үнэ 120,000₮. Хүргэлт үнэгүй.", trang_thai: "da_duyet",
  anh: [{ id: "a1aaaa", ten: "Feedback 1", dung_khi: "feedback" }, { id: "a2bbbb", ten: "Nhà máy", dung_khi: "nha_may" }] };
const K2 = { id: "sp2", ten: "Xịt tai", ngon_ngu: "mn", kich_ban: "Үнэ 90,000₮", trang_thai: "da_duyet", anh: [] };
const ND = {
  mo_dau: [{ loai: "chu", mn: "Сайн байна уу {ten_khach}!" }, { loai: "anh", id: "a1aaaa" }, { loai: "anh", id: "a2bbbb" }, { loai: "chu", mn: "Танд ямар асуудал байна вэ?" }],
  mo_dau_xin_so: [{ loai: "chu", mn: "Утасны дугаараа үлдээгээрэй" }],
  huong_dan_ai: "Үнэ 120,000₮. Цөөн асуулт асуу.",
  luat: { can_nguoi: true, nhac_lai: true, nhac: [{ sau: 45, cho: "tat_ca", cach: "ai", goi_y: "nhắc nhẹ", giam: 0, noi_dung: [] },
    { sau: 600, cho: "chua_so", cach: "co_dinh", noi_dung: [{ loai: "chu", mn: "Сануулга" }] }, { sau: 2000, cho: "tat_ca", cach: "ai", noi_dung: [] }] },
};
const CAI_DAT = (them = {}) => ({
  chung: { kich_hoat: "quang_cao", gui_anh: "album", model: "sonnet", gom_giay: 8, nguoi_thu: ["Bat Thu"], ty_le: 100, tu_cam: [], ...(them.chung || {}) },
  sale_vao: { bat_lai_sau_phut: 30 }, pancake: { sau_tra_loi: "giu_nguyen", loi_chua_doc: true },
  the: { co_so: "ĐÃ CÓ SỐ", can_nguoi: "CẦN NGƯỜI", bot_loi: "BOT LỖI" },
  binh_luan: { tra_loi: true, inbox: true, noi_dung: "Баярлалаа {ten_khach}", noi_dung_co_so: "Залгана", noi_dung_inbox: "Сайн уу, асуудал юу вэ?", inbox_co_so: "", chi_lan_dau: true, chi_cap_1: true, ...(them.binh_luan || {}) },
  gio_chay: { kieu: "ca_ngay" },
});

function dung({ cheDo = "thu", caiDat = CAI_DAT(), quangCao = {}, adIds = [], trangThaiQt = "da_duyet", aiTra = [], bat = true, tienTo = "m" } = {}) {
  let T = 1_763_000_000_000;
  const kho = moKhoBot(":memory:");
  const goi = [];
  let soId = 0;
  const pancake = {
    guiChu: async (p, c, tk, chu) => { const id = `${tienTo}${++soId}`; goi.push({ loai: "chu", c, chu, id }); return id; },
    taiAnh: async (p, tk, { ten }) => { goi.push({ loai: "tai", ten }); return `cid-${ten}`; },
    guiAnh: async (p, c, tk, ids) => { const id = `${tienTo}${++soId}`; goi.push({ loai: "anh", c, ids, id }); return id; },
    dsThe: async () => [{ id: "t1", ten: "ĐÃ CÓ SỐ" }, { id: "t2", ten: "CẦN NGƯỜI" }, { id: "t3", ten: "BOT LỖI" }],
    ganThe: async (p, c, tk, id) => { goi.push({ loai: "the", c, id }); },
    danhDau: async (p, c, tk, doc) => { goi.push({ loai: "doc", c, doc }); },
    hoiThoaiGan: async () => { goi.push({ loai: "ds_hc" }); return [{ id: "c1", ad_ids: adIds, inserted_at: new Date(T).toISOString(), message_count: 1 },
      { id: "cu", ad_ids: adIds, inserted_at: new Date(T - 30 * 86400000).toISOString(), message_count: 40 }, { id: "c9", ad_ids: [], inserted_at: new Date(T).toISOString(), message_count: 1 }]; },
    traLoiBinhLuan: async (p, c, tk, x) => { goi.push({ loai: "tra_bl", ...x }); },
    nhanRieng: async (p, c, tk, x) => { goi.push({ loai: "rieng", ...x }); },
  };
  const hangAi = [...aiTra];
  const promptAi = [];
  const ai = { goi: async ({ prompt, system, model }) => { promptAi.push({ prompt, system, model }); let d = hangAi.shift() || { tin: ["Тийм ээ, 120,000₮"], gui_anh: [], can_nguoi: false };
    if (typeof d === "function") d = await d();
    if (d instanceof Error) throw d; return { data: d, usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 900 }, model: "claude-sonnet-5-5", usd: 0.01, ms: 5 }; } };
  const cfg = { bat, cai_dat: caiDat, page: { [PAGE]: { kich_ban_id: "sp1", che_do: cheDo, quang_cao: quangCao } }, kich_ban: [K, K2] };
  const nguon = {
    cauHinh: async () => cfg,
    trangPage: async (id) => (id === PAGE ? { id, name: "Page", token: "tk" } : null),
    quyTrinh: async () => { if (cfg.loiNao) throw new Error("Bộ não trả lỗi 502"); return { trang_thai: trangThaiQt, noi_dung: ND }; },
    mau: async () => [],
    docAnh: async (sp, id) => ({ buf: Buffer.from("x"), loai: "image/jpeg" }),
  };
  const may = createBotMay({ kho, pancake, ai, nguon, now: () => T, henGio: () => 0, boHen: () => {}, choVongLaiMs: 0, choLaiMs: 0, log: { error() {} } });
  const tin = (id, chu, { conv = "c1", ten = "Bat Thu", from = "u1", pcid = "pc1", ...them } = {}) => may.nhanWebhook({ event_type: "messaging", page_id: PAGE,
    data: { conversation: { id: conv, type: "INBOX", from: { id: from, name: ten } }, message: { id, conversation_id: conv, page_id: PAGE, message: chu, original_message: chu, from: { id: from, name: ten, page_customer_id: pcid }, attachments: [], ...them } } });
  const tinPage = (id, chu, { conv = "c1", attachments, ...them } = {}) => may.nhanWebhook({ event_type: "messaging", page_id: PAGE,
    data: { conversation: { id: conv, type: "INBOX" }, message: { id, conversation_id: conv, page_id: PAGE, message: chu, attachments, from: { id: PAGE, name: "Page", ...them } } } });
  const chay = async (ms = 9000) => { T += ms; await may.tick(); await may.cho(); };
  // Pancake báo lại (webhook) mọi tin bot đã gửi; idWebhook đổi id nếu Pancake trả id khác id trong webhook
  const daVong = new Set();
  const vongLai = async (idWebhook = (id) => id) => { for (const x of goi.filter((y) => (y.loai === "chu" || y.loai === "anh") && !daVong.has(y.id))) {
    daVong.add(x.id);
    await tinPage(idWebhook(x.id), x.loai === "chu" ? x.chu : "", { conv: x.c, ...(x.loai === "anh" ? { attachments: [{ type: "photo" }] } : {}) });
  } };
  return { kho, may, goi, tin, tinPage, chay, vongLai, promptAi, cfg, pancake, hangAi, nk: (loai) => kho.nhatKyGan(200).filter((x) => x.loai === loai), get T() { return T; }, toi: (t) => { T = t; } };
}

test("hàm phụ: giờ chạy, bật dần, người thử, chữ tin", () => {
  const vn = (h, m) => Date.UTC(2026, 10, 16, h - 7, m);
  assert.equal(trongGio({ kieu: "lich", tu: "08:00", den: "22:00" }, vn(9, 0)), true);
  assert.equal(trongGio({ kieu: "lich", tu: "08:00", den: "22:00" }, vn(23, 0)), false);
  assert.equal(trongGio({ kieu: "lich", tu: "20:00", den: "02:00" }, vn(1, 0)), true);
  assert.equal(trongTyLe("x", 0), false);
  assert.equal(trongTyLe("x", 100), true);
  const n = Array.from({ length: 1000 }, (_, i) => trongTyLe(`c${i}`, 20)).filter(Boolean).length;
  assert.ok(n > 120 && n < 280, `20% ~ ${n}/1000`);
  assert.equal(laNguoiThu(["bat thu"], { ten: "Bat Thu" }), true);
  assert.equal(laNguoiThu(["123"], { ten: "X", ids: ["123"] }), true);
  assert.equal(laNguoiThu([], { ten: "X" }), false);
  assert.equal(chuCua({ message: "<p>Сайн&nbsp;уу</p>" }), "Сайн уу");
  assert.equal(chuCua({ message: "", attachments: [{ type: "audio" }] }), "[Ghi âm]");
  assert.equal(chuCua({ message: "", attachments: [{ type: "system_message" }] }), null);
});

test("chế độ thử: người lạ bỏ qua; người thử → tin mở đầu (album 2 ảnh) → chưa số: câu xin số → đặt lịch nhắc", async () => {
  const b = dung();
  assert.deepEqual(await b.tin("x1", "сайн уу", { ten: "Người lạ", conv: "c9", from: "u9" }), { bo: "nguoi_thu" });
  assert.equal(b.kho.hoiThoai("c9"), null);
  await b.tin("k1", "Сайн байна уу");
  assert.equal(b.goi.filter((x) => x.loai === "chu").length, 0, "chờ gom tin 8 giây");
  await b.chay();
  const chu = b.goi.filter((x) => x.loai === "chu").map((x) => x.chu);
  assert.deepEqual(chu, ["Сайн байна уу Bat Thu!", "Танд ямар асуудал байна вэ?", "Утасны дугаараа үлдээгээрэй"]);
  assert.equal(b.goi.filter((x) => x.loai === "anh").length, 1, "2 ảnh liền nhau = 1 album");
  assert.equal(b.goi.find((x) => x.loai === "anh").ids.length, 2);
  assert.equal(b.promptAi.length, 0, "chưa số: không gọi AI");
  assert.equal(b.nk("mo_dau").length, 1);
  assert.equal(b.nk("xin_so").length, 1);
  assert.equal(b.kho.hoiThoai("c1").buoc, "ai");
  // mốc 45 phút + 600 phút đặt, mốc 2000 phút (> 23h50) không đặt
  const hen = b.kho.db.prepare("SELECT du_lieu FROM hen WHERE loai = 'nhac' AND xong = 0").all().map((r) => JSON.parse(r.du_lieu).i);
  assert.deepEqual(hen, [0, 1]);
  // tin bot vọng lại qua webhook → không coi là sale
  assert.equal((await b.tinPage("m1", "Сайн байна уу Bat Thu!")).bo, "trung");
});

test("khách hỏi tiếp → AI trả lời, ghi tiền, prompt có trạng thái số, đặt lại lịch nhắc từ tin mới", async () => {
  const b = dung();
  await b.tin("k1", "Сайн байна уу"); await b.chay();
  await b.tin("k2", "Үнэ хэд вэ?"); await b.tin("k3", "Хүргэлт?");
  await b.chay();
  assert.equal(b.promptAi.length, 1, "2 tin liên tiếp gom thành 1 lượt AI");
  assert.match(b.promptAi[0].prompt, /CHƯA cho số điện thoại/);
  assert.match(b.promptAi[0].prompt, /Khách: Хүргэлт\?/);
  assert.doesNotMatch(b.promptAi[0].system, /dich|ghi_chu|CHAT THỬ/);
  assert.equal(b.goi.filter((x) => x.loai === "chu").at(-1).chu, "Тийм ээ, 120,000₮");
  const ai = b.nk("ai_tra_loi");
  assert.equal(ai.length, 1);
  assert.equal(ai[0].du_lieu.usd, 0.01);
  assert.equal(ai[0].du_lieu.doc_dem, 900);
  assert.ok(b.kho.db.prepare("SELECT COUNT(*) n FROM hen WHERE loai = 'nhac' AND xong = 0").get().n >= 1);
});

test("khách cho số ngay tin đầu → tin mở đầu rồi AI tư vấn luôn (không câu xin số), gắn thẻ ĐÃ CÓ SỐ, không lưu số", async () => {
  const b = dung();
  await b.tin("k1", "Сайн уу 99112233");
  await b.chay();
  assert.equal(b.nk("xin_so").length, 0);
  assert.equal(b.promptAi.length, 1);
  assert.match(b.promptAi[0].prompt, /ĐÃ cho số/);
  assert.ok(b.goi.some((x) => x.loai === "the" && x.id === "t1"));
  const luu = b.kho.tinCuaHoiThoai("c1").map((x) => x.chu).join(" ");
  assert.doesNotMatch(luu, /99112233/);
  assert.equal(b.kho.hoiThoai("c1").co_so, 1);
  // thẻ không gắn lại ở lượt sau
  await b.tin("k2", "Хэзээ ирэх вэ?"); await b.chay();
  assert.equal(b.goi.filter((x) => x.loai === "the" && x.id === "t1").length, 1);
});

test("sale vào → bot dừng, huỷ nhắc; khách nhắn tiếp không trả lời; 30 phút sau tự bật lại và trả lời tin khách còn treo", async () => {
  const b = dung();
  await b.tin("k1", "Сайн уу"); await b.chay();
  assert.equal((await b.tinPage("s1", "Сайн уу, би менежер", { admin_id: "a", admin_name: "Bold" })).ok, "sale_vao");
  assert.equal(b.kho.hoiThoai("c1").giu, "nguoi");
  assert.equal(b.kho.db.prepare("SELECT COUNT(*) n FROM hen WHERE loai = 'nhac' AND xong = 0").get().n, 0);
  b.toi(b.T + 60000);
  await b.tin("k2", "Үнэ?");
  await b.chay();
  assert.equal(b.promptAi.length, 0);
  await b.chay(31 * PHUT);
  assert.equal(b.kho.hoiThoai("c1").giu, "bot");
  await b.chay();
  assert.equal(b.promptAi.length, 1, "bật lại → trả lời tin khách còn treo");
  // tin tự động (Botcake / is_automated) không phải sale
  assert.equal((await b.tinPage("s2", "auto", { is_automated: true })).bo, "tu_dong");
  assert.equal(b.kho.hoiThoai("c1").giu, "bot");
});

test("máy kiểm chặn 2 lần → không gửi, CẦN NGƯỜI + để chưa đọc; lần 2 AI biết lý do bị chặn", async () => {
  const sai = { tin: ["Үнэ 50,000₮"], gui_anh: [], can_nguoi: false };
  const b = dung({ aiTra: [sai, sai] });
  await b.tin("k1", "Сайн уу 99112233"); await b.chay();
  const soChu = b.goi.filter((x) => x.loai === "chu").length;
  assert.equal(b.promptAi.length, 2);
  assert.match(b.promptAi[1].prompt, /BỊ MÁY KIỂM CHẶN/);
  assert.equal(b.nk("kiem_chan").length, 1);
  assert.ok(b.goi.some((x) => x.loai === "the" && x.id === "t2"));
  assert.ok(b.goi.some((x) => x.loai === "doc" && x.doc === false));
  assert.ok(!b.goi.filter((x) => x.loai === "chu").slice(soChu - 1).some((x) => /50,000/.test(x.chu)));
  // lần 2 đúng thì gửi
  const b2 = dung({ aiTra: [sai, { tin: ["120,000₮"], gui_anh: ["Feedback 1"], can_nguoi: false }] });
  await b2.tin("k1", "Сайн уу 99112233"); await b2.chay();
  assert.equal(b2.nk("ai_tra_loi")[0].du_lieu.lan, 2);
  assert.equal(b2.nk("ai_tra_loi")[0].du_lieu.usd, 0.02);
  assert.equal(b2.goi.filter((x) => x.loai === "anh").length, 2, "album mở đầu + ảnh AI chọn");
});

test("mọi khách: không từ quảng cáo → bỏ qua; ad đã gán → dùng sản phẩm của ad; khách cũ bỏ qua; bật dần 0% bỏ qua; chưa duyệt bỏ qua", async () => {
  const b = dung({ cheDo: "tat_ca" });
  assert.equal((await b.tin("k1", "сайн уу", { ten: "Ai đó" })).bo, "khong_quang_cao");
  const b2 = dung({ cheDo: "tat_ca", adIds: ["ad7"], quangCao: { ad7: "sp2" } });
  await b2.tin("k1", "сайн уу 99112233", { ten: "Ai đó" });
  assert.equal(b2.kho.hoiThoai("c1").sp_id, "sp2");
  assert.equal(b2.kho.hoiThoai("c1").ad_id, "ad7");
  await b2.chay();
  assert.match(b2.promptAi[0].system, /Xịt tai/);
  assert.equal((await b2.tin("k5", "сайн уу", { conv: "cu", ten: "Cũ" })).bo, "khach_cu");
  const b3 = dung({ cheDo: "tat_ca", adIds: ["ad7"], caiDat: CAI_DAT({ chung: { ty_le: 0 } }) });
  assert.equal((await b3.tin("k1", "сайн уу", { ten: "Ai đó" })).bo, "ty_le");
  const b4 = dung({ cheDo: "tat_ca", adIds: ["ad7"], trangThaiQt: "nhap" });
  await b4.tin("k1", "сайн уу", { ten: "Ai đó" }); await b4.chay();
  assert.equal(b4.goi.filter((x) => x.loai === "chu").length, 0);
  assert.equal(b4.nk("bo_qua")[0].du_lieu.ly_do, "chua_duyet");
  const b5 = dung({ bat: false });
  assert.equal((await b5.tin("k1", "сайн уу")).bo, "tat_khan");
});

test("nhắc lại: AI viết theo gợi ý; khách trả lời thì mốc cũ bỏ; quá 23h50 không gửi; cố định chỉ cho khách chưa số", async () => {
  const b = dung();
  await b.tin("k1", "Сайн уу"); await b.chay();
  await b.chay(45 * PHUT);
  assert.equal(b.nk("nhac_ai").length, 1);
  assert.match(b.promptAi.at(-1).prompt, /TIN NHẮC LẠI.*nhắc nhẹ/s);
  assert.match(b.promptAi.at(-1).prompt, /KHÔNG hứa giảm giá/);
  await b.chay(600 * PHUT);
  assert.ok(b.goi.some((x) => x.chu === "Сануулга"));
  // khách trả lời → hẹn nhắc cũ bị huỷ
  const b2 = dung();
  await b2.tin("k1", "Сайн уу"); await b2.chay();
  await b2.tin("k2", "Тийм"); await b2.chay(1000);
  assert.equal(b2.kho.db.prepare("SELECT COUNT(*) n FROM hen WHERE loai = 'nhac' AND xong = 2").get().n >= 2, true);
  assert.ok(CUA_SO_MS < 24 * 60 * PHUT);
});

test("bình luận: trả lời công khai + 1 tin riêng; lần 2 không trả lời; khách nhắn inbox sau đó được bot nhận dù không có ad", async () => {
  const b = dung({ cheDo: "tat_ca" });
  const bl = (id, chu, them = {}) => b.may.nhanWebhook({ event_type: "messaging", page_id: PAGE, data: { post: { id: "post1" },
    conversation: { id: "bl1", type: "COMMENT" }, message: { id, page_id: PAGE, message: chu, type: "COMMENT", parent_id: null, from: { id: "u5", name: "Saraa", page_customer_id: "pc5" }, ...them } } });
  assert.equal((await bl("b1", "үнэ?")).ok, "binh_luan");
  assert.equal(b.goi.find((x) => x.loai === "tra_bl").message, "Баярлалаа Saraa");
  const r = b.goi.find((x) => x.loai === "rieng");
  assert.equal(r.post_id, "post1"); assert.equal(r.from_id, "u5"); assert.equal(r.message_id, "b1");
  assert.equal((await bl("b2", "дахин")).bo, "khong_lan_dau");
  assert.equal((await bl("b1", "үнэ?")).bo, "trung");
  // khách trả lời tin riêng trong inbox (cuộc chat c9 không có ad) → bot nhận
  await b.tin("k9", "асуудал чих шуугина", { conv: "c9", ten: "Saraa", from: "u5", pcid: "pc5" });
  assert.ok(b.kho.hoiThoai("c9"));
});

test("lỗi AI (khoá sai) → ghi lỗi ai_khoa, gắn BOT LỖI + chưa đọc; tin chỉ ảnh của khách vẫn được xử lý", async () => {
  const loi = Object.assign(new Error("API key Anthropic không hợp lệ"), { khoa: true });
  const b = dung({ aiTra: [loi] });
  await b.tin("k1", "", { attachments: [{ type: "photo" }], has_phone: true });
  await b.chay();
  assert.equal(b.nk("loi").at(-1).du_lieu.buoc, "ai_khoa");
  assert.ok(b.goi.some((x) => x.loai === "the" && x.id === "t3"));
  assert.equal(b.kho.tinCuaHoiThoai("c1")[0].chu, "[Khách gửi ảnh]");
});

// ── Các lỗi agent soát lỗi tìm ra (16/11) ──
test("sale gõ đúng câu bot đã gửi (bot đã có id) → vẫn là SALE, bot dừng; tin hệ thống của page không làm bot dừng", async () => {
  const b = dung();
  await b.tin("k1", "Сайн уу"); await b.chay();
  await b.vongLai();   // Pancake báo lại đúng id → bot biết page này id khớp, thôi so chữ
  assert.equal(b.kho.hoiThoai("c1").giu, "bot");
  assert.equal((await b.tinPage("x1", "", { attachments: [{ type: "system_message" }] })).bo, "he_thong");
  assert.equal(b.kho.hoiThoai("c1").giu, "bot");
  assert.equal((await b.tinPage("s1", "Утасны дугаараа үлдээгээрэй", { admin_id: "a1", admin_name: "Bold" })).ok, "sale_vao");
  assert.equal(b.kho.hoiThoai("c1").giu, "nguoi");
});

test("album bị Facebook tách thành nhiều tin (Pancake chỉ trả 1 id) → các tin ảnh vọng lại vẫn là của bot", async () => {
  const b = dung();
  await b.tin("k1", "Сайн уу"); await b.chay();
  await b.vongLai();   // album 2 ảnh trả id m2 → vọng lại m2 (ảnh 1)
  // ảnh thứ 2 của album vọng lại với id khác
  assert.equal((await b.tinPage("fb-anh-2", "", { attachments: [{ type: "photo" }] })).bo, "tin_bot");
  assert.equal(b.kho.hoiThoai("c1").giu, "bot");
  // ảnh thứ 3 (không có tin bot nào chờ) → sale gửi ảnh
  assert.equal((await b.tinPage("sale-anh", "", { attachments: [{ type: "photo" }], admin_id: "a" })).ok, "sale_vao");
});

test("đổi page từ mọi khách sang chế độ thử → khách thật không nhận tin nhắc từ bản nháp", async () => {
  const b = dung({ cheDo: "tat_ca", adIds: ["ad7"] });
  await b.tin("k1", "сайн уу", { ten: "Khách thật" }); await b.chay();
  const truoc = b.goi.length;
  b.cfg.page[PAGE].che_do = "thu"; b.may.boDem();
  await b.chay(45 * PHUT);
  assert.equal(b.goi.filter((x) => x.loai === "chu").length, b.goi.slice(0, truoc).filter((x) => x.loai === "chu").length);
  assert.ok(b.nk("bo_qua").some((x) => x.du_lieu.ly_do === "nguoi_thu"));
});

test("tắt khẩn đúng lúc AI đang viết → không gửi gì, không gắn BOT LỖI", async () => {
  const b = dung();
  b.hangAi.push(async () => { b.cfg.bat = false; b.may.boDem(); return { tin: ["120,000₮"], gui_anh: [], can_nguoi: false }; });
  await b.tin("k1", "Сайн уу 99112233"); await b.chay();
  assert.equal(b.promptAi.length, 1);
  assert.ok(!b.goi.some((x) => x.chu === "120,000₮"));
  assert.ok(!b.goi.some((x) => x.loai === "the" && x.id === "t3"));
  assert.equal(b.nk("ai_tra_loi").length, 0);
});

test("ngoài giờ: tin khách vẫn ghi + huỷ nhắc cũ, không trả lời, không nhắc ngoài giờ", async () => {
  const b = dung({ caiDat: { ...CAI_DAT(), gio_chay: { kieu: "lich", tu: "00:00", den: "23:59" } } });
  await b.tin("k1", "Сайн уу"); await b.chay();
  b.cfg.cai_dat.gio_chay = { kieu: "lich", tu: "03:00", den: "03:01" }; b.may.boDem();
  assert.equal((await b.tin("k2", "Үнэ хэд вэ?")).bo, "ngoai_gio");
  assert.ok(b.kho.tinCuaHoiThoai("c1").some((x) => x.chu === "Үнэ хэд вэ?"));
  assert.equal(b.kho.db.prepare("SELECT COUNT(*) n FROM hen WHERE loai = 'nhac' AND xong = 0").get().n, 0);
  const soAi = b.promptAi.length;
  await b.chay(45 * PHUT);
  assert.equal(b.promptAi.length, soAi);
});

test("sale trả lời trước lượt đầu → bật lại không gửi tin mở đầu giữa cuộc chat; bật lại tay sau 3 ngày không trả lời tin cũ", async () => {
  const b = dung();
  await b.tin("k1", "Сайн уу");
  b.toi(b.T + 1000);
  await b.tinPage("s1", "Сайн байна уу, би Болд", { admin_id: "a" });
  b.toi(b.T + 1000);
  await b.tin("k2", "Үнэ?");
  await b.chay(31 * PHUT); await b.chay();
  assert.equal(b.nk("mo_dau").length, 0);
  assert.equal(b.promptAi.length, 1, "trả lời tin còn treo bằng AI, không tin mở đầu");
  const b2 = dung();
  await b2.tin("k1", "Сайн уу"); await b2.chay();
  b2.may.tamDung("c1");
  b2.toi(b2.T + 1000); await b2.tin("k2", "Үнэ?");
  b2.toi(b2.T + 3 * 86400000);
  b2.may.batLai("c1"); await b2.chay();
  assert.equal(b2.promptAi.length, 0);
});

test("Bộ não lỗi → ghi lỗi bo_nao + hẹn lại 2 phút; Bộ não lên lại thì trả lời", async () => {
  const b = dung();
  b.cfg.loiNao = true;
  await b.tin("k1", "Сайн уу"); await b.chay();
  assert.equal(b.nk("loi").at(-1).du_lieu.buoc, "bo_nao");
  assert.equal(b.goi.filter((x) => x.loai === "chu").length, 0);
  b.cfg.loiNao = false;
  await b.chay(2 * PHUT + 1000);
  assert.equal(b.nk("mo_dau").length, 1);
});

test("khách nhắn quá 30 lượt AI / 24 giờ → dừng AI, gắn CẦN NGƯỜI 1 lần", async () => {
  const b = dung();
  await b.tin("k0", "Сайн уу 99112233"); await b.chay();
  for (let i = 0; i < 31; i++) { b.kho.ghiNhatKy(b.T, PAGE, "c1", "ai_tra_loi", {}); }
  const truoc = b.promptAi.length;
  await b.tin("k1", "?"); await b.chay();
  assert.equal(b.promptAi.length, truoc);
  assert.equal(b.nk("can_nguoi").filter((x) => x.du_lieu.ly_do === "qua_nhieu_luot").length, 1);
});

test("bình luận: 2 webhook cùng lúc của cùng khách chỉ trả lời 1 lần", async () => {
  const b = dung({ cheDo: "tat_ca" });
  const bl = (id) => b.may.nhanWebhook({ event_type: "messaging", page_id: PAGE, data: { post: { id: "post1" },
    conversation: { id: "bl1", type: "COMMENT" }, message: { id, page_id: PAGE, message: "үнэ?", type: "COMMENT", from: { id: "u5", name: "Saraa", page_customer_id: "pc5" } } } });
  await Promise.all([bl("b1"), bl("b2")]);
  assert.equal(b.goi.filter((x) => x.loai === "tra_bl").length, 1);
});

test("id Pancake trả khi gửi KHÁC id trong webhook → tin vọng lại vẫn nhận là của bot (so chữ / ảnh), bot không tự dừng", async () => {
  const b = dung({ tienTo: "api-" });
  await b.tin("k1", "Сайн уу"); await b.chay();
  await b.vongLai((id) => id.replace("api-", "fb-"));
  assert.equal(b.kho.hoiThoai("c1").giu, "bot");
  assert.equal(b.nk("sale_vao").length, 0);
  await b.tin("k2", "Үнэ?"); await b.chay();
  await b.vongLai((id) => id.replace("api-", "fb-"));
  assert.equal(b.kho.hoiThoai("c1").giu, "bot");
  // sale thật (chữ khác) vẫn làm bot dừng ngay
  assert.equal((await b.tinPage("fb-s", "Сайн байна уу, Болд байна", { admin_id: "a" })).ok, "sale_vao");
});

test("2 tin khách liền nhau khi Pancake chậm (cuộc mới) → gom thành 1 lượt", async () => {
  const b = dung();
  let mo;
  const cham = new Promise((r) => { mo = r; });
  const goc = b.pancake.hoiThoaiGan;
  b.pancake.hoiThoaiGan = async (...a) => { await cham; return goc(...a); };
  const p1 = b.tin("k1", "Сайн уу 99112233");
  const p2 = b.tin("k2", "Үнэ хэд вэ?");
  mo(); await Promise.all([p1, p2]);
  await b.chay();
  assert.equal(b.promptAi.length, 1);
  assert.match(b.promptAi[0].prompt, /Үнэ хэд вэ\?/);
});

test("máy chủ chết giữa lượt (hẹn đang chạy) → mở lại kho thì hẹn chạy lại", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const file = `${mkdtempSync(`${tmpdir()}/bot-`)}/bot.db`;
  const k1 = moKhoBot(file);
  k1.taoHoiThoai({ conv_id: "c1", page_id: PAGE }, 1);
  k1.themHen("c1", "tra_loi", 5, {});
  const h = k1.henDen(10)[0];
  k1.nhanHen(h.id);
  assert.equal(k1.henDen(10).length, 0);
  k1.dong();
  const k2 = moKhoBot(file);
  assert.equal(k2.henDen(10).length, 1);
  k2.dong();
});

test("mã ảnh dùng lại cho khách sau; Pancake báo mã ảnh hết hạn → tự tải lại + gửi lại, khách vẫn nhận ảnh", async () => {
  const b = dung();
  await b.tin("k1", "Сайн уу"); await b.chay();
  assert.equal(b.goi.filter((x) => x.loai === "tai").length, 2, "2 ảnh tin mở đầu tải 1 lần");
  await b.tin("k2", "Сайн уу", { conv: "c3", ten: "Bat Thu", from: "u3", pcid: "pc3" }); await b.chay();
  assert.equal(b.goi.filter((x) => x.loai === "tai").length, 2, "khách sau dùng lại mã ảnh, không tải lại");
  const goc = b.pancake.guiAnh;
  let lan = 0;
  b.pancake.guiAnh = async (...a) => { if (lan++ === 0) throw Object.assign(new Error("Pancake báo lỗi"), { code: "invalid_upload_fb_attachments_result" }); return goc(...a); };
  await b.tin("k3", "Сайн уу", { conv: "c4", ten: "Bat Thu", from: "u4", pcid: "pc4" }); await b.chay();
  assert.equal(b.goi.filter((x) => x.loai === "tai").length, 4, "hết hạn → tải lại 2 ảnh");
  assert.ok(b.goi.some((x) => x.loai === "anh" && x.c === "c4"), "khách vẫn nhận album");
  assert.equal(b.nk("loi").length, 0);
});

test("trần chi phí AI / ngày: chạm trần → không gọi AI, tin mở đầu + xin số vẫn gửi, khách cần AI → CẦN NGƯỜI", async () => {
  const b = dung({ caiDat: CAI_DAT({ chung: { tran_usd_ngay: 1 } }) });
  b.kho.ghiNhatKy(b.T, PAGE, "khac", "ai_tra_loi", { usd: 1.2 });
  await b.tin("k1", "Сайн уу"); await b.chay();
  assert.equal(b.nk("mo_dau").length, 1);
  assert.equal(b.nk("xin_so").length, 1);
  await b.tin("k2", "Үнэ хэд вэ?"); await b.chay();
  assert.equal(b.promptAi.length, 0);
  assert.equal(b.nk("can_nguoi").filter((x) => x.du_lieu.ly_do === "het_tran_chi_phi").length, 1);
  assert.ok(b.goi.some((x) => x.loai === "the" && x.id === "t2"));
});

test("trả lời mẫu: khách hỏi trúng từ khoá (cả chữ Latin, đuôi từ) → gửi mẫu, không gọi AI; hỏi lại → AI; câu dài → AI", async () => {
  ND.mau_tra_loi = [{ id: "m1", ten: "Hỏi giá", tu_khoa: ["үнэ", "хэд вэ"], noi_dung: [{ loai: "chu", mn: "Нэг ширхэг 120,000₮" }, { loai: "anh", id: "a1aaaa" }], cho: "tat_ca", bat: true },
    { id: "m2", ten: "Tắt", tu_khoa: ["хүргэлт"], noi_dung: [{ loai: "chu", mn: "x" }], bat: false }];
  try {
    const b = dung();
    await b.tin("k1", "Сайн уу"); await b.chay();
    await b.tin("k2", "une hed ve?"); await b.chay();
    assert.equal(b.promptAi.length, 0, "không gọi AI");
    assert.ok(b.goi.some((x) => x.chu === "Нэг ширхэг 120,000₮"));
    assert.equal(b.nk("mau_tra_loi")[0].du_lieu.id, "m1");
    assert.ok(b.kho.db.prepare("SELECT COUNT(*) n FROM hen WHERE loai = 'nhac' AND xong = 0").get().n >= 1, "vẫn đặt lịch nhắc");
    await b.tin("k3", "Үнийг дахиад хэлээч"); await b.chay();
    assert.equal(b.promptAi.length, 1, "mẫu đã gửi 1 lần → lần 2 AI trả lời");
    await b.tin("k4", "хүргэлт хэзээ ирэх вэ"); await b.chay();
    assert.equal(b.promptAi.length, 2, "mẫu tắt → AI");
  } finally { delete ND.mau_tra_loi; }
});

test("chế độ tiết kiệm: Haiku viết trước, bị máy kiểm chặn thì Sonnet viết lại", async () => {
  const sai = { tin: ["Үнэ 50,000₮"], gui_anh: [], can_nguoi: false };
  const b = dung({ caiDat: CAI_DAT({ chung: { model: "tiet_kiem" } }), aiTra: [sai, { tin: ["120,000₮"], gui_anh: [], can_nguoi: false }] });
  await b.tin("k1", "Сайн уу 99112233"); await b.chay();
  assert.deepEqual(b.promptAi.map((x) => x.model), ["haiku", "sonnet"]);
  const b2 = dung({ caiDat: CAI_DAT({ chung: { model: "tiet_kiem" } }) });
  await b2.tin("k1", "Сайн уу 99112233"); await b2.chay();
  assert.deepEqual(b2.promptAi.map((x) => x.model), ["haiku"]);
});

test("chế độ Không dùng AI: tin mở đầu + xin số + trả lời mẫu vẫn chạy, câu khác → CẦN NGƯỜI cho sale, không gọi AI", async () => {
  ND.mau_tra_loi = [{ id: "m1", ten: "Hỏi giá", tu_khoa: ["үнэ"], noi_dung: [{ loai: "chu", mn: "120,000₮" }], bat: true }];
  try {
    const b = dung({ caiDat: CAI_DAT({ chung: { model: "khong_ai" } }) });
    await b.tin("k1", "Сайн уу"); await b.chay();
    assert.equal(b.nk("mo_dau").length, 1);
    assert.equal(b.nk("xin_so").length, 1);
    await b.tin("k2", "үнэ хэд вэ"); await b.chay();
    assert.equal(b.nk("mau_tra_loi").length, 1);
    await b.tin("k3", "чих минь өвдөөд байна"); await b.chay();
    assert.equal(b.promptAi.length, 0);
    assert.ok(b.goi.some((x) => x.loai === "the" && x.id === "t2"));
    assert.equal(b.nk("can_nguoi")[0].du_lieu.ly_do, "khong_ai");
    assert.equal(b.kho.hoiThoai("c1").giu, "bot", "chuyển sale ≠ sale vào: bot vẫn giữ");
    assert.ok(b.kho.db.prepare("SELECT COUNT(*) n FROM hen WHERE loai = 'nhac' AND xong = 0").get().n >= 1, "tin nhắc vẫn đặt sau khi chuyển sale");
    await b.chay(45 * PHUT);   // mốc nhắc kiểu AI → bỏ, không gọi AI
    assert.equal(b.promptAi.length, 0);
    await b.chay(600 * PHUT);   // mốc cố định (chưa số) vẫn gửi
    assert.ok(b.goi.some((x) => x.chu === "Сануулга"));
  } finally { delete ND.mau_tra_loi; }
});

test("mã thử: ai nhắn #thu vào page (chế độ thử) thì cuộc chat thành cuộc thử, bot trả lời; người khác vẫn bỏ qua", async () => {
  const b = dung({ caiDat: CAI_DAT({ chung: { nguoi_thu: [], ma_thu: "#thu" } }) });
  assert.equal((await b.tin("x1", "сайн уу", { ten: "Nhân viên A", conv: "c9", from: "u9" })).bo, "nguoi_thu");
  await b.tin("x2", "#thu", { ten: "Nhân viên A", conv: "c9", from: "u9" });
  assert.equal(b.kho.hoiThoai("c9").la_thu, 1);
  await b.chay();
  assert.equal(b.nk("mo_dau").length, 1, "bot gửi tin mở đầu cho cuộc thử");
  await b.tin("x3", "Үнэ хэд вэ?", { ten: "Nhân viên A", conv: "c9", from: "u9" }); await b.chay();
  assert.equal(b.promptAi.length, 1, "tin sau không cần mã vẫn được trả lời");
});
