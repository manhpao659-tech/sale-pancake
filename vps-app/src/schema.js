// Khuôn báo cáo của app VPS: khuôn chung (vấn đề khách hàng) + phần đánh giá cách nhân viên phản hồi.

import { REPORT_SCHEMA, ANALYSIS_GUIDE } from "../../src/report-schema.js";

const obj = (properties, description) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
  ...(description ? { description } : {}),
});
const str = (description) => ({ type: "string", ...(description ? { description } : {}) });
const list = (items, description) => ({ type: "array", items, ...(description ? { description } : {}) });

const STAFF_SCHEMA = obj(
  {
    diem: { type: "integer", description: "Điểm chất lượng phản hồi của nhân viên, từ 1 (rất kém) đến 10 (xuất sắc)" },
    tong_quan: str("2-3 câu ngắn nhận xét chung: tốc độ, thái độ, trả lời đúng trọng tâm, có chủ động chốt đơn không"),
    diem_tot: list(str(), "Những điểm nhân viên làm tốt, kèm mã hội thoại nếu có"),
    can_cai_thien: list(
      obj({
        van_de: str("Điểm chưa tốt, tối đa 15 từ. Ví dụ: không báo giá khi khách hỏi, không xin địa chỉ để chốt đơn"),
        hoi_thoai: list(str(), "Mã hội thoại, ví dụ H3"),
        vi_du: str("Câu nhân viên đã viết, trích nguyên văn (kèm dịch tiếng Việt nếu không phải tiếng Việt); để trống nếu lỗi là không trả lời"),
        nen_tra_loi: str("Câu nên trả lời thay thế, viết bằng ngôn ngữ khách dùng, kèm bản dịch tiếng Việt trong ngoặc"),
      }),
    ),
    theo_nhan_vien: list(
      obj({
        ten: str("Tên nhân viên đúng như trong bản ghi (phần trong ngoặc của Shop (Tên))"),
        nhan_xet: str("Nhận xét riêng nhân viên này, tối đa 25 từ, không nhắc lại số lượt"),
      }),
      "Mỗi nhân viên có tin trả lời trong bản ghi một dòng; không tính bot",
    ),
    co_hoi_bi_lo: list(
      obj({ ref: str("Mã hội thoại"), khach: str(), mo_ta: str("Khách có ý mua nhưng bị lỡ thế nào: không báo giá, không xin SĐT, không theo dõi lại...") }),
      "Cơ hội chốt đơn bị bỏ lỡ",
    ),
  },
  "Đánh giá cách nhân viên phản hồi khách trong page này",
);

// Khuôn từng page: giữ các mục vấn đề khách hàng, thay đoạn nhận xét ngắn bằng phần đánh giá nhân viên đầy đủ,
// thêm danh sách việc cần làm riêng của page (chủ shop đọc là biết page này phải làm gì).
const { nhan_xet_cham_soc: _unused, ...baseProperties } = REPORT_SCHEMA.properties;
const urgentItem = baseProperties.can_xu_ly_gap.items;
export const PAGE_SCHEMA = {
  ...REPORT_SCHEMA,
  required: ["tong_quan", "viec_can_lam", ...REPORT_SCHEMA.required.filter((k) => k !== "nhan_xet_cham_soc" && k !== "tong_quan"), "danh_gia_phan_hoi"],
  properties: {
    ...baseProperties,
    tong_quan: str("2-3 câu ngắn tóm tắt tình hình page này trong kỳ: khách đến vì sản phẩm gì, hỏi gì nhiều nhất, vấn đề lớn nhất"),
    viec_can_lam: list(str(), "3-5 việc cụ thể chủ shop/nhân viên cần làm ngay cho RIÊNG page này, mỗi việc tối đa 20 từ, kèm tối đa 3 mã hội thoại, việc quan trọng nhất trước"),
    can_xu_ly_gap: list(
      {
        ...urgentItem,
        properties: {
          ...urgentItem.properties,
          ref: str("Mã hội thoại, ví dụ H3"),
          van_de: str("Vấn đề còn treo, tối đa 15 từ"),
          ly_do: str("Vì sao vẫn gấp tính đến tin cuối, tối đa 15 từ. Ví dụ: khách nhắn lại 14:20, chưa ai trả lời; shop hứa kiểm tra rồi im"),
        },
      },
      baseProperties.can_xu_ly_gap.description,
    ),
    danh_gia_phan_hoi: STAFF_SCHEMA,
  },
};

export const PAGE_GUIDE = `${ANALYSIS_GUIDE}

Đánh giá cách nhân viên phản hồi (mục danh_gia_phan_hoi):
- Tin của nhân viên có dạng "Shop (Tên)". Tin "Shop (AI)", "Shop (tự động)" hoặc tên có chữ "Bot" là bot, không tính là nhân viên.
- Dùng số liệu thời gian trả lời được cung cấp (do hệ thống đo, chính xác) thay vì tự ước lượng.
- Xét: tốc độ trả lời, thái độ lịch sự, trả lời đúng câu khách hỏi, đưa đủ thông tin (giá, cách dùng, giao hàng), chủ động xin số điện thoại/địa chỉ để chốt đơn, xử lý khiếu nại đến nơi đến chốn.
- Mỗi điểm cần cải thiện phải có ví dụ cụ thể (mã hội thoại, câu nhân viên đã viết) và câu nên trả lời.
- Chỉ nhận xét những nhân viên có tên trong bản ghi; không bịa tên. Không có nhân viên nào trả lời thì nói rõ khách bị bỏ sót.`;
