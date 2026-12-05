// Chat thử bot: dựng lời nhắc đủ 3 nguồn, làm sạch kết quả AI (ảnh theo tên, thẻ có số / cần người). Không gọi Claude thật.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dungPrompt, thuChat, sachTin, khachCoSo, trangThaiSo, kiemTin, soGia, SCHEMA_THU_CHAT } from "../src/thu-chat.js";

const k = {
  id: "sp1", ten: "Earcare", gia: "59,000₮", ngon_ngu: "mn", kich_ban: "Үнэ: 1 шил 59,000₮",
  anh: [{ id: "a1", ten: "Chuyên gia MẪU A", dung_khi: "gioi_thieu" }, { id: "a2", ten: "Bảng giá combo", dung_khi: "gia" }],
};
const noiDung = { huong_dan_ai: "АЛХАМ 1 - хэрэгцээ асуух", mo_dau: [{ loai: "chu", mn: "Сайн байна уу 👋" }, { loai: "anh", id: "a1" }], luat: { can_nguoi: true, tu_khoa_can_nguoi: "цус гарах\nбуцаах" } };
const mau = [{ khach: "Үнэ хэд вэ", tra_loi: "Утасны дугаараа үлдээгээрэй", ra_so: true, don: "giao" }];

test("lời nhắc có đủ: hướng dẫn, kiến thức, kịch bản chung, tin mở đầu đã gửi, ảnh, ví dụ sale thật; cuộc chat theo thứ tự", () => {
  const { system, prompt } = dungPrompt({ k, chung: { kich_ban: "Giao hàng 1–2 ngày" }, noiDung, tin: sachTin([{ ai: "khach", chu: "Сайн уу" }, { ai: "bot", chu: "Сайн байна уу 👋" }, { ai: "khach", chu: "Үнэ хэд вэ?" }]), mau, caiDat: { chung: { kieu_tra_loi: "nhanh" } } });
  for (const x of ["АЛХАМ 1 - хэрэгцээ асуух", "Үнэ: 1 шил 59,000₮", "Giao hàng 1–2 ngày", "1. Сайн байна уу 👋", "\"Chuyên gia MẪU A\"", "tiếng Mông Cổ", "1–2 tin ngắn"]) assert.ok(system.includes(x), x);
  // phần đổi theo khách (trạng thái số, ví dụ sale) nằm trong prompt, không nằm trong system → cache giữ được
  assert.ok(!system.includes("TRẠNG THÁI") && !system.includes("VÍ DỤ SALE THẬT ĐÃ RA SỐ"));
  assert.match(prompt, /^TRẠNG THÁI: khách CHƯA cho số[\s\S]*Sale: Утасны дугаараа үлдээгээрэй[\s\S]*ra đơn giao/);
  assert.match(prompt, /Khách: Сайн уу\nPage: Сайн байна уу 👋\nKhách: Үнэ хэд вэ\?/);
  assert.deepEqual(SCHEMA_THU_CHAT.required, ["tin", "dich", "gui_anh", "can_nguoi", "ghi_chu"]);
});

test("kết quả: ảnh theo tên (không phân biệt hoa thường) → ảnh thật; khách cho số → thẻ ĐÃ CÓ SỐ; từ khoá → CẦN NGƯỜI; ảnh lạ bị bỏ", async () => {
  let goi = null;
  const run = async (o) => { goi = o; return { data: { tin: ["Баярлалаа!", " ", "Хаягаа бичнэ үү"], dich: ["Cảm ơn!", "", "Cho em xin địa chỉ"], gui_anh: ["chuyên gia mẫu a", "Ảnh không có"], can_nguoi: false, ghi_chu: "Khách cho số → hỏi địa chỉ" } }; };
  const r = await thuChat({ k, noiDung, tin: [{ ai: "khach", chu: "Миний дугаар 9911 2233, цус гарах юм" }], mau, caiDat: { the: { co_so: "ĐÃ CÓ SỐ" } }, token: "t", bin: "x", model: "sonnet", run });
  assert.deepEqual(r.tin, ["Баярлалаа!", "Хаягаа бичнэ үү"]);
  assert.deepEqual(r.anh, [{ id: "a1", ten: "Chuyên gia MẪU A" }]);
  assert.deepEqual(r.the, ["ĐÃ CÓ SỐ", "CẦN NGƯỜI"]);
  assert.equal(r.mau, 1);
  assert.equal(goi.model, "sonnet");
  assert.equal(goi.schema, SCHEMA_THU_CHAT);
});

