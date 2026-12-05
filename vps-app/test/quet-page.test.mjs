// Tự quét page Pancake (anh 18/11): page mới tự vào SALE, page chưa token tự tạo / thử lại thưa, không xoá page cũ, không ghi đè bật/tắt
import { test } from "node:test";
import assert from "node:assert/strict";
import { quetPageMoi } from "../src/quet-page.js";

const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
function kho(pages) {
  let s = { pancakeUserToken: "u", pages };
  return { getSettings: async () => structuredClone(s), saveSettings: async (p) => { s = { ...s, ...p }; return s; }, dat: (p) => { s = { ...s, ...p }; }, xem: () => s };
}

test("thêm page mới + tạo token; page chưa token thử lại tối đa 1 lần / 3 giờ; page cũ không bị xoá; bật/tắt vừa đổi không bị ghi đè", async () => {
  const goi = [];
  let goiToken = 0;
  const store = kho([
    { id: "1", name: "Cũ có token", enabled: true, pageAccessToken: "t1" },
    { id: "2", name: "Hết gói", enabled: true, pageAccessToken: "", tokenError: "Gói cước đã hết hạn" },
    { id: "9", name: "Pancake không còn liệt kê", enabled: true, pageAccessToken: "t9" },
  ]);
  const fetchImpl = async (url, opt) => {
    const u = new URL(String(url));
    goi.push(u.pathname);
    if (u.pathname.endsWith("/generate_page_access_token")) {
      goiToken++;
      if (u.pathname.includes("/pages/2/")) return json({ success: false, message: "Không tìm thấy gói cước nào cho người dùng này" });
      // người dùng tắt page 1 đúng lúc đang quét
      store.dat({ pages: store.xem().pages.map((p) => (p.id === "1" ? { ...p, enabled: false } : p)) });
      return json({ success: true, page_access_token: "tok-new" });
    }
    return json({ categorized: { activated: [{ id: "1", name: "Cũ có token" }, { id: "2", name: "Hết gói" }, { id: "3", name: "Page Mẫu Một" }] } });
  };
  let T = 1_000_000;
  const nho = new Map();
  const r = await quetPageMoi({ store, fetchImpl, now: () => T, nho, taoToken: true });
  assert.deepEqual(r.them, ["Page Mẫu Một"]);
  assert.deepEqual(r.co_token, ["Page Mẫu Một"]);
  assert.equal(r.loi[0].name, "Hết gói");
  const ps = store.xem().pages;
  assert.equal(ps.find((p) => p.id === "3").pageAccessToken, "tok-new");
  assert.equal(ps.find((p) => p.id === "3").enabled, true, "page mới bật sẵn");
  assert.ok(ps.some((p) => p.id === "9"), "không xoá page Pancake tạm không liệt kê");
  assert.equal(ps.find((p) => p.id === "1").enabled, false, "bật/tắt người dùng vừa đổi giữ nguyên");
  assert.match(ps.find((p) => p.id === "2").tokenError, /gói cước/);
  const n = goiToken;
  await quetPageMoi({ store, fetchImpl, now: () => T + 60_000, nho, taoToken: true });
  assert.equal(goiToken, n, "page chưa token: chưa đủ 3 giờ không thử lại");
  await quetPageMoi({ store, fetchImpl, now: () => T + 3 * 3600_000 + 1, nho, taoToken: true });
  assert.equal(goiToken, n + 1, "đủ 3 giờ thử lại 1 lần");
});

test("Pancake trả rỗng → bỏ cả lượt (không đụng danh sách page)", async () => {
  const store = kho([{ id: "1", name: "A", enabled: true, pageAccessToken: "t" }]);
  const r = await quetPageMoi({ store, fetchImpl: async () => json({ categorized: { activated: [] } }), taoToken: true });
  assert.match(r.bo_qua, /không trả page/);
  assert.equal(store.xem().pages.length, 1);
});
