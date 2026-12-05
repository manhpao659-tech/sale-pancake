// Chatbot giai đoạn 1: kho kịch bản (dán nguyên văn, nháp / duyệt, gán page, công tắc bot) + lưu hội thoại để học.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createKichBan } from "../src/kich-ban.js";
import { luuHoiThoai, docHoiThoai, bamSoDt, chuanSoDt, ngayVN } from "../src/hoc.js";

const ai = { who: "anh", at: 1_700_000_000_000 };

test("kịch bản: tạo nháp, dán nguyên văn, sửa về nháp + giữ bản cũ, duyệt, xoá bỏ gán", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kb-"));
  const kb = createKichBan(dir);
  await assert.rejects(kb.luu({ ten: "  " }, ai), /tên sản phẩm/);
  const k = await kb.luu({ ten: "Con lăn Bách Mộc", kich_ban: "THÔNG TIN\r\nGiá 89.000₮\n" }, ai);
  assert.equal(k.trang_thai, "nhap");
  assert.equal(k.kich_ban, "THÔNG TIN\nGiá 89.000₮");
  assert.equal(k.ngon_ngu, "mn");
  await kb.duyet(k.id, ai);
  let x = (await kb.xem()).kich_ban[0];
  assert.equal(x.trang_thai, "da_duyet");
  await kb.luu({ id: k.id, ten: "Con lăn Bách Mộc Plus", kich_ban: "mới" }, { ...ai, at: ai.at + 1 });
  x = (await kb.xem()).kich_ban[0];
  assert.deepEqual([x.ten, x.trang_thai, x.so_ban_cu], ["Con lăn Bách Mộc Plus", "nhap", 1]);
  assert.equal((await kb.banCu(k.id))[0].kich_ban, "THÔNG TIN\nGiá 89.000₮");
});

test("gán page + bot: chưa gán / chưa duyệt thì không bật; bỏ gán hoặc xoá thì tắt bot", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kb-"));
  const kb = createKichBan(dir);
  await assert.rejects(kb.ganPage("p1", { bot: true }, ai), /chưa gán/);
  const k = await kb.luu({ ten: "Trà An Khớp", kich_ban: "..." }, ai);
  await kb.ganPage("p1", { kich_ban_id: k.id }, ai);
  await assert.rejects(kb.ganPage("p1", { bot: true }, ai), /chưa được duyệt/);
  await kb.duyet(k.id, ai);
  assert.equal((await kb.ganPage("p1", { bot: true }, ai)).bot, true);
  assert.equal((await kb.ganPage("p1", { kich_ban_id: null }, ai)).bot, false);
  await kb.ganPage("p1", { kich_ban_id: k.id }, ai);
  await kb.ganPage("p1", { bot: true }, ai);
  await kb.xoa(k.id);
  assert.deepEqual((await kb.xem()).page.p1.kich_ban_id, null);
  assert.equal((await kb.xem()).page.p1.bot, false);
  await assert.rejects(kb.ganPage("p1", { kich_ban_id: "khongco" }, ai), /Không tìm thấy/);
});

test("ảnh của sản phẩm: chỉ ảnh thật ≤ 5 MB, tên + lúc gửi, sửa / xoá, lưu kịch bản không làm mất ảnh, xoá SP xoá thư mục ảnh", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kb-anh-"));
  const kb = createKichBan(dir);
  const k = await kb.luu({ ten: "Găng tay", kich_ban: "..." }, ai);
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  await assert.rejects(kb.themAnh(k.id, { buf: png, loai: "text/html", ten: "x" }, ai), /Chỉ nhận ảnh/);
  await assert.rejects(kb.themAnh(k.id, { buf: Buffer.alloc(5 * 1024 * 1024 + 1), loai: "image/png" }, ai), /5 MB/);
  const a = await kb.themAnh(k.id, { buf: png, loai: "image/png", ten: "Bảng size", dung_khi: "size" }, ai);
  assert.deepEqual([a.ten, a.dung_khi, a.duoi], ["Bảng size", "size", "png"]);
  assert.deepEqual((await kb.docAnh(k.id, a.id)).buf, png);
  await kb.suaAnh(k.id, a.id, { dung_khi: "gia", ten: "Giá combo" });
  await kb.luu({ id: k.id, ten: "Găng tay giữ ấm", kich_ban: "mới" }, ai);   // sửa nội dung → ảnh vẫn còn
  const x = (await kb.xem()).kich_ban[0];
  assert.deepEqual(x.anh.map((y) => [y.ten, y.dung_khi]), [["Giá combo", "gia"]]);
  assert.equal(await kb.docAnh(k.id, "../../etc"), null);
  await kb.xoaAnh(k.id, a.id);
  assert.equal(await kb.docAnh(k.id, a.id), null);
  await kb.themAnh(k.id, { buf: png, loai: "image/png" }, ai);
  await kb.xoa(k.id);
  assert.deepEqual(await readdir(path.join(dir, "bot-anh")), []);
});