test("tắt luật cần người → không gắn; tin cuối không phải của khách → báo lỗi; nhận đúng số Mông Cổ", async () => {
  const run = async () => ({ data: { tin: ["Тийм"], dich: ["Vâng"], gui_anh: [], can_nguoi: true, ghi_chu: "" } });
  const r = await thuChat({ k, noiDung: { luat: { can_nguoi: false } }, tin: [{ ai: "khach", chu: "буцаах" }], run });
  assert.deepEqual(r.the, []);
  await assert.rejects(thuChat({ k, noiDung, tin: [{ ai: "bot", chu: "b" }], run }), /Gõ tin của khách trước/);
  // nhánh "khách đã có số": AI trả lời ngay sau tin mở đầu bot tự gửi (tin cuối là của page)
  let p0 = null;
  const r2 = await thuChat({ k, noiDung, tin: [{ ai: "khach", chu: "Сайн уу 99112233" }, { ai: "bot", chu: "Сайн байна уу 👋" }], run: async (o) => { p0 = o.prompt; return run(); } });
  assert.deepEqual(r2.the, ["ĐÃ CÓ SỐ", "CẦN NGƯỜI"]);
  assert.match(p0, /tin mở đầu bot TỰ GỬI/);
  const k1 = (chu) => khachCoSo([{ ai: "khach", chu }]);
  assert.ok(k1("99112233") && k1("8811-2233") && k1("+976 8891 4885") && k1("+97688914885") && k1("9911 22 33"), "các kiểu viết số");
  assert.ok(!k1("59,000₮") && !k1("2 шил авъя") && !k1("20261114"), "giá / số lượng / ngày không phải số");
  assert.ok(!khachCoSo([{ ai: "bot", chu: "Утас: 99112233" }]), "số do page gửi không tính");
});

test("trạng thái số điện thoại chỉ là thông tin cho AI; cách tư vấn nằm trong hướng dẫn, lời nhắc không tự thêm luật tư vấn", () => {
  const K = (chu) => ({ ai: "khach", chu }), B = (chu) => ({ ai: "bot", chu });
  assert.equal(trangThaiSo([K("Сайн уу"), K("99112233")]), "TRẠNG THÁI: khách ĐÃ cho số điện thoại.");
  assert.equal(trangThaiSo([K("a"), B("Утасны дугаараа үлдээгээрэй"), K("b")]), "TRẠNG THÁI: khách CHƯA cho số điện thoại (page đã xin số 1 lần).");
  const { system } = dungPrompt({ k, noiDung: { huong_dan_ai: "x" }, tin: sachTin([K("Сайн уу")]) });
  assert.doesNotMatch(system, /bác sĩ|HỎI ÍT|CÁCH TƯ VẤN|tối đa \d+ câu/);
  assert.match(system, /HƯỚNG DẪN CHO AI bên dưới — đó là cách tư vấn của shop/);
});

test("máy kiểm câu AI: giá lạ, chữ giữ chỗ, lọt chữ Việt, không phải Kirin; giá hợp lệ lấy từ kịch bản + hướng dẫn + tin nhắc; ví dụ sale bị che giá", () => {
  const nd = { huong_dan_ai: "2 шил 109,000₮", luat: { nhac: [{ noi_dung: [{ loai: "chu", mn: "15% хямдрал: 49,000₮" }] }] } };
  assert.deepEqual(kiemTin(["1 шил 59,000₮, 2 шил 109,000₮, 49 000₮"], { k, noiDung: nd }), [], "giá có trong kịch bản / hướng dẫn / tin nhắc");
  const loi = kiemTin(["Үнэ 50,000₮ [ҮЙЛДВЭРЛЭСЭН УЛС]", "Cảm ơn bạn đã quan tâm sản phẩm của shop nhé"], { k, noiDung: nd });
  assert.ok(loi.some((x) => /Tin 1: giá 50\.000₮/.test(x)) && loi.some((x) => /Tin 1: còn chữ trong ngoặc/.test(x)), loi.join(" | "));
  assert.ok(loi.some((x) => /Tin 2: lọt chữ tiếng Việt/.test(x)) && loi.some((x) => /Tin 2: phần lớn không phải chữ Mông Cổ/.test(x)));
  assert.deepEqual(soGia("Утас 9911 2233, 2 шил, 2026.11.15"), [], "số ĐT / số lượng / ngày không phải giá");
  const { prompt } = dungPrompt({ k, noiDung: {}, tin: sachTin([{ ai: "khach", chu: "Үнэ?" }]), mau: [{ khach: "Үнэ?", tra_loi: "1 шил 49,000₮" }] });
  assert.match(prompt, /Sale: 1 шил \[GIÁ\]/);
});
