// Một lần tổng hợp: đọc hội thoại từng page trên Pancake, nhờ Claude tổng hợp riêng từng page.
// Không gộp các page vào một đoạn tổng quan chung để chủ shop biết rõ việc nào thuộc page nào.

import { createPancakeClient } from "../../src/pancake.js";
import { buildThread, formatTime, phoneSourceStats, learningThread } from "../../src/transcript.js";
import { luuHoiThoai } from "./hoc.js";
import { readFile } from "node:fs/promises";
import { runClaude, ClaudeError } from "./claude.js";
import { PAGE_SCHEMA, PAGE_GUIDE } from "./schema.js";
import { createTelegram } from "./telegram.js";
import { coNao, goiNao } from "./goi-nao.js";
import { linkUrgent, markRepeats, markTagged, applyHandled, urgentCounts, announced, shownEntries } from "./urgent.js";

// Pancake giới hạn tốc độ theo từng page, nên đọc vài page cùng lúc được.
// Số page đọc Pancake cùng lúc (Pancake giới hạn theo từng page nên đọc song song được, việc này nhẹ).
const PAGE_CONCURRENCY = Math.max(1, Number(process.env.PAGE_CONCURRENCY) || 3);
// Claude báo bận thì đợi rồi thử lại tối đa CLAUDE_BUSY_RETRIES lần (đợi lâu dần).
const CLAUDE_BUSY_RETRIES = 3;
const CLAUDE_RETRY_MS = Number(process.env.CLAUDE_RETRY_MS) || 60_000;
// Số tiến trình Claude chạy cùng lúc. Trên VPS ít RAM, chỉ mở thêm khi RAM trống còn đủ (CLAUDE_MIN_FREE_MB);
// lúc nào cũng cho chạy ít nhất 1 để không bị kẹt.
const CLAUDE_CONCURRENCY = Math.max(1, Number(process.env.CLAUDE_CONCURRENCY) || 3);
const CLAUDE_MIN_FREE_MB = Number(process.env.CLAUDE_MIN_FREE_MB) || 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// RAM còn dùng được (MB) theo /proc/meminfo; máy không phải Linux thì bỏ qua kiểm tra.
async function availableMb() {
  try {
    const m = /MemAvailable:\s+(\d+) kB/.exec(await readFile("/proc/meminfo", "utf8"));
    return m ? Number(m[1]) / 1024 : Infinity;
  } catch {
    return Infinity;
  }
}

// Page chờ lượt có priority cao hơn (nhiều hội thoại, Claude chạy lâu nhất) được vào trước,
// để page lâu nhất không bị dồn xuống cuối làm cả lần tổng hợp xong muộn.
function createClaudeSlots() {
  let running = 0;
  const waiting = new Set();
  return async function withSlot(fn, priority = 0) {
    const me = { priority };
    waiting.add(me);
    try {
      for (;;) {
        const first = [...waiting].reduce((a, b) => (b.priority > a.priority ? b : a));
        if (first === me) {
          if (running === 0) break;
          if (running < CLAUDE_CONCURRENCY && (!CLAUDE_MIN_FREE_MB || (await availableMb()) >= CLAUDE_MIN_FREE_MB)) break;
        }
        await sleep(500);
      }
    } finally {
      waiting.delete(me);
    }
    running++;
    try {
      return await fn();
    } finally {
      running--;
    }
  };
}
// Giới hạn dữ liệu mỗi page gửi Claude (~200 nghìn token). Nếu Claude báo quá dài thì thử lại với một nửa.
const MAX_PAGE_CHARS = 500_000;

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

// Số liệu phản hồi của nhân viên trong một page, tính từ thời gian thật của tin nhắn.
export function replyStats(threads) {
  const turns = threads.flatMap((t) => t.replies || []);
  const answered = turns.filter((r) => r.minutes !== null);
  const byStaff = new Map();
  for (const r of answered) byStaff.set(r.staff, [...(byStaff.get(r.staff) || []), r.minutes]);
  return {
    customerTurns: turns.length,
    answered: answered.length,
    medianMinutes: median(answered.map((r) => r.minutes)),
    within30: answered.filter((r) => r.minutes <= 30).length,
    noStaffReply: turns.length - answered.length,
    botFirst: turns.filter((r) => r.bot).length,
    staff: [...byStaff]
      .map(([name, minutes]) => ({ name, replies: minutes.length, medianMinutes: median(minutes) }))
      .sort((a, b) => b.replies - a.replies),
  };
}

