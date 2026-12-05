// Nhiều tài khoản Claude (anh 30/11): APP TỔNG gửi mã chính + mã dự phòng; mã đang dùng hết hạn mức → tự dùng mã kia,
// nhớ tới giờ Claude báo mở lại (lượt sau đi thẳng mã còn hạn mức).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runClaude, datMaDuPhong, _datLaiHanMuc, gioMoLai, laHetHanMuc } from "../src/claude.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sale-claude-nhieu-tk-"));
// Giờ mở lại luôn ở TƯƠNG LAI (3 ngày nữa, 6h UTC) — ghi cứng 1 ngày thì qua ngày đó bài thử tự hỏng
const MO_LAI = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() + 3); d.setUTCHours(6, 0, 0, 0); return d; })();
const THANG = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const BAO = `You've hit your weekly limit · resets ${THANG[MO_LAI.getUTCMonth()]} ${MO_LAI.getUTCDate()}, 6am (UTC)`;
const bin = path.join(tmp, "claude-gia.mjs");
const log = path.join(tmp, "goi.log"), het = path.join(tmp, "het.txt");
fs.writeFileSync(bin, `#!/usr/bin/env node
import fs from "node:fs";
const t = process.env.CLAUDE_CODE_OAUTH_TOKEN || "";
fs.appendFileSync(${JSON.stringify(log)}, t + "\\n");
const h = (() => { try { return fs.readFileSync(${JSON.stringify(het)}, "utf8").split(",").filter(Boolean); } catch { return []; } })();
console.log(JSON.stringify(h.includes(t) ? { type: "result", subtype: "success", is_error: true, api_error_status: 429, result: ${JSON.stringify(BAO)} }
  : { type: "result", subtype: "success", is_error: false, result: "OK " + t }));
`, { mode: 0o755 });
const goi = () => fs.readFileSync(log, "utf8").trim().split("\n");

test("nhận ra 'hit your weekly limit' + đọc giờ mở lại", () => {
  assert.equal(laHetHanMuc(BAO), true);
  assert.equal(laHetHanMuc("overloaded"), false);
  assert.equal(new Date(gioMoLai(BAO, Date.now())).toISOString(), MO_LAI.toISOString());
  assert.equal(new Date(gioMoLai("You've hit your weekly limit · resets Dec 3, 6am (UTC)", Date.parse("2026-11-30T09:00:00Z"))).toISOString(), "2026-12-03T06:00:00.000Z");
});

test("mã chính hết hạn mức → dùng mã dự phòng; lượt sau đi thẳng mã dự phòng; không có dự phòng thì báo lỗi như cũ", async () => {
  _datLaiHanMuc();
  fs.writeFileSync(log, ""); fs.writeFileSync(het, "MA1");
  datMaDuPhong("MA2");
  assert.equal((await runClaude({ prompt: "x", token: "MA1", bin })).data, "OK MA2");
  assert.equal((await runClaude({ prompt: "x", token: "MA1", bin })).data, "OK MA2");
  assert.deepEqual(goi(), ["MA1", "MA2", "MA2"]);
  datMaDuPhong("");
  await assert.rejects(runClaude({ prompt: "x", token: "MA1", bin }), (e) => e.limit === true);
  _datLaiHanMuc();
});
