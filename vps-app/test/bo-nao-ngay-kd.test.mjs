// Ngày kinh doanh (anh 18/11): báo cáo SALE 20:00 hôm trước → … thuộc ngày D; Bộ não lấy đúng bản đó (khớp báo cáo tổng / POS)
import { test } from "node:test";
import assert from "node:assert/strict";
import { boNaoSale } from "../src/bo-nao.js";

const HOUR = 3600e3;
const vn20 = (d) => Date.parse(`${d}T20:00:00+07:00`);
const page = (id, so, mess) => ({ id, name: id, status: "done", stats: { conversations: 5 }, threads: [], unanswered: [], replies: {}, leads: { newInbox: mess, uniquePhones: so }, sales: [{ name: "Lan", phones: 2, uniqueInbox: 9 }], ai: null, error: null });
const bc = (id, sinceMs, untilMs, so) => ({ id, createdAt: untilMs, sinceMs, untilMs, periodLabel: id, status: "done", pages: [page("P1", so, so * 2)], totals: {} });

test("báo cáo kiểu mới 20:00 → 20:00 vào đúng ngày kinh doanh; bản tối sau 20:00 sang ngày hôm sau; ngày cũ 00:00 vẫn đọc", async () => {
  const ds = [
    bc("chot18", vn20("2026-11-17"), vn20("2026-11-18"), 875),               // hôm qua (chốt) chạy 08:00 19/11
    bc("homnay18_16h", vn20("2026-11-17"), vn20("2026-11-17") + 20 * HOUR, 656), // hôm nay 18/11 lúc 16:00
    bc("homnay19_21h", vn20("2026-11-18"), vn20("2026-11-18") + HOUR, 40),     // 21:00 18/11 = ngày kinh doanh 19/11
    bc("cu17", Date.parse("2026-11-17T00:00:00+07:00"), Date.parse("2026-11-17T16:00:00+07:00"), 697), // kiểu cũ (ngày lịch)
  ];
  const store = { reportIndex: async () => ds.map(({ id, sinceMs, untilMs, createdAt, status }) => ({ id, sinceMs, untilMs, createdAt, status })),
    getReport: async (id) => structuredClone(ds.find((r) => r.id === id)), getUrgentMemory: async () => ({ handled: {} }) };
  const kq = await boNaoSale({ store, days: ["2026-11-17", "2026-11-18", "2026-11-19"], now: vn20("2026-11-19") });
  assert.equal(kq.ngay["2026-11-18"].tong.so_xin_duoc, 875, "ngày 18/11 = bản chốt 20:00 17/11 → 20:00 18/11");
  assert.equal(kq.ngay["2026-11-18"].chi_tiet.loai, "chot_ca_ngay");
  assert.equal(kq.ngay["2026-11-19"].tong.so_xin_duoc, 40, "bản 21:00 18/11 thuộc ngày kinh doanh 19/11");
  assert.equal(kq.ngay["2026-11-17"].tong.so_xin_duoc, 697, "ngày cũ vẫn đọc báo cáo 00:00");
});
