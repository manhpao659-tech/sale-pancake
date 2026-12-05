// Khởi động app: đọc cấu hình từ biến môi trường (xem deploy/install.sh).

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./server.js";

const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT) || 8686;

const { server, jobs, bot } = await createApp({
  dataDir: process.env.DATA_DIR || path.join(appDir, "data"),
  password: process.env.APP_PASSWORD,
  claudeBin: process.env.CLAUDE_BIN || "claude",
  secureCookie: process.env.SECURE_COOKIE === "1",
});

server.listen(port, process.env.HOST || "0.0.0.0", () => {
  console.log(`Trợ lý Pancake đang chạy ở cổng ${port}`);
});

// Khi systemd dừng app (đưa bản mới lên): chờ lần tổng hợp đang chạy + lượt bot đang gửi dở (khách khỏi mất câu trả lời)
// tối đa 45 giây rồi mới thoát. Webhook tới lúc này Pancake sẽ gửi lại sau.
process.on("SIGTERM", async () => {
  server.close();
  bot.dung();   // không nhận hẹn mới; hẹn chưa tới giờ vẫn nằm trong kho, bản mới chạy tiếp
  await Promise.race([Promise.all([jobs.wait(), bot.may.cho()]), new Promise((r) => setTimeout(r, 45_000))]);
  process.exit(0);
});
