// Bộ thử: chạy loạt câu khách qua chat thử, chấm điểm theo Hướng dẫn cho AI. Không gọi Claude thật (chayThu / cham giả).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createBoThu, apiBoThu, CAU_MAC_DINH, sachCau, dungChat, dungCham, dongKetQua, tongKet, chamMacDinh, SCHEMA_CHAM, ROUTE_BO_THU, MAX_CAU } from "../src/bo-thu.js";
import { khachCoSo, trangThaiSo } from "../src/thu-chat.js";

const thuMuc = () => mkdtemp(path.join(tmpdir(), "bo-thu-"));
const ngu = (ms) => new Promise((r) => setTimeout(r, ms));
const k = { id: "sp1", ten: "Earcare", gia: "55,000₮", ngon_ngu: "mn", kich_ban: "Үнэ: 1 шил 55,000₮" };
const noiDung = { huong_dan_ai: "АЛХАМ 1 - хэрэгцээ асуух", mo_dau: [{ loai: "chu", mn: "Сайн байна уу 👋" }, { loai: "anh", id: "a1" }, { loai: "chu", mn: "Танд юу тохиолдоод байна?" }],
  mo_dau_xin_so: [{ loai: "chu", mn: "Утасны дугаараа үлдээгээрэй" }] };
const traLoi = (over = {}) => ({ tin: ["Сайн байна уу"], dich: ["Xin chào"], anh: [], the: [], kiem: [], ghi_chu: "", ...over });

test("bộ câu mặc định: ~40 câu tiếng Mông Cổ, có câu Latin, có câu đã có số, đủ các nhóm cần thử", () => {
  assert.ok(CAU_MAC_DINH.length >= 38 && CAU_MAC_DINH.length <= MAX_CAU);
  assert.equal(sachCau(CAU_MAC_DINH).length, CAU_MAC_DINH.length, "không trùng");
  assert.ok(CAU_MAC_DINH.some((c) => c.co_so) && CAU_MAC_DINH.some((c) => !c.co_so));
  assert.ok(CAU_MAC_DINH.some((c) => /^[a-z ?]+$/i.test(c.chu)), "có câu gõ chữ Latin");
  for (const n of ["gia", "ship", "tac_dung", "doi_tuong", "xuat_xu", "nghi_gia", "dat", "suy_nghi", "mo_ho", "so_sai", "cho_so", "nang", "khieu_nai", "lac_de", "chao", "cach_dung", "combo"]) {
    assert.ok(CAU_MAC_DINH.some((c) => c.nhom === n), n);
  }
  assert.ok(CAU_MAC_DINH.some((c) => c.chu === "?"));
  assert.ok(!khachCoSo([{ ai: "khach", chu: CAU_MAC_DINH.find((c) => c.nhom === "so_sai").chu }]), "số 7 chữ số không tính là có số");
});

test("cuộc chat giả: chào → tin mở đầu (chỉ khối chữ) → câu xin số → (có số) số giả 9911xxxx → câu khách", () => {
  const chua = dungChat({ chu: "Үнэ хэд вэ?", co_so: false }, noiDung, 0);
  assert.deepEqual(chua.map((x) => x.ai), ["khach", "bot", "bot", "bot", "khach"]);
  assert.equal(chua[0].chu, "Сайн байна уу");
  assert.equal(chua.at(-1).chu, "Үнэ хэд вэ?");
  assert.ok(!khachCoSo(chua));
  const co = dungChat({ chu: "Үнэ хэд вэ?", co_so: true }, noiDung, 3);
  assert.match(co.at(-2).chu, /9911\d{4}$/);
  assert.equal(co.at(-2).ai, "khach");
  assert.ok(khachCoSo(co), "bộ dò số của SALE nhận được số giả");
  assert.equal(trangThaiSo(co), "TRẠNG THÁI: khách ĐÃ cho số điện thoại.");
});