const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

// Tỷ lệ số điện thoại / mess (số liệu thống kê của Pancake) cho page và từng sale.
function describeLeads(leads, sales) {
  if (!leads) return null;
  const lines = [`Page: ${leads.uniquePhones} số điện thoại / ${leads.newInbox} mess mới (${pct(leads.uniquePhones, leads.newInbox)}).`];
  const bySales = sales.reduce((s, u) => s + u.phones, 0);
  for (const u of sales) lines.push(`- ${u.name}: ${u.phones} số / ${u.uniqueInbox} mess đã trả lời (${pct(u.phones, u.uniqueInbox)}).`);
  if (leads.uniquePhones > bySales) lines.push(`Còn ${leads.uniquePhones - bySales} số không tính cho sale nào (khách để lại qua bot/tự gửi).`);
  return lines.join("\n");
}

function describeReplyStats(st) {
  if (!st.customerTurns) return "Không có lượt khách nhắn nào trong kỳ.";
  const lines = [
    `${st.customerTurns} lượt khách nhắn; nhân viên trả lời ${st.answered} lượt, ${st.noStaffReply} lượt chưa có nhân viên trả lời` +
      (st.botFirst ? ` (${st.botFirst} lượt bot trả lời trước)` : "") +
      ".",
  ];
  if (st.answered) lines.push(`Thời gian trả lời trung vị: ${st.medianMinutes} phút; ${st.within30}/${st.answered} lượt được trả lời trong 30 phút.`);
  for (const p of st.staff) lines.push(`- ${p.name}: trả lời ${p.replies} lượt, trung vị ${p.medianMinutes} phút.`);
  return lines.join("\n");
}

async function pool(items, size, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  });
  await Promise.all(workers);
}

function totalsOf(pages) {
  const sum = (fn) => pages.reduce((total, p) => total + fn(p), 0);
  const urgent = urgentCounts(pages);
  return {
    pages: pages.length,
    activePages: pages.filter((p) => p.stats.conversations > 0).length,
    conversations: sum((p) => p.stats.conversations),
    // Khách cần gọi ngay: chỉ khách mới; đã báo ở lượt trước (chưa nhắn thêm) và đã xử lý đếm riêng.
    urgent: urgent.fresh,
    urgentRepeat: urgent.reported,
    urgentHandled: urgent.handled,
    unanswered: sum((p) => p.unanswered.length),
    errors: pages.filter((p) => p.error).length,
    newInbox: sum((p) => p.leads?.newInbox || 0),
    phones: sum((p) => p.leads?.uniquePhones || 0),
  };
}

