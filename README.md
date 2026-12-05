# SALE · Trợ lý Pancake

> **Bản quyền © 2026 Mạnh Pao**. Chia sẻ theo giấy phép **CC BY-NC 4.0**: được dùng, được sửa, phải ghi công, **cấm bán / dùng thương mại** khi chưa được phép. Xem [LICENSE](LICENSE).

Phần SALE tách riêng từ [APP TỔNG](https://github.com/manhpao659-tech/app-tong). App tự đọc hội thoại khách trên **Pancake**, nhờ **Claude** tổng hợp thành báo cáo cho đội sale và có chatbot trả lời khách.

Kho này **chỉ có code**: không kèm dữ liệu, tài khoản, token Pancake, khoá Claude hay thông tin công ty nào. Chạy lên là app trống, bạn tự nhập token của mình.

## Có gì

| Phần | Thư mục | Dùng khi |
|---|---|---|
| **App chạy trên VPS** (khuyên dùng) | `vps-app/` | Chạy 24/7, xem báo cáo trên trình duyệt / điện thoại, gửi Telegram, chatbot |
| **Extension Chrome** | `extension/` | Chạy ngay trong Chrome trên máy, không cần VPS |

**Báo cáo mỗi page:**
- Tổng quan khách trong kỳ.
- Khách **cần gọi ngay**, khiếu nại, đơn lỗi. Bấm mã hội thoại để mở thẳng Pancake.
- Khách nhắn **chưa được trả lời** và đã chờ bao lâu.
- Nhóm vấn đề khách hỏi, câu hỏi lặp lại kèm gợi ý câu trả lời.
- Tỷ lệ xin được số / mess theo page và theo nhân viên, kèm nhận xét cách chăm khách.

**Tự động:**
- Hẹn giờ đọc và tổng hợp (mặc định 8h sáng).
- Gửi tin ngắn vào nhóm Telegram.
- Cảnh báo khách gấp.

**Chatbot trả lời khách:**
- Soạn "Hướng dẫn cho AI" (sản phẩm, giá, quy trình xin số…).
- Thử bot với bộ câu khách hay hỏi trước khi bật thật.
- Máy kiểm từng câu trước khi gửi (giá lạ, sai ngôn ngữ, câu quá dài).

Số điện thoại khách được che thành `[SĐT]` trước khi gửi cho Claude.

## Chạy app trên VPS

Cần VPS Ubuntu / Debian. Chạy lệnh dưới từ máy của bạn, ở thư mục kho này:

```bash
git clone https://github.com/manhpao659-tech/sale-pancake.git
cd sale-pancake
bash vps-app/deploy/deploy.sh root@IP_VPS ~/.ssh/ten_khoa
```

Script làm những việc sau:
- Cài Node.js và Claude Code.
- Tạo dịch vụ tự chạy khi VPS khởi động.
- In ra **mật khẩu đăng nhập** lần đầu.

Muốn cập nhật code thì chạy lại đúng lệnh đó; dữ liệu và mật khẩu được giữ nguyên.

App mở ở `http://IP_VPS:8686`. Muốn có tên miền + https thì đặt Caddy / Nginx trỏ vào cổng này.

**Cài đặt trong app:**
1. **Pancake:** vào pancake.vn → ảnh đại diện → **Cài đặt cá nhân** → sao chép **API Access Token** → dán vào app → **Tải danh sách page**, chọn page cần đọc. Page còn thiếu token thì app tự tạo (tài khoản phải là quản trị viên page).
2. **Claude:** trên máy chạy `npx -y @anthropic-ai/claude-code setup-token`, đăng nhập tài khoản Claude, dán mã `sk-ant-oat01-…` vào app. App dùng **gói Claude bạn đang trả tiền**, không tốn credit API.
3. **Telegram** (không bắt buộc):
   - Nhắn @BotFather → `/newbot` để lấy mã bot.
   - Thêm bot vào nhóm, gõ `/start` trong nhóm.
   - Trong app bấm **Tìm nhóm**, chọn nhóm vừa thêm.
4. **Lịch gửi:** bật tự động, chọn giờ gửi số hôm nay hoặc hôm qua.

Xem thử trên máy trước khi đưa lên VPS: `bash vps-app/chay-local.sh` rồi mở http://localhost:8686.

## Dùng extension Chrome

1. Vào `chrome://extensions`, bật **Chế độ dành cho nhà phát triển**.
2. Bấm **Tải tiện ích đã giải nén**, chọn thư mục `extension`.
3. Trang Cài đặt tự mở: dán token Pancake, chọn page. Khoá API Claude có thể để trống: khi đó extension lưu hội thoại ra file để bạn nhờ app Claude đọc.

Chi tiết từng bước xem [HUONG-DAN.md](HUONG-DAN.md).

## Chạy riêng hay chạy trong APP TỔNG

- **Chạy riêng** (mặc định): đăng nhập bằng mật khẩu riêng (`APP_PASSWORD`), token Pancake / Claude / Telegram nhập ngay trong app.
- **Chạy trong [APP TỔNG](https://github.com/manhpao659-tech/app-tong)**: đặt `PORTAL_URL` + `PORTAL_SSO_SECRET`. Khi đó app đăng nhập 1 lần qua khung, dùng chung kết nối ở Cài đặt của khung, và có thêm các phần cần **Bộ não**: đề xuất việc, quy trình bot học từ Bộ não.

## Dành cho người sửa code

```bash
npm install && npm test                 # extension: build + thử toàn bộ với Pancake / Claude giả lập
cd vps-app && npm install && npm test   # app VPS
```

Test không gọi mạng, không tốn phí. Cần Node ≥ 20.

| File | Việc |
|---|---|
| `src/pancake.js` | Gọi API Pancake ([tài liệu](https://developer.pancake.biz)) |
| `src/transcript.js` | Gom tin nhắn thành bản ghi gọn, che SĐT, tìm tin chưa trả lời |
| `src/report-schema.js` | Khuôn báo cáo + nguyên tắc phân tích dùng chung |
| `vps-app/src/` | Máy chủ app VPS: hẹn giờ, gọi Claude, Telegram, chatbot (`bot/`) |
| `vps-app/public/` | Giao diện app VPS |
| `extension/` | Popup, trang cài đặt, trang báo cáo của extension |