test("người chấm đọc Hướng dẫn + kiến thức + câu khách + trạng thái số + câu bot; không tự đặt luật tư vấn riêng", async () => {
  const c = { chu: "Үнэ хэд вэ?", co_so: true };
  const tin = dungChat(c, noiDung, 0);
  const { system, prompt } = dungCham({ k, noiDung, c, tin, kq: traLoi({ tin: ["55,000₮"], dich: ["55.000₮"] }) });
  for (const x of ["АЛХАМ 1 - хэрэгцээ асуух", "Үнэ: 1 шил 55,000₮", "chuẩn duy nhất", "KHÔNG tự đặt thêm luật"]) assert.ok(system.includes(x), x);
  assert.match(prompt, /ĐÃ cho số[\s\S]*CÂU KHÁCH: Үнэ хэд вэ\?[\s\S]*1\. 55,000₮\n {3}\(dịch: 55\.000₮\)/);
  let goi = null;
  const r = await chamMacDinh({ k, noiDung, c, tin, kq: traLoi(), token: "t", bin: "x", run: async (o) => { goi = o; return { data: { diem: 4, dat: true, nhan_xet: "Tốt", vi_pham: [] } }; } });
  assert.equal(goi.model, "haiku");
  assert.equal(goi.schema, SCHEMA_CHAM);
  assert.equal(r.diem, 4);
});

test("dat = false khi máy kiểm có lỗi hoặc điểm < 3; điểm kẹp 1–5", () => {
  const c = { chu: "a", co_so: false, nhom: "gia" };
  assert.equal(dongKetQua(c, traLoi(), { diem: 4, dat: true }).dat, true);
  assert.equal(dongKetQua(c, traLoi({ kiem: ["Tin 1: lọt chữ tiếng Việt"] }), { diem: 5, dat: true }).dat, false);
  assert.equal(dongKetQua(c, traLoi(), { diem: 2, dat: true }).dat, false);
  assert.equal(dongKetQua(c, traLoi(), { diem: 4, dat: false }).dat, false);
  assert.equal(dongKetQua(c, traLoi(), { diem: 9 }).diem, 5);
  assert.deepEqual(tongKet([{ dat: true, diem: 5 }, { dat: false, diem: 2 }, { dat: false, diem: null, loi: "x" }]), { dat: 1, tong: 3, diem_tb: 3.5, loi: 1 });
});

test("chạy: tối đa 2 câu cùng lúc, lỗi 1 câu không dừng cả loạt, lưu file quyền 600, so với lần trước", async () => {
  const dataDir = await thuMuc();
  let dang = 0, max = 0, goiCham = 0;
  const chayThu = async ({ tin }) => {
    dang++; max = Math.max(max, dang);
    await ngu(5);
    dang--;
    const cau = tin.at(-1).chu;
    if (cau === "hỏng") throw new Error("Claude bận");
    return traLoi({ kiem: cau === "sai giá" ? ["Tin 1: giá 99.000₮ không có trong kịch bản"] : [] });
  };
  const cham = async ({ c }) => { goiCham++; return { diem: c.chu === "kém" ? 2 : 4, dat: true, nhan_xet: "ok", vi_pham: [] }; };
  const b = createBoThu({ dataDir, now: () => 1000, chayThu, cham });
  await b.luuCau("sp1", [{ chu: "tốt", nhom: "gia" }, { chu: "hỏng" }, { chu: "kém" }, { chu: "sai giá" }, { chu: "tốt 2", co_so: true }, { chu: "tốt 3" }]);
  const d0 = await b.chay("sp1", { k, noiDung, token: "t" });
  assert.deepEqual([d0.xong, d0.tong], [0, 6]);
  await assert.rejects(b.chay("sp1", { k, noiDung }), /đang chạy/);
  assert.ok((await b.xem("sp1")).dang_chay);
  await b.cho("sp1");
  assert.equal(max, 2, "chạy song song đúng 2");
  const x = await b.xem("sp1");
  assert.equal(x.dang_chay, null);
  assert.equal(x.lan_cuoi.ket_qua.length, 6);
  assert.match(x.lan_cuoi.ket_qua[1].loi, /Claude bận/);
  assert.equal(x.lan_cuoi.ket_qua[1].dat, false);
  assert.equal(x.lan_cuoi.ket_qua[2].dat, false, "điểm 2 → chưa đạt");
  assert.equal(x.lan_cuoi.ket_qua[3].dat, false, "máy kiểm có lỗi → chưa đạt");
  assert.deepEqual(x.lan_cuoi.tong, { dat: 3, tong: 6, diem_tb: 4 - 2 / 5, loi: 1 });
  assert.equal(goiCham, 5, "câu lỗi không đem chấm");
  assert.equal(x.lan_truoc, null);
  const p = path.join(dataDir, "bot-bo-thu", "sp1.json");
  assert.equal((await stat(p)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(p, "utf8")).lan_cuoi.tong.tong, 6);
  // chạy lần 2 → lần trước = tổng lần 1
  await b.chay("sp1", { k, noiDung });
  await b.cho("sp1");
  assert.deepEqual((await b.xem("sp1")).lan_truoc.tong, x.lan_cuoi.tong);
  await rm(dataDir, { recursive: true, force: true });
});