export function createJobRunner({ store, fetchImpl = fetch, claudeBin = "claude", now = () => Date.now(), telegramGapMs }) {
  let current = null;
  let progress = "";
  // Tiến độ từng page để giao diện hiện trong lúc chạy.
  const pageSteps = new Map();

  async function readPage({ page, settings, sinceMs, untilMs, onProgress }) {
    const client = createPancakeClient({ fetchImpl });
    const allowedTypes = new Set(settings.includeComments ? ["INBOX", "COMMENT"] : ["INBOX"]);
    const conversations = (
      await client.listConversations({
        pageId: page.id,
        pageAccessToken: page.pageAccessToken,
        since: Math.floor(sinceMs / 1000),
        // Lấy cả hội thoại có tin sau kỳ (vd. khách nhắn hôm qua và sáng nay); tin ngoài kỳ được lọc khi dựng bản ghi.
        until: Math.floor(Math.max(untilMs, now()) / 1000),
        maxConversations: Number(settings.maxConversationsPerPage) || 150,
      })
    ).filter((c) => allowedTypes.has(c.type || "INBOX"));

    const threads = [];
    const hoc = [];   // chatbot giai đoạn 1: bản ghi để học (che số, số chỉ băm) — lỗi ở đây không làm hỏng báo cáo
    for (const [i, conv] of conversations.entries()) {
      if (i % 5 === 0) onProgress?.(i + 1, conversations.length);
      const messages = await client.getMessages({ pageId: page.id, pageAccessToken: page.pageAccessToken, conversationId: conv.id });
      const thread = buildThread({ ref: `H${threads.length + 1}`, page, conv, messages, sinceMs, untilMs, nowMs: now() });
      if (thread.customerMessageCount > 0) threads.push(thread);
      try { hoc.push(learningThread({ page, conv, messages })); } catch (e) { console.error(`hoi-thoai ${page.name}:`, e.message); }
    }
    if (store.dataDir && hoc.length) {
      await luuHoiThoai(store.dataDir, hoc, now()).catch((e) => console.error(`hoi-thoai ${page.name}: không lưu được:`, e.message));
    }
    return threads;
  }

  // Số POS từng page cho khung ngày kinh doanh (bắt đầu 20:00 giờ VN: "hôm nay" / "hôm qua (chốt)") — hỏi APP TỔNG. Khung khác / lỗi → null.
  async function laySoPos({ sinceMs, untilMs }) {
    if (!coNao()) return null;
    const vn = (ms) => new Date(ms + 7 * 3600 * 1000);
    if (vn(sinceMs).getUTCHours() !== 20 || vn(sinceMs).getUTCMinutes() !== 0 || untilMs - sinceMs > 24 * 3600 * 1000) return null;
    const ngay = vn(untilMs - 1 + 4 * 3600 * 1000).toISOString().slice(0, 10);   // ngày kinh doanh (từ 20:00 là hôm sau)
    try {
      const r = await goiNao("GET", `/so-pos?ngay=${ngay}`, null, 180000);
      return r.status === 200 && r.data?.page ? r.data.page : null;
    } catch (e) {
      console.warn("[SALE] không lấy được số POS:", e.message);
      return null;
    }
  }

  async function readLeadStats({ page, sinceMs, untilMs }) {
    const client = createPancakeClient({ fetchImpl });
    const base = { pageId: page.id, pageAccessToken: page.pageAccessToken };
    const stats = await client.getPageStats({ ...base, since: Math.floor(sinceMs / 1000), until: Math.floor(untilMs / 1000) });
    const sales = await client.getStaffStats({ ...base, sinceMs, untilMs });
    return {
      // Số xin được = MỌI lần khách để lại số, GỒM KHÁCH CŨ (anh 18/11: "tính cả số của khách cũ để lại vào" — số đổ tự động lên POS
      // cả khi khách cũ gửi lại số; uniq_phone_number_count của Pancake chỉ đếm số mới → thấp hơn POS). Số mới giữ ở uniqueNew.
      leads: (() => { const so = Math.max(stats.phones || 0, stats.uniquePhones || 0); return { ...stats, uniqueNew: stats.uniquePhones, uniquePhones: so, rate: stats.newInbox ? so / stats.newInbox : null }; })(),
      sales: sales.map((u) => ({ ...u, rate: u.uniqueInbox ? u.phones / u.uniqueInbox : null })),
    };
  }

  async function summarizePage({ page, threads, settings, periodLabel, replies, leads, sales }, maxChars = MAX_PAGE_CHARS) {
    let total = 0;
    const analyzed = [];
    for (const t of threads) {
      if (total + t.text.length > maxChars) break;
      total += t.text.length;
      analyzed.push(t);
    }
    const prompt = [
      `Dữ liệu (nhận qua stdin) là các hội thoại của page "${page.name}" trong kỳ ${periodLabel}. Chỉ phân tích page này.`,
      analyzed.length < threads.length
        ? `Page có ${threads.length} hội thoại trong kỳ; do giới hạn độ dài chỉ gửi ${analyzed.length} hội thoại mới nhất. Khi nêu tổng số, ghi rõ điều này.`
        : `Số hội thoại: ${analyzed.length}.`,
      `Tin nhắn của khách trong phần được gửi: ${analyzed.reduce((s, t) => s + t.customerMessageCount, 0)}.`,
      settings.businessContext ? `Thông tin về doanh nghiệp (do chủ shop cung cấp): ${settings.businessContext}` : null,
      `Số liệu thời gian nhân viên trả lời (hệ thống đo trên toàn bộ hội thoại của page):\n${describeReplyStats(replies)}`,
      leads ? `Tỷ lệ xin được số điện thoại (thống kê chính thức của Pancake, dùng khi nhận xét page và từng sale):\n${describeLeads(leads, sales)}` : null,
      "Trả kết quả đúng theo JSON schema đã cho.",
    ]
      .filter(Boolean)
      .join("\n");
    try {
      const { data } = await runClaude({
        system: PAGE_GUIDE,
        prompt,
        input: analyzed.map((t) => t.text).join("\n\n"),
        schema: PAGE_SCHEMA,
        model: settings.claudeModel,
        token: settings.claudeToken,
        bin: claudeBin,
      });
      return { ai: data, analyzed: analyzed.length };
    } catch (e) {
      if (/too long|context (window|length)|too many tokens/i.test(e.message) && maxChars > 100_000) {
        return summarizePage({ page, threads, settings, periodLabel, replies, leads, sales }, Math.floor(maxChars / 2));
      }
      throw e;
    }
  }

  async function execute({ sinceMs, untilMs, label, trigger, settings, pages }) {
    const periodLabel = label || `${formatTime(sinceMs)} → ${formatTime(untilMs)}`;
    // Chưa kết nối Claude: vẫn đọc Pancake và tính số liệu, chỉ bỏ phần phân tích bằng Claude.
    const useClaude = Boolean(settings.claudeToken);
    const report = { id: String(now()), createdAt: now(), sinceMs, untilMs, periodLabel, trigger, status: "running", noClaude: !useClaude, overview: null, pages: [], totals: null };
    const order = new Map(pages.map((p, i) => [p.id, i]));
    let limitError = null;
    let done = 0;
    const withClaudeSlot = createClaudeSlots();
    // Khách đã báo ở các lượt trước / đã bấm "Đã xử lý" (chỉ chạy 1 lượt mỗi lúc nên đọc 1 lần đầu lượt là đủ).
    const urgentMemory = await store.getUrgentMemory();
    const soPos = await laySoPos({ sinceMs, untilMs });   // số POS từng page (null = không lấy được → dùng số Pancake)
    progress = `Bắt đầu đọc ${pages.length} page...`;
    await store.saveReport(report);

    pageSteps.clear();
    for (const page of pages) pageSteps.set(page.name, "Chờ đến lượt");

    // Đọc xong Pancake là lưu số liệu của page ngay, phần phân tích của Claude cập nhật sau.
    async function publish(result) {
      if (!report.pages.includes(result)) report.pages.push(result);
      report.pages.sort((a, b) => order.get(a.id) - order.get(b.id));
      await store.saveReport(report);
    }

    function finish(result, threads, step) {
      step(result.error ? `Lỗi: ${result.error.slice(0, 120)}` : threads.length ? `Xong (${threads.length} hội thoại)` : "Không có tin nhắn mới");
      done++;
      progress = `Đã xong ${done}/${pages.length} page`;
    }

    async function analyzeWithClaude(page, result, threads, step) {
      step(`Chờ lượt Claude (${threads.length} hội thoại)...`);
      try {
        let outcome;
        for (let attempt = 0; ; attempt++) {
          try {
            outcome = await withClaudeSlot(async () => {
              // Trong lúc chờ lượt, page khác có thể đã gặp lỗi hết hạn mức: không gọi Claude nữa.
              if (limitError) throw new ClaudeError(limitError);
              step(`Claude đang phân tích ${threads.length} hội thoại...`);
              progress = `Claude đang tổng hợp page ${page.name}...`;
              const started = now();
              try {
                return await summarizePage({ page, threads, settings, periodLabel, replies: result.replies, leads: result.leads, sales: result.sales });
              } finally {
                result.timing.claudeSec = Math.round((now() - started) / 1000);
              }
            }, threads.length);
            break;
          } catch (e) {
            if (!(e instanceof ClaudeError && e.busy) || attempt >= CLAUDE_BUSY_RETRIES) throw e;
            // Nhả lượt Claude trong lúc đợi để page khác chạy tiếp.
            step(`Claude đang bận, thử lại sau ${Math.round((CLAUDE_RETRY_MS * (attempt + 1)) / 1000)} giây...`);
            await sleep(CLAUDE_RETRY_MS * (attempt + 1));
          }
        }
        const { ai, analyzed } = outcome;
        result.ai = ai;
        linkUrgent(result);
        markRepeats(result, report, urgentMemory.seen, urgentMemory.shown);
        markTagged(result, settings.doneTag);
        applyHandled(result, urgentMemory.handled);
        result.stats.analyzed = analyzed;
        result.stats.skipped = threads.length - analyzed;
      } catch (e) {
        if (e instanceof ClaudeError && (e.limit || e.auth)) limitError = e.message;
        result.error = e.message;
      }
      result.status = "done";
      await publish(result);
      finish(result, threads, step);
    }

    const analyses = [];
    await pool(pages, PAGE_CONCURRENCY, async (page) => {
      const step = (text) => pageSteps.set(page.name, text);
      const readStarted = now();
      const result = {
        id: page.id,
        name: page.name,
        status: "reading",
        stats: { conversations: 0, analyzed: 0, skipped: 0, customerMessages: 0 },
        threads: [],
        unanswered: [],
        replies: replyStats([]),
        leads: null, // { newInbox, uniquePhones, phones, rate, ... } theo thống kê Pancake
        phoneSources: null, // { conversations, self, bot, botFirst, staff } — ai lấy được số (đếm từ tin nhắn)
        sales: [], // [{ name, uniqueInbox, phones, rate, avgResponseSec }]
        leadsError: null,
        ai: null,
        error: null,
      };
      let threads = [];
      try {
        step("Đang lấy danh sách hội thoại trên Pancake...");
        threads = await readPage({ page, settings, sinceMs, untilMs, onProgress: (i, n) => step(`Đang đọc tin nhắn ${i}/${n} hội thoại`) });
        result.stats.conversations = threads.length;
        result.stats.customerMessages = threads.reduce((s, t) => s + t.customerMessageCount, 0);
        result.threads = threads.map(({ ref, conversationId, customer, type, tags, tagAt, messageCount, lastCustomerAt, lastStaffAt, lastStaffName }) => ({
          ref, conversationId, customer, type, tags, tagAt, messageCount, lastCustomerAt, lastStaffAt, lastStaffName,
        }));
        result.unanswered = threads
          .map((t) => t.unanswered)
          .filter(Boolean)
          .sort((a, b) => (b.waitingMinutes ?? 0) - (a.waitingMinutes ?? 0));
        result.replies = replyStats(threads);
        result.phoneSources = phoneSourceStats(threads);
      } catch (e) {
        result.error = `Không đọc được tin nhắn trên Pancake: ${e.message}`;
      }
      if (!result.error) {
        try {
          step("Đang lấy thống kê số/mess...");
          Object.assign(result, await readLeadStats({ page, sinceMs, untilMs }));
          // Số xin được = số trên POS của page (Pancake tự đổ 1 đơn / hội thoại có số: gồm khách cũ quay lại, không đếm lặp — anh 18/11
          // "phải khớp POS"). Thống kê Pancake giữ ở panPhones (mọi lần) / uniqueNew (số mới). Bot = số này − số nhân viên.
          if (soPos && result.leads) {
            const so = Number(soPos[String(page.id)]) || 0;
            result.leads = { ...result.leads, panPhones: result.leads.uniquePhones, uniquePhones: so, rate: result.leads.newInbox ? so / result.leads.newInbox : null, nguonSo: "pos" };
          }
        } catch (e) {
          result.leadsError = `Không lấy được thống kê số/mess: ${e.message}`;
        }
      }

      const analyze = !result.error && threads.length > 0 && useClaude;
      if (analyze && limitError) result.error = limitError;
      result.status = analyze && !limitError ? "analyzing" : "done";
      // Thời gian đọc Pancake và thời gian Claude phân tích (giây), để theo dõi tốc độ.
      result.timing = { readSec: Math.round((now() - readStarted) / 1000), claudeSec: null };
      await publish(result);

      if (result.status === "analyzing") analyses.push(analyzeWithClaude(page, result, threads, step));
      else finish(result, threads, step);
    });
    await Promise.all(analyses);

    // Có thể vừa có người bấm "Đã xử lý" trong lúc chạy.
    const { handled } = await store.getUrgentMemory();
    for (const p of report.pages) applyHandled(p, handled);
    report.totals = totalsOf(report.pages);
    // Khách còn trong danh sách gọi của lượt này = mốc "đã báo": nhân viên nhắn lại sau đó thì lượt sau tự coi là đã xử lý.
    await store.rememberShown(shownEntries(report), now()).catch((e) => console.error("Lỗi ghi nhớ khách cần gọi:", e));
    report.status = "done";
    report.finishedAt = now();
    await store.saveReport(report);
    await store.setState({ lastRun: { ok: !limitError, at: now(), reportId: report.id, error: limitError } });

    // Đến giờ chạy xong thì gửi báo cáo vào nhóm Telegram (khi bấm tay chỉ gửi nếu được bật).
    const fresh = await store.getSettings();
    if (fresh.telegramEnabled && fresh.telegramToken && fresh.telegramChatId && (trigger === "schedule" || fresh.telegramOnManual)) {
      progress = "Đang gửi báo cáo vào Telegram...";
      report.telegram = await sendToTelegram(report, fresh);
      await store.saveReport(report);
    }
    return report;
  }

  async function sendToTelegram(report, settings) {
    let sent;
    try {
      const tg = createTelegram({ token: settings.telegramToken, fetchImpl, gapMs: telegramGapMs });
      sent = await tg.sendReport(settings.telegramChatId, report);
      if (sent.chatId !== settings.telegramChatId) await store.saveSettings({ telegramChatId: sent.chatId });
    } catch (e) {
      return { ok: false, at: now(), error: e.message };
    }
    // Chỉ khách THỰC SỰ có tên trong tin đã gửi được mới tính là "đã báo": lượt sau không báo lại nếu khách chưa nhắn thêm.
    // Không gửi / gửi lỗi / khách không lọt vào tin vì hết chỗ → không ghi, lượt sau vẫn là khách mới.
    await store.rememberUrgent(announced(report, sent.listed), now()).catch((e) => console.error("Lỗi ghi nhớ khách đã báo:", e));
    return { ok: true, at: now(), messages: sent.count };
  }

  // Máy chủ bị khởi động lại giữa lúc tổng hợp: chốt báo cáo dở để không treo "đang chạy" mãi.
  async function recoverInterrupted() {
    for (const entry of await store.listReports()) {
      if (entry.status !== "running") continue;
      const report = await store.getReport(entry.id);
      if (!report) continue;
      for (const p of report.pages) {
        if (p.status === "done") continue;
        p.status = "done";
        p.error = p.error || "Bị ngắt giữa chừng vì máy chủ khởi động lại. Chạy lại báo cáo để có phân tích.";
      }
      report.status = "done";
      report.interrupted = true;
      report.finishedAt = now();
      report.totals = totalsOf(report.pages);
      await store.saveReport(report);
    }
    if ((await store.getState()).runningSince) await store.setState({ runningSince: null });
  }

  return {
    recoverInterrupted,
    status() {
      return {
        running: Boolean(current),
        progress: current ? progress : "",
        pages: current ? [...pageSteps].map(([name, step]) => ({ name, step })) : [],
      };
    },
    sendToTelegram,
    // Đợi lần chạy hiện tại xong (dùng khi kiểm thử và khi tắt máy chủ).
    wait() {
      return current || Promise.resolve();
    },
    async run({ sinceMs, untilMs, label, trigger }) {
      if (current) return { started: false, reason: "Đang chạy tổng hợp, vui lòng đợi." };
      const settings = await store.getSettings();
      const pages = settings.pages.filter((p) => p.enabled && p.pageAccessToken);
      if (pages.length === 0) return { started: false, reason: "Chưa chọn page nào có token trong Cài đặt." };
      // Dấu "đang chạy" trong state.json: script cập nhật trên VPS đọc nó để không khởi động lại giữa chừng.
      current = store
        .setState({ runningSince: now() })
        .then(() => execute({ sinceMs, untilMs, label, trigger, settings, pages }))
        .catch((e) => store.setState({ lastRun: { ok: false, at: now(), error: e.message } }))
        .finally(async () => {
          await store.setState({ runningSince: null }).catch(() => {});
          current = null;
          progress = "";
        });
      return { started: true };
    },
  };
}
