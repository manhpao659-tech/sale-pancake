// Khớp trả lời mẫu (dùng chung bot thật + chat thử)
import { test } from "node:test";
import assert from "node:assert/strict";
import { khopMau, chuKhachMoi } from "../src/bot/mau-tra-loi.js";

const DS = [
  { id: "m1", ten: "Giá", tu_khoa: ["үнэ", "хэд вэ"], noi_dung: [{ loai: "chu", mn: "120,000₮" }] },
  { id: "m2", ten: "Ship", tu_khoa: ["хүргэлт", "hurgelt"], noi_dung: [{ loai: "chu", mn: "Үнэгүй" }] },
  { id: "m3", ten: "Giá combo", tu_khoa: ["2 ширхэг үнэ"], noi_dung: [{ loai: "chu", mn: "2 ширхэг 200,000₮" }], cho: "co_so" },
];
const ten = (c, o) => khopMau(c, DS, o)?.ten || null;

test("khớp chữ Kirin, chữ Latin gõ kiểu Mông Cổ, đuôi từ; không khớp chào hỏi / câu dài", () => {
  assert.equal(ten("Үнэ хэд вэ?"), "Giá");
  assert.equal(ten("une hed ve"), "Giá");
  assert.equal(ten("үнийг хэлээч"), "Giá");
  assert.equal(ten("hurgelt baigaa yu"), "Ship");
  assert.equal(ten("хүргэлтээр"), "Ship");
  assert.equal(ten("сайн байна уу"), null);
  assert.equal(ten("Миний чих 2 жил шуугиж байна, эмчид үзүүлсэн боловч үр дүнгүй, энэ бүтээгдэхүүн надад тохирох уу, үнэ хэд вэ"), null);
});

test("từ khoá dài hơn thắng; lọc theo có số; mẫu đã dùng / tắt / rỗng bị bỏ", () => {
  assert.equal(ten("2 ширхэг авбал үнэ хэд вэ", { coSo: true }), "Giá combo");
  assert.equal(ten("2 ширхэг авбал үнэ хэд вэ", { coSo: false }), "Giá");
  assert.equal(ten("үнэ хэд вэ", { daDung: ["m1"] }), null);
  assert.equal(khopMau("үнэ", [{ id: "x", tu_khoa: ["үнэ"], noi_dung: [{ loai: "chu", mn: "a" }], bat: false }]), null);
  assert.equal(khopMau("үнэ", [{ id: "x", tu_khoa: ["үнэ"], noi_dung: [] }]), null);
});

test("chữ khách đang chờ = các tin khách sau tin cuối của page", () => {
  assert.equal(chuKhachMoi([{ ai: "khach", chu: "a" }, { ai: "bot", chu: "b" }, { ai: "khach", chu: "c" }, { ai: "khach", chu: "d" }]), "c d");
  assert.equal(chuKhachMoi([{ ai: "khach", chu: "a" }, { ai: "bot", chu: "b" }]), "");
});