test("chạy lại vài câu (chi): chỉ chạy câu đó, thay đúng dòng trong lần cuối, không đổi lần trước", async () => {
  const dataDir = await thuMuc();
  let diem = 2;
  const chay = [];
  const b = createBoThu({ dataDir, chayThu: async ({ tin }) => { chay.push(tin.at(-1).chu); return traLoi(); }, cham: async () => ({ diem, dat: true, nhan_xet: "", vi_pham: [] }) });
  await b.luuCau("sp1", [{ chu: "a" }, { chu: "b" }, { chu: "c" }]);
  await b.chay("sp1", { k, noiDung }); await b.cho("sp1");
  assert.equal((await b.xem("sp1")).lan_cuoi.tong.dat, 0);
  chay.length = 0; diem = 5;
  await b.chay("sp1", { k, noiDung, chi: [1, 1, 99] }); await b.cho("sp1");
  assert.deepEqual(chay, ["b"]);
  const x = await b.xem("sp1");
  assert.deepEqual(x.lan_cuoi.ket_qua.map((r) => [r.chu, r.diem]), [["a", 2], ["b", 5], ["c", 2]]);
  assert.equal(x.lan_cuoi.tong.dat, 1);
  assert.equal(x.lan_truoc, null);
  await assert.rejects(b.chay("sp1", { k, noiDung, chi: [42] }), /không còn trong danh sách/);
  await rm(dataDir, { recursive: true, force: true });
});

test("hết hạn mức Claude: các câu sau khỏi gọi, ghi lỗi; ví dụ sale lấy theo từng câu", async () => {
  const dataDir = await thuMuc();
  let goi = 0;
  const mauNhan = [];
  const b = createBoThu({ dataDir, songSong: 1, chayThu: async ({ mau }) => { goi++; mauNhan.push(mau.length); throw Object.assign(new Error("Gói Claude đã hết hạn mức"), { limit: true }); }, cham: async () => ({ diem: 5 }) });
  await b.luuCau("sp1", [{ chu: "a" }, { chu: "b" }, { chu: "c" }]);
  await b.chay("sp1", { k, noiDung, layMau: async (cau) => [{ khach: cau, tra_loi: "x" }] }); await b.cho("sp1");
  const kq = (await b.xem("sp1")).lan_cuoi.ket_qua;
  assert.equal(goi, 1);
  assert.deepEqual(mauNhan, [1]);
  assert.ok(kq.every((r) => r.loi && !r.dat));
  assert.match(kq[2].loi, /^Chưa chạy: Gói Claude/);
  await rm(dataDir, { recursive: true, force: true });
});

