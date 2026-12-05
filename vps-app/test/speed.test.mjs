// Tốc độ: đọc Pancake không đứng chờ Claude, page nhiều hội thoại được Claude phân tích trước.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStore } from "../src/store.js";
import { createJobRunner } from "../src/job.js";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const HOUR = 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString().replace("Z", "").slice(0, 19);

// 7 page; số hội thoại: 3 page đầu 1 hội thoại, page 4→7 có 2→5 hội thoại (page 7 nhiều nhất).
const CONVERSATIONS = [1, 1, 1, 2, 3, 4, 5];
const PAGES = CONVERSATIONS.map((_, i) => ({ id: String(i + 1), name: `Page ${i + 1}`, enabled: true, pageAccessToken: `tok-${i + 1}` }));
const fakeFetch = async (input) => {
  const url = new URL(String(input));
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
  const list = url.pathname.match(/^\/api\/public_api\/v2\/pages\/(\d+)\/conversations$/);
  if (list) {
    const n = CONVERSATIONS[Number(list[1]) - 1];
    return json({ conversations: Array.from({ length: n }, (_, k) => ({ id: `${list[1]}_${k}`, type: "INBOX", page_id: list[1], from: { id: `u${k}`, name: `Khách ${k}` }, updated_at: iso(Date.now() - HOUR) })) });
  }
  if (/\/messages$/.test(url.pathname)) {
    return json({ messages: [{ from: { id: "u", name: "Khách" }, original_message: "Giá bao nhiêu?", inserted_at: iso(Date.now() - HOUR) }] });
  }
  return json({ success: false, message: "không có" }, 404);
};

test("đọc hết các page trong lúc Claude còn đang phân tích; page nhiều hội thoại được phân tích trước", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "pancake-speed-"));
  const log = path.join(dir, "claude.jsonl");
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.FAKE_CLAUDE_DELAY_MS = "3000";
  try {
    const store = await createStore(dir);
    await store.saveSettings({ claudeToken: "sk-ant-oat01-test", pages: PAGES });
    const jobs = createJobRunner({ store, fetchImpl: fakeFetch, claudeBin: path.join(testDir, "fake-claude.mjs") });
    const started = await jobs.run({ sinceMs: Date.now() - 24 * HOUR, untilMs: Date.now(), label: "thử", trigger: "manual" });
    assert.equal(started.started, true, started.reason);

    // Mặc định chỉ 3 lượt Claude; vẫn phải đọc xong cả 7 page trước khi lượt Claude đầu tiên chạy xong.
    let allRead = false;
    for (let i = 0; i < 200 && !allRead; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const report = await store.getReport((await store.listReports())[0]?.id);
      const pages = report?.pages || [];
      assert.ok(!pages.some((p) => p.ai), "chưa page nào được Claude phân tích xong mà đã đọc xong hết");
      allRead = pages.length === 7;
    }
    assert.ok(allRead, "phải đọc xong cả 7 page trong lúc Claude đang chạy");

    await jobs.wait();
    const report = await store.getReport((await store.listReports())[0].id);
    assert.ok(report.pages.every((p) => p.ai && p.status === "done"));
    assert.ok(report.pages.every((p) => p.timing.readSec >= 0 && p.timing.claudeSec >= 1));

    // 3 lượt Claude đầu là 3 page đọc xong trước. Khi có lượt trống, page nhiều hội thoại vào trước:
    // page 4 đọc xong sớm nhất trong số còn lại nhưng ít hội thoại nhất nên vào cuối cùng.
    const order = (await readFile(log, "utf8"))
      .trim()
      .split("\n")
      .map((l) => Number(/page "Page (\d+)"/.exec(JSON.parse(l).args.join(" "))[1]));
    assert.equal(order.length, 7);
    assert.deepEqual([...order.slice(0, 3)].sort(), [1, 2, 3]);
    assert.deepEqual([...order.slice(3, 6)].sort(), [5, 6, 7]);
    assert.equal(order[6], 4);
  } finally {
    delete process.env.FAKE_CLAUDE_DELAY_MS;
    await rm(dir, { recursive: true, force: true });
  }
});
