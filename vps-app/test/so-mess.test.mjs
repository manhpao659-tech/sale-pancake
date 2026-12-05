// Mess + số điện thoại từng page (cho báo cáo MKT): đọc thống kê Pancake theo giờ, cộng đúng khoảng, page lỗi không làm hỏng cả bảng
import { test } from "node:test";
import assert from "node:assert/strict";
import { soMessTheoPage } from "../src/so-mess.js";

test("cộng mess / số theo page trong khoảng giờ; page lỗi ghi lỗi; giữ kết quả 5 phút", async () => {
  const goi = [];
  const fetchImpl = async (url) => {
    goi.push(String(url));
    if (String(url).includes("/pages/P2/")) return new Response(JSON.stringify({ success: false, message: "token hết hạn" }), { status: 200 });
    return new Response(JSON.stringify({ success: true, data: [{ new_inbox_count: 30, uniq_phone_number_count: 12 }, { new_inbox_count: 36, uniq_phone_number_count: 14 }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const store = { getSettings: async () => ({ pages: [{ id: "P1", name: "Trà A", pageAccessToken: "t1" }, { id: "P2", name: "Lỗi", pageAccessToken: "t2" }, { id: "P3", name: "Không token" }] }) };
  let T = 1_000_000;
  const r = await soMessTheoPage({ store, fetchImpl, tu: 1, den: 3600001, now: () => T });
  const p1 = r.pages.find((x) => x.id === "P1");
  assert.equal(p1.mess, 66);
  assert.equal(p1.so, 26);
  assert.equal(r.pages.find((x) => x.id === "P2").mess, null);
  assert.ok(r.pages.find((x) => x.id === "P2").loi);
  assert.equal(r.pages.length, 2, "page không có token bỏ qua");
  assert.ok(goi[0].includes("since=0") && goi[0].includes("until=3600"));
  const n = goi.length;
  await soMessTheoPage({ store, fetchImpl, tu: 1, den: 3600001, now: () => T + 60000 });
  assert.equal(goi.length, n, "trong 5 phút dùng lại kết quả");
});

test("nv=1: kèm số theo nhân viên từng page (tách sale tự xin / bot xin cùng khung giờ)", async () => {
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes("/statistics/users")) {
      return new Response(JSON.stringify({ success: true, data: { users: { a: { user_name: "Thu Hà", unique_inbox_count: 40, phone_number_count: 9 }, b: { user_name: "Trang", unique_inbox_count: 20, phone_number_count: 3 } } } }), { status: 200 });
    }
    return new Response(JSON.stringify({ success: true, data: [{ new_inbox_count: 66, uniq_phone_number_count: 26 }] }), { status: 200 });
  };
  const store = { getSettings: async () => ({ pages: [{ id: "P9", name: "Trà B", pageAccessToken: "t9" }] }) };
  const r = await soMessTheoPage({ store, fetchImpl, tu: 7, den: 3600007, nv: true });
  assert.deepEqual(r.pages[0].nv, [{ ten: "Thu Hà", so: 9, mess: 40 }, { ten: "Trang", so: 3, mess: 20 }]);
  const r2 = await soMessTheoPage({ store, fetchImpl, tu: 7, den: 3600007 });
  assert.equal(r2.pages[0].nv, undefined, "không xin nv → không gọi thống kê nhân viên (giữ riêng trong bộ nhớ)");
});