test("lưu hội thoại: theo ngày VN của tin khách cuối, KHÔNG lưu số gốc (chỉ băm), bản mới hơn ghi đè", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "ht-"));
  assert.equal(chuanSoDt("+976 9900-1234"), "99001234");
  assert.equal(bamSoDt("99001234"), bamSoDt("+97699001234"));
  assert.equal(chuanSoDt("123"), null);
  const t = Date.parse("2026-11-12T18:30:00Z"); // 01:30 ngày 13/11 giờ VN
  const rec = { id: "c1", page_id: "p1", tin_khach_cuoi_luc: t, tin_cuoi_luc: t, tin: [{ ai: "khach", noi_dung: "số em [SĐT]" }], phones: ["99001234"] };
  await luuHoiThoai(dir, [rec, { id: "c0" }], t);   // c0 không có tin khách → bỏ
  const ngay = ngayVN(t);
  assert.equal(ngay, "2026-11-13");
  const raw = await readFile(path.join(dir, "hoi-thoai", `${ngay}.json`), "utf8");
  assert.ok(!raw.includes("99001234"), "không được lưu số gốc");
  let doc = (await docHoiThoai(dir, [ngay]))[ngay];
  assert.deepEqual(Object.keys(doc), ["c1"]);
  assert.deepEqual(doc.c1.so_dt_bam, [bamSoDt("99001234")]);
  assert.equal("phones" in doc.c1, false);
  // bản cũ hơn không đè, bản mới hơn đè
  await luuHoiThoai(dir, [{ ...rec, tin_cuoi_luc: t - 1, tin: [] }], t);
  doc = (await docHoiThoai(dir, [ngay]))[ngay];
  assert.equal(doc.c1.tin.length, 1);
  await luuHoiThoai(dir, [{ ...rec, tin_cuoi_luc: t + 5, tin: [{ ai: "khach", noi_dung: "a" }, { ai: "sale", noi_dung: "b" }] }], t);
  doc = (await docHoiThoai(dir, [ngay]))[ngay];
  assert.equal(doc.c1.tin.length, 2);
  assert.deepEqual(await readdir(path.join(dir, "hoi-thoai")), [`${ngay}.json`]);
});

test("cài đặt bot: mặc định như Botcake (sale vào tạm dừng 30 phút), làm sạch; chế độ chạy page: thử dùng được nháp, mọi khách cần duyệt", async () => {
  const { sachCaiDat } = await import("../src/kich-ban.js");
  const dir = await mkdtemp(path.join(tmpdir(), "kb-cd-"));
  const kb = createKichBan(dir);
  const c0 = (await kb.caiDat()).cai_dat;
  assert.deepEqual([c0.sale_vao.bat_lai_sau_phut, c0.chung.gui_anh, c0.chung.model, c0.the.co_so, c0.binh_luan.tra_loi, c0.gio_chay.kieu], [30, "album", "sonnet", "ĐÃ CÓ SỐ", false, "ca_ngay"]);
  const c = sachCaiDat({ chung: { model: "gpt", gom_giay: 999, nguoi_thu: ["  Nguyễn Văn A ", ""] }, sale_vao: { bat_lai_sau_phut: 0 }, the: { co_so: "" }, gio_chay: { kieu: "lich", tu: "25:00" } });
  assert.deepEqual([c.chung.model, c.chung.gom_giay, c.chung.nguoi_thu, c.sale_vao.bat_lai_sau_phut, c.the.co_so, c.gio_chay.tu], ["sonnet", 60, ["Nguyễn Văn A"], 0, "", "08:00"]);
  assert.match(c0.binh_luan.noi_dung, /\{ten_khach\}/, "mặc định câu Botcake đang dùng");
  assert.match(c0.binh_luan.noi_dung_co_so, /2–3 минут/);
  assert.equal(sachCaiDat({ binh_luan: { noi_dung_co_so: "" } }).binh_luan.noi_dung_co_so, "", "xoá trống = không gửi");
  await kb.luuCaiDat({ binh_luan: { tra_loi: true, noi_dung: "Inbox-ээ шалгаарай" } }, ai);
  assert.equal((await kb.caiDat()).cai_dat.binh_luan.tra_loi, true);
  // chế độ chạy theo page
  const k = await kb.luu({ ten: "Xịt tai", kich_ban: "..." }, ai);
  await assert.rejects(kb.ganPage("p1", { che_do: "thu" }, ai), /chưa gán/);
  await kb.ganPage("p1", { kich_ban_id: k.id }, ai);
  assert.equal((await kb.ganPage("p1", { che_do: "thu" }, ai)).che_do, "thu", "thử được khi còn nháp");
  await assert.rejects(kb.ganPage("p1", { che_do: "tat_ca" }, ai), /chưa được duyệt/);
  await kb.duyet(k.id, ai);
  const g = await kb.ganPage("p1", { che_do: "tat_ca" }, ai);
  assert.deepEqual([g.che_do, g.bot], ["tat_ca", true]);
  assert.equal((await kb.xem()).cai_dat.binh_luan.tra_loi, true, "giữ cài đặt khi ghi page");
});
