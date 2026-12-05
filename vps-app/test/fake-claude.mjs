#!/usr/bin/env node
// Claude Code giả cho kiểm thử: ghi lại cách được gọi và trả kết quả giống `claude -p --output-format json`.
import { appendFileSync } from "node:fs";

const args = process.argv.slice(2);

// Giả lập `claude setup-token`: in link đăng nhập, chờ người dùng dán mã, in mã kết nối dài hạn.
if (args[0] === "setup-token") {
  const { createInterface } = await import("node:readline");
  process.stdout.write("Welcome to Claude Code\nBrowser didn't open? Use the url below to sign in\n");
  process.stdout.write("https://claude.com/cai/oauth/authorize?code=true&client_id=x&state=abc\n\nPaste code here if prompted > ");
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) {
    if (line.trim() === "good-code#1") {
      process.stdout.write("\nLong-lived authentication token created successfully!\nsk-ant-oat01-" + "A".repeat(40) + "\n");
    } else {
      process.stdout.write("\nOAuth error: That code wasn't accepted. It may be incomplete, expired, already used.\n");
    }
    process.exit(0);
  }
  process.exit(0);
}
const get = (flag) => {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
};
let input = "";
for await (const chunk of process.stdin) input += chunk;
appendFileSync(
  process.env.FAKE_CLAUDE_LOG,
  `${JSON.stringify({ args, input, token: process.env.CLAUDE_CODE_OAUTH_TOKEN, apiKey: process.env.ANTHROPIC_API_KEY ?? null, cwd: process.cwd() })}\n`,
);

if (process.env.FAKE_CLAUDE_DELAY_MS) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_CLAUDE_DELAY_MS)));

if (process.env.FAKE_CLAUDE_BUSY_ONCE) {
  const { existsSync, writeFileSync } = await import("node:fs");
  if (!existsSync(process.env.FAKE_CLAUDE_BUSY_ONCE)) {
    writeFileSync(process.env.FAKE_CLAUDE_BUSY_ONCE, "1");
    console.log(JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "API Error: 429 rate limit exceeded, please slow down" }));
    process.exit(1);
  }
}

if (process.env.FAKE_CLAUDE_MODE === "limit") {
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Claude AI usage limit reached|1761700000" }));
  process.exit(1);
}

const schema = get("--json-schema");
let out;
if (!schema) {
  out = { result: "OK" };
} else if (schema.includes("viec_can_lam_ngay")) {
  out = { structured_output: { tong_quan: "Tổng quan chung các page", phan_hoi_nhan_vien: "Lan trả lời chậm", viec_can_lam_ngay: ["Gọi lại Chị Hoa ở page Shop A"] } };
} else {
  const page = /page "([^"]+)"/.exec(get("-p"))?.[1];
  // Trả JSON bọc trong ```json để kiểm tra cách đọc kết quả khi không có structured_output.
  const report = {
    tong_quan: `Tổng quan ${page}`,
    viec_can_lam: [`Gọi lại Chị Hoa (H1) ở ${page}`, "Báo giá ngay khi khách hỏi"],
    nhom_van_de: [{ ten: "Giao hàng chậm", mo_ta: "Khách chưa nhận hàng", so_hoi_thoai: 1, muc_do: "cao", hoi_thoai: ["H1"], trich_dan: ["chưa nhận được hàng"], de_xuat: "Kiểm tra vận chuyển" }],
    can_xu_ly_gap: [{ ref: "H1", khach: "Chị Hoa", van_de: "Chưa nhận hàng", ly_do: "Chờ 5 ngày" }],
    cau_hoi_lap_lai: [],
    san_pham_quan_tam: [],
    danh_gia_phan_hoi: {
      diem: 6,
      tong_quan: "Lan trả lời lịch sự nhưng chậm 1 tiếng.",
      diem_tot: ["Lịch sự"],
      can_cai_thien: [{ van_de: "Không báo giá", hoi_thoai: ["H1"], vi_du: "Dạ em kiểm tra ạ", nen_tra_loi: "Dạ giá 89.000₮ ạ" }],
      theo_nhan_vien: [{ ten: "Lan", nhan_xet: "Cần trả lời nhanh hơn" }],
      co_hoi_bi_lo: [{ ref: "H1", khach: "Chị Hoa", mo_ta: "Không xin SĐT" }],
    },
  };
  out = { result: `Đây là kết quả:\n\`\`\`json\n${JSON.stringify(report)}\n\`\`\`` };
}
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, duration_ms: 5, ...out }));