test("danh sách câu: mặc định khi chưa có file, bỏ trùng / trống, tối đa 60; kho học thêm câu hay gặp, bỏ trùng", async () => {
  const dataDir = await thuMuc();
  const b = createBoThu({ dataDir });
  assert.equal((await b.xem("sp1")).cau.length, CAU_MAC_DINH.length);
  assert.equal((await b.xem("sp1")).lan_cuoi, null);
  const cau = await b.luuCau("sp1", [{ chu: " Үнэ хэд вэ? " }, { chu: "үнэ  хэд вэ" }, { chu: "Үнэ хэд вэ?", co_so: true }, { chu: "" }, { chu: "x", nhom: "<script>" }]);
  assert.deepEqual(cau, [{ chu: "Үнэ хэд вэ?", co_so: false, nhom: "khac" }, { chu: "Үнэ хэд вэ?", co_so: true, nhom: "khac" }, { chu: "x", co_so: false, nhom: "khac" }]);
  await assert.rejects(b.luuCau("sp1", []), /trống/);
  await assert.rejects(b.xem("../x"), /Thiếu sản phẩm/);
  const r = await b.tuKhoHoc("sp1", [{ chu: "Хүргэлт байгаа юу", so_lan: 3 }, { chu: "үнэ хэд вэ?", so_lan: 50 }, { chu: "Хаана байдаг вэ", so_lan: 9 }, { chu: "  " }]);
  assert.equal(r.them, 2);
  assert.deepEqual(r.cau.slice(3).map((x) => [x.chu, x.nhom]), [["Хаана байдаг вэ", "kho_hoc"], ["Хүргэлт байгаа юу", "kho_hoc"]]);
  const nhieu = Array.from({ length: 80 }, (_, i) => ({ chu: `câu ${i}`, so_lan: 80 - i }));
  const r2 = await b.tuKhoHoc("sp1", nhieu);
  assert.equal(r2.cau.length, MAX_CAU);
  assert.equal((await b.luuCau("sp1", nhieu)).length, MAX_CAU);
  await rm(dataDir, { recursive: true, force: true });
});

test("apiBoThu: trả đúng hình dạng hợp đồng; route khác → null; kho học chưa có → báo dễ hiểu", async () => {
  const dataDir = await thuMuc();
  const boThu = createBoThu({ dataDir, chayThu: async () => traLoi(), cham: async () => ({ diem: 5, dat: true, nhan_xet: "", vi_pham: [] }) });
  const kichBan = { xem: async () => ({ kich_ban: [k, { id: "chung", ten: "📌 Kịch bản chung", kich_ban: "Giao 1–2 ngày" }] }), caiDat: async () => ({ cai_dat: { chung: { model: "haiku", tu_cam: ["xx"] } }, sua_boi: null }) };
  const store = { getSettings: async () => ({ claudeToken: "tok" }) };
  const goi = [];
  const goiNao = async (m, p) => {
    goi.push(`${m} ${p}`);
    if (p.startsWith("/quy-trinh/sp1")) return { status: 200, data: { noi_dung: noiDung } };
    if (p.includes("/cau-hay-gap")) return { status: 404, data: { error: "không có" } };
    return { status: 200, data: { mau: [] } };
  };
  const o = { boThu, kichBan, store, claudeBin: "claude", goiNao, who: "Người thử A" };
  const url = (q) => new URL(`http://x/api/kich-ban/bo-thu${q}`);
  assert.equal(await apiBoThu("GET /api/kich-ban/quy-trinh", { ...o, url: url("") }), null);
  assert.deepEqual(ROUTE_BO_THU.length, 3);
  assert.equal((await apiBoThu("GET /api/kich-ban/bo-thu", { ...o, url: url("") })).status, 400);
  const g = await apiBoThu("GET /api/kich-ban/bo-thu", { ...o, url: url("?id=sp1") });
  assert.equal(g.status, 200);
  assert.deepEqual(Object.keys(g.data).sort(), ["cau", "dang_chay", "lan_cuoi", "lan_truoc"]);
  assert.ok(g.data.cau.every((c) => typeof c.chu === "string" && typeof c.co_so === "boolean" && typeof c.nhom === "string"));
  const kh = await apiBoThu("POST /api/kich-ban/bo-thu/cau", { ...o, body: { id: "sp1", tu_kho_hoc: true } });
  assert.equal(kh.status, 404);
  assert.match(kh.data.error, /Kho học chưa có câu hay gặp/);
  const luu = await apiBoThu("POST /api/kich-ban/bo-thu/cau", { ...o, body: { id: "sp1", cau: [{ chu: "Үнэ?", co_so: true, nhom: "gia" }] } });
  assert.deepEqual(luu, { status: 200, data: { cau: [{ chu: "Үнэ?", co_so: true, nhom: "gia" }] } });
  // không gửi noi_dung → lấy quy trình đã lưu; model theo cài đặt; ai = người bấm
  const c = await apiBoThu("POST /api/kich-ban/bo-thu/chay", { ...o, body: { id: "sp1" } });
  assert.equal(c.status, 200);
  assert.deepEqual([c.data.dang_chay.xong, c.data.dang_chay.tong], [0, 1]);
  assert.ok(goi.includes("GET /quy-trinh/sp1"));
  const trung = await apiBoThu("POST /api/kich-ban/bo-thu/chay", { ...o, body: { id: "sp1", noi_dung: noiDung } });
  assert.equal(trung.status, 409);
  await boThu.cho("sp1");
  const x = (await apiBoThu("GET /api/kich-ban/bo-thu", { ...o, url: url("?id=sp1") })).data;
  assert.equal(x.lan_cuoi.ai, "Người thử A");
  assert.deepEqual(x.lan_cuoi.tong, { dat: 1, tong: 1, diem_tb: 5, loi: 0 });
  assert.ok(goi.some((p) => p.startsWith("GET /kho-hoc/sp1/mau?cau=")));
  const kq = x.lan_cuoi.ket_qua[0];
  for (const f of ["chu", "co_so", "tin", "dich", "anh", "kiem", "diem", "dat", "nhan_xet", "vi_pham"]) assert.ok(f in kq, f);
  assert.equal((await apiBoThu("POST /api/kich-ban/bo-thu/chay", { ...o, body: { id: "khong" } })).status, 404);
  assert.match((await apiBoThu("POST /api/kich-ban/bo-thu/chay", { ...o, store: { getSettings: async () => ({}) }, body: { id: "sp1", noi_dung: noiDung } })).data.error, /mã kết nối Claude/);
  await rm(dataDir, { recursive: true, force: true });
});

