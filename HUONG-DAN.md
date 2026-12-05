# Trợ lý Pancake: tổng hợp hội thoại khách hàng

Extension Chrome tự đọc tin nhắn khách trên Pancake, gửi Claude phân tích rồi trả về báo cáo gồm:

- **Tổng quan** tình hình khách hàng trong kỳ
- **Cần xử lý gấp**: khiếu nại, khách bức xúc, đơn lỗi (bấm để mở thẳng hội thoại trên Pancake)
- **Nhóm vấn đề khách hỏi**: số hội thoại, mức độ, câu nói tiêu biểu của khách, đề xuất xử lý
- **Khách nhắn chưa được trả lời** và đã chờ bao lâu
- **Câu hỏi lặp lại** kèm gợi ý câu trả lời (sao chép được, dùng làm kịch bản/chatbot)
- **Sản phẩm được quan tâm** và **nhận xét cách nhân viên chăm sóc khách**

## Cài đặt (làm 1 lần)

1. Mở Chrome, vào địa chỉ `chrome://extensions`
2. Bật **Chế độ dành cho nhà phát triển** (Developer mode) ở góc trên bên phải
3. Bấm **Tải tiện ích đã giải nén** (Load unpacked), chọn thư mục `extension` trong thư mục này
4. Trang **Cài đặt** tự mở ra:
   - **Bước 1, Pancake:** vào pancake.vn → ảnh đại diện → **Cài đặt cá nhân** → sao chép **API Access Token** → dán vào, bấm **Tải danh sách page**, tích chọn page cần đọc.
     Page nào chưa có token, extension tự tạo luôn (tài khoản cần là quản trị viên page) và tự lưu.
     Page nào báo **chưa có / hết hạn gói cước**: Pancake không cho đọc qua API, cần gia hạn gói cho page đó; trong lúc chưa gia hạn, extension tự bỏ qua page này.
     Page nào vẫn báo "Thiếu token" vì lý do khác: vào page đó trên Pancake → **Cài đặt → Công cụ** → sao chép **Page Access Token** dán vào ô của page.
   - **Bước 2, Claude (không bắt buộc):**
     - **Để trống** nếu không muốn nạp credit: extension lưu hội thoại ra file, anh nhờ Claude trong app đọc (xem mục "Dùng không cần API key" bên dưới).
     - Hoặc tạo API key tại https://console.anthropic.com/settings/keys (cần nạp credit), dán vào để extension tự tổng hợp ngay trong Chrome.
   - **Bước 3:** chọn lịch, mặc định là 8h sáng mỗi ngày.
   - Bấm **Lưu cài đặt**.
5. Ghim extension lên thanh Chrome (biểu tượng mảnh ghép → ghim **Trợ lý Pancake**), bấm vào → **Tổng hợp ngay** để chạy thử.

## Dùng không cần API key (đọc bằng app Claude)

1. Ô API key Claude trong Cài đặt để trống.
2. Đến giờ (hoặc bấm **Tổng hợp ngay**), extension đọc Pancake rồi lưu hội thoại vào thư mục **Tải về** (`Downloads/pancake-hoi-thoai/`) và hiện thông báo.
3. Mở app Claude, mở phiên làm việc ở thư mục `pancake` này, gõ **/tong-hop-pancake** (hoặc nói "tổng hợp pancake").
   Claude đọc file mới nhất, viết báo cáo vào thư mục `bao-cao/` và tóm tắt ngay trong chat.

Cách này dùng gói Claude anh đang có, không tốn credit API. Mỗi lần lưu tối đa khoảng 400 nghìn ký tự để không ăn hết hạn mức của gói.
Lần đầu Claude đọc thư mục Tải về, app sẽ hỏi quyền; anh bấm cho phép.

## Cách dùng hằng ngày (khi có API key)

- Đến giờ, extension tự chạy và hiện thông báo; bấm vào thông báo để xem báo cáo.
- Muốn xem ngay: bấm biểu tượng extension → chọn 24 giờ / 3 ngày / 7 ngày → **Tổng hợp ngay**.
- Báo cáo cũ (30 bản gần nhất) chọn ở ô góc trên trang báo cáo. Có nút **Tải .md** và **In**.

## Lưu ý

- **Chrome phải đang mở** thì mới chạy tự động. Nếu đến giờ mà máy tắt, lần mở Chrome tiếp theo sẽ chạy bù cho cả khoảng thời gian bị lỡ (tối đa 7 ngày).
- Trên Mac, nếu không thấy thông báo: **Cài đặt hệ thống → Thông báo → Google Chrome** → cho phép.
- Nội dung tin nhắn khách được gửi tới Claude để phân tích; **số điện thoại được che thành [SĐT] trước khi gửi**. Token Pancake và API key Claude chỉ lưu trong Chrome trên máy này.
- Mặc định chỉ đọc **tin nhắn inbox**; muốn đọc cả bình luận thì bật trong mục Tuỳ chọn.
- Chi phí Claude ước tính ghi ở cuối mỗi báo cáo. Muốn giảm thì giảm "Đọc tối đa ... hội thoại mỗi page".