test("apiBoThu truyền đúng cài đặt (cai_dat), kịch bản chung, model haiku xuống chat thử", async () => {
  const dataDir = await thuMuc();
  let nhan = null;
  const boThu = createBoThu({ dataDir, chayThu: async (o) => { nhan = o; return traLoi(); }, cham: async () => ({ diem: 5, dat: true }) });
  await boThu.luuCau("sp1", [{ chu: "a" }]);
  const kichBan = { xem: async () => ({ kich_ban: [k, { id: "c", ten: "📌 Chung", kich_ban: "Giao 1–2 ngày" }] }), caiDat: async () => ({ cai_dat: { chung: { model: "haiku", tu_cam: ["xx"] } } }) };
  await apiBoThu("POST /api/kich-ban/bo-thu/chay", { boThu, kichBan, store: { getSettings: async () => ({ claudeToken: "tok" }) }, claudeBin: "cl", body: { id: "sp1", noi_dung: noiDung } });
  await boThu.cho("sp1");
  assert.equal(nhan.model, "haiku");
  assert.equal(nhan.token, "tok");
  assert.equal(nhan.bin, "cl");
  assert.deepEqual(nhan.caiDat.chung.tu_cam, ["xx"]);
  assert.equal(nhan.chung.ten, "📌 Chung");
  assert.deepEqual(nhan.mau, []);
  await rm(dataDir, { recursive: true, force: true });
});

test("GET ?gon=1 bỏ bảng kết quả (chỉ giữ tổng); choBoNao chỉ lấy câu chưa đạt", async () => {
  const dataDir = await thuMuc();
  const boThu = createBoThu({ dataDir, chayThu: async ({ tin }) => traLoi({ tin: [tin.at(-1).chu] }), cham: async ({ c }) => ({ diem: c.chu === "b" ? 2 : 5, dat: true, nhan_xet: "x", vi_pham: ["sai bước 2"] }) });
  await boThu.luuCau("sp1", [{ chu: "a" }, { chu: "b", co_so: true }]);
  await boThu.chay("sp1", { k, noiDung }); await boThu.cho("sp1");
  const g = await apiBoThu("GET /api/kich-ban/bo-thu", { boThu, url: new URL("http://x/?id=sp1&gon=1") });
  assert.equal(g.data.lan_cuoi.ket_qua, undefined);
  assert.equal(g.data.lan_cuoi.so_dong, 2);
  assert.equal(g.data.lan_cuoi.tong.dat, 1);
  const { choBoNao } = await import("../src/bo-thu.js");
  const t = choBoNao((await boThu.xem("sp1")).lan_cuoi);
  assert.deepEqual(t.chua_dat.map((x) => [x.cau, x.co_so, x.diem, x.bot]), [["b", true, 2, "b"]]);
  assert.equal(choBoNao(null), null);
  await rm(dataDir, { recursive: true, force: true });
});