## App trên VPS (khuyên dùng): tự đọc và tự tổng hợp từng page, không tốn credit

Thư mục `vps-app/` là app chạy 24/7 trên VPS:

- Đến giờ (mặc định 8h sáng giờ Việt Nam) tự đọc hội thoại các page trên Pancake.
- Nhờ Claude tổng hợp **riêng từng page** bằng **gói Claude anh đang trả tiền** (qua Claude Code), không dùng API key nên không tốn credit.
- Xem báo cáo trên trình duyệt (cả điện thoại) tại `http://IP_VPS:8686`, có mật khẩu.
  Trang chủ: tổng quan tất cả page, việc nên làm ngay, mỗi page một thẻ. Bấm vào page để xem chi tiết.

**Đưa lên VPS** (Ubuntu/Debian, chạy từ thư mục này):

```bash
bash vps-app/deploy/deploy.sh root@IP_VPS ~/.ssh/ten_khoa
```

Script cài Node.js, Claude Code, tạo dịch vụ tự chạy khi VPS khởi động, và in ra mật khẩu đăng nhập (lần đầu). Chạy lại lệnh này để cập nhật code; dữ liệu và mật khẩu được giữ nguyên.

**Cài đặt trong app:**

1. Dán API Access Token của Pancake → **Tải danh sách page** (app tự tạo token cho page còn thiếu).
2. Trên Mac mở Terminal, chạy `npx -y @anthropic-ai/claude-code setup-token`, đăng nhập tài khoản Claude, sao chép mã `sk-ant-oat01-...` dán vào app → **Lưu và thử kết nối**.
3. Mục **Tự động gửi báo cáo**: bật công tắc, thêm các giờ gửi, mỗi giờ chọn gửi số **hôm nay** (0h đến lúc gửi) hoặc **hôm qua (chốt)** (trọn ngày hôm qua). Bấm **Lưu cài đặt**.

**Gửi báo cáo vào nhóm Telegram (mục 5 trong Cài đặt):**

1. Trên Telegram nhắn **@BotFather** → `/newbot` → đặt tên → nhận mã bot dạng `123456789:AA...`, dán vào app.
2. Thêm bot vào nhóm cần nhận báo cáo, gửi `/start` trong nhóm.
3. Bấm **Tìm nhóm** → chọn nhóm → **Lưu và gửi thử**.

Đến giờ chạy tự động, app gửi vào nhóm 1 tin ngắn: tỷ lệ số/mess chung, theo từng page và từng nhân viên; tối đa 10 khách cần gọi ngay và 5 khách chờ trả lời lâu nhất (mã hội thoại bấm được để mở Pancake). Nhận xét nhân viên, khách hỏi gì, việc cần làm… xem đầy đủ trong app. Muốn gửi lại báo cáo cũ: trang Báo cáo → **Gửi báo cáo này vào Telegram**.

Lưu ý: app dùng hạn mức của gói Claude. Nếu hết hạn mức giữa chừng, page chưa kịp tổng hợp sẽ báo lỗi và lần chạy sau làm tiếp. Mật khẩu đăng nhập nằm trong `/etc/pancake-app.env` trên VPS.

## Dành cho người sửa code

```bash
npm install
```

```bash
npm test
```

`npm test` build lại `extension/background.js` rồi chạy thử toàn bộ quy trình với Pancake và Claude giả lập (không gọi mạng, không tốn phí). Sau khi sửa code, vào `chrome://extensions` bấm nút tải lại của extension.

- `src/pancake.js`: gọi API Pancake (tài liệu: https://developer.pancake.biz)
- `src/transcript.js`: chuyển tin nhắn thành bản ghi gọn, che SĐT, tìm tin chưa trả lời
- `src/summarize.js`: gửi Claude (model `claude-opus-5-5`), định dạng báo cáo
- `src/background.js`: hẹn giờ, điều phối, lưu báo cáo, thông báo
- `extension/`: popup, trang cài đặt, trang báo cáo
- `src/report-schema.js`: khuôn báo cáo + nguyên tắc phân tích dùng chung
- `vps-app/`: app VPS (`src/` máy chủ, `public/` giao diện, `deploy/` script cài đặt). Kiểm thử: `cd vps-app && npm test`
