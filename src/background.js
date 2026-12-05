// Service worker của extension: hẹn giờ, đọc hội thoại Pancake, gọi Claude tổng hợp, lưu báo cáo.

import { createPancakeClient, PancakeError } from "./pancake.js";
import { buildThread, formatTime } from "./transcript.js";
import { summarizeThreads, SummarizeError } from "./summarize.js";

const ALARM_NAME = "pancake-auto";
const MAX_REPORTS = 30;
const MAX_LOOKBACK_MS = 7 * 24 * 3600 * 1000;
// Giới hạn độ dài dữ liệu gửi Claude mỗi lần (~250-300 nghìn token) để kiểm soát chi phí.
const MAX_INPUT_CHARS = 600_000;
// Không có API key: lưu hội thoại ra file để Claude trong app đọc. Giữ gọn để không tốn hạn mức gói Claude,
// và chia nhiều phần vì Chrome giới hạn data URL khoảng 2MB.
const MAX_EXPORT_CHARS = 400_000;
const EXPORT_PART_CHARS = 200_000;
const EXPORT_DIR = "pancake-hoi-thoai";

const DEFAULT_SETTINGS = {
  pancakeUserToken: "",
  claudeApiKey: "",
  pages: [], // [{ id, name, platform, pageAccessToken, enabled }]
  scheduleMode: "daily", // daily | interval | off
  dailyHour: 8,
  intervalHours: 3,
  includeComments: false,
  maxConversationsPerPage: 150,
  businessContext: "",
  notify: true,
};

const pancake = createPancakeClient();
let currentJob = null;

async function getSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

async function getRunState() {
  const { runState } = await chrome.storage.local.get("runState");
  return runState || { running: false };
}

async function setRunState(patch) {
  const state = { ...(await getRunState()), ...patch };
  await chrome.storage.local.set({ runState: state });
  return state;
}

async function setProgress(text) {
  await setRunState({ progress: text });
}

// ---------- Hẹn giờ ----------

function nextDailyTime(hour) {
  const next = new Date();
  next.setHours(hour, 0, 0, 0);
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
  return next.getTime();
}

async function reschedule() {
  const settings = await getSettings();
  await chrome.alarms.clear(ALARM_NAME);
  if (settings.scheduleMode === "daily") {
    await chrome.alarms.create(ALARM_NAME, { when: nextDailyTime(Number(settings.dailyHour)), periodInMinutes: 24 * 60 });
  } else if (settings.scheduleMode === "interval") {
    const minutes = Math.max(1, Number(settings.intervalHours)) * 60;
    await chrome.alarms.create(ALARM_NAME, { delayInMinutes: minutes, periodInMinutes: minutes });
  }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  await reschedule();
  if (details.reason === "install") chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(reschedule);

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  const settings = await getSettings();
  const state = await getRunState();
  const now = Date.now();
  const defaultLookback = settings.scheduleMode === "interval" ? Number(settings.intervalHours) * 3600 * 1000 : 24 * 3600 * 1000;
  // Nối tiếp từ lần chạy tự động trước để không bỏ sót khi máy tắt.
  let since = state.lastScheduledUntil || now - defaultLookback;
  since = Math.max(since, now - MAX_LOOKBACK_MS);
  await startJob({ sinceMs: since, untilMs: now, trigger: "schedule" });
});

// Nếu service worker bị Chrome tắt giữa chừng, đánh dấu lần chạy đó là bị gián đoạn.
getRunState().then((state) => {
  if (state.running && !currentJob) {
    setRunState({
      running: false,
      progress: "",
      lastRun: { ok: false, at: Date.now(), error: "Lần chạy trước bị gián đoạn (Chrome tắt hoặc máy ngủ)." },
    });
  }
});

// ---------- Nhận lệnh từ popup / trang cài đặt ----------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "run-now") {
    const now = Date.now();
    const hours = Number(msg.lookbackHours) || 24;
    startJob({ sinceMs: now - hours * 3600 * 1000, untilMs: now, trigger: "manual" }).then((r) => sendResponse(r));
    return true;
  }
  if (msg?.type === "load-pages") {
    pancake
      .listPages(msg.userToken)
      .then((pages) => sendResponse({ ok: true, pages }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === "generate-page-tokens") {
    generatePageTokens(msg.userToken, msg.pageIds || [])
      .then((results) => sendResponse({ ok: true, results }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === "settings-saved") {
    reschedule().then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});

chrome.notifications.onClicked.addListener((notificationId) => {
  const reportId = notificationId.startsWith("report-") ? notificationId.slice("report-".length) : "";
  chrome.tabs.create({ url: chrome.runtime.getURL(`report.html${reportId ? `?id=${reportId}` : ""}`) });
  chrome.notifications.clear(notificationId);
});

// Tạo token lần lượt cho từng page; page lỗi ghi lại lý do để hiện cho người dùng.
async function generatePageTokens(userToken, pageIds) {
  const results = [];
  for (const id of pageIds) {
    try {
      results.push({ id, token: await pancake.generatePageToken(userToken, id) });
    } catch (e) {
      results.push({ id, token: "", error: e.message });
    }
  }
  // Nếu Pancake tạo xong mà không trả token trong phản hồi, đọc lại từ danh sách page.
  if (results.some((r) => !r.token && !r.error)) {
    const listed = new Map((await pancake.listPages(userToken)).map((p) => [p.id, p.pageAccessToken]));
    for (const r of results) {
      if (!r.token && !r.error) {
        r.token = listed.get(r.id) || "";
        if (!r.token) r.error = "Pancake không trả về token";
      }
    }
  }
  return results;
}

// ---------- Chạy tổng hợp ----------

async function startJob(options) {
  if (currentJob) return { started: false, reason: "Đang chạy tổng hợp, vui lòng đợi." };
  const settings = await getSettings();
  const pages = settings.pages.filter((p) => p.enabled && p.pageAccessToken);
  if (pages.length === 0) return { started: false, reason: "Chưa chọn page nào (hoặc page chưa có Page Token)." };

  // Gọi một API của extension định kỳ để Chrome không tắt service worker khi job còn chạy.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
  currentJob = runJob({ ...options, settings, pages })
    .catch(async (error) => {
      const message = error instanceof PancakeError || error instanceof SummarizeError ? error.message : `Lỗi không xác định: ${error.message}`;
      await setRunState({ running: false, progress: "", lastRun: { ok: false, at: Date.now(), error: message } });
      if (settings.notify) {
        chrome.notifications.create(`error-${Date.now()}`, {
          type: "basic",
          iconUrl: "icons/icon128.png",
          title: "Tổng hợp Pancake bị lỗi",
          message,
        });
      }
    })
    .finally(() => {
      clearInterval(keepAlive);
      currentJob = null;
    });
  return { started: true };
}

async function runJob({ sinceMs, untilMs, trigger, settings, pages }) {
  await setRunState({ running: true, startedAt: Date.now(), progress: "Bắt đầu đọc hội thoại..." });

  const since = Math.floor(sinceMs / 1000);
  const until = Math.floor(untilMs / 1000);
  const allowedTypes = new Set(settings.includeComments ? ["INBOX", "COMMENT"] : ["INBOX"]);
  const threads = [];
  const pageSummaries = [];
  const errors = [];
  let refCounter = 0;

  for (const page of pages) {
    try {
      await setProgress(`${page.name}: đang lấy danh sách hội thoại...`);
      const conversations = (
        await pancake.listConversations({
          pageId: page.id,
          pageAccessToken: page.pageAccessToken,
          since,
          until,
          maxConversations: Number(settings.maxConversationsPerPage) || 150,
          onProgress: (n) => setProgress(`${page.name}: đã thấy ${n} hội thoại...`),
        })
      ).filter((c) => allowedTypes.has(c.type || "INBOX"));

      let used = 0;
      for (let i = 0; i < conversations.length; i++) {
        const conv = conversations[i];
        if (i % 5 === 0) await setProgress(`${page.name}: đọc hội thoại ${i + 1}/${conversations.length}`);
        const messages = await pancake.getMessages({
          pageId: page.id,
          pageAccessToken: page.pageAccessToken,
          conversationId: conv.id,
        });
        const thread = buildThread({ ref: `H${refCounter + 1}`, page, conv, messages, sinceMs, nowMs: Date.now() });
        if (thread.customerMessageCount === 0) continue;
        refCounter++;
        threads.push(thread);
        used++;
      }
      pageSummaries.push({ id: page.id, name: page.name, conversations: used });
    } catch (error) {
      errors.push({ pageId: page.id, pageName: page.name, error: error.message });
      pageSummaries.push({ id: page.id, name: page.name, conversations: 0, error: error.message });
    }
  }

  if (errors.length === pages.length) {
    throw new PancakeError(`Không đọc được page nào: ${errors.map((e) => `${e.pageName} (${e.error})`).join("; ")}`);
  }

  // Giữ trong giới hạn dữ liệu gửi Claude; phần vượt được ghi rõ trong báo cáo.
  const exportOnly = !settings.claudeApiKey;
  const maxChars = exportOnly ? MAX_EXPORT_CHARS : MAX_INPUT_CHARS;
  let total = 0;
  const analyzed = [];
  for (const t of threads) {
    if (total + t.text.length > maxChars) break;
    total += t.text.length;
    analyzed.push(t);
  }
  const skipped = threads.length - analyzed.length;

  const stats = {
    conversations: threads.length,
    analyzed: analyzed.length,
    skipped,
    messages: analyzed.reduce((s, t) => s + t.messageCount, 0),
    customerMessages: analyzed.reduce((s, t) => s + t.customerMessageCount, 0),
  };
  const unanswered = threads
    .map((t) => t.unanswered)
    .filter(Boolean)
    .sort((a, b) => (b.waitingMinutes ?? 0) - (a.waitingMinutes ?? 0));
  const periodLabel = `${formatTime(sinceMs)} → ${formatTime(untilMs)}`;

  const reportId = String(Date.now());
  let ai = null;
  let model = null;
  let usage = null;
  let exportedFiles = [];
  if (exportOnly && analyzed.length > 0) {
    await setProgress(`Đang lưu ${analyzed.length} hội thoại ra file...`);
    exportedFiles = await exportForClaude({ reportId, analyzed, periodLabel, stats, unanswered, pageSummaries, errors, settings, untilMs });
  } else if (analyzed.length > 0) {
    await setProgress(`Claude đang phân tích ${analyzed.length} hội thoại...`);
    ({ report: ai, model, usage } = await summarizeThreads({
      apiKey: settings.claudeApiKey,
      threads: analyzed,
      periodLabel,
      businessContext: settings.businessContext,
      stats,
    }));
  }

  const report = {
    id: reportId,
    createdAt: Date.now(),
    sinceMs,
    untilMs,
    periodLabel,
    trigger,
    pages: pageSummaries,
    errors,
    stats,
    threads: threads.map(({ ref, pageId, pageName, conversationId, customer, type, tags, messageCount }) => ({
      ref,
      pageId,
      pageName,
      conversationId,
      customer,
      type,
      tags,
      messageCount,
    })),
    unanswered,
    ai,
    model,
    usage,
    exportOnly,
    exportedFiles,
  };

  const { reports = [] } = await chrome.storage.local.get("reports");
  await chrome.storage.local.set({ reports: [report, ...reports].slice(0, MAX_REPORTS) });
  await setRunState({
    running: false,
    progress: "",
    lastRun: { ok: true, at: Date.now(), reportId: report.id },
    ...(trigger === "schedule" ? { lastScheduledUntil: untilMs } : {}),
  });

  if (settings.notify && exportOnly) {
    const parts = [`${stats.conversations} hội thoại`];
    if (unanswered.length) parts.push(`${unanswered.length} chưa trả lời`);
    chrome.notifications.create(`report-${report.id}`, {
      type: "basic",
      iconUrl: "icons/icon128.png",
      title: "Đã lưu hội thoại Pancake",
      message: exportedFiles.length
        ? `${periodLabel}: ${parts.join(", ")}. Mở app Claude, gõ /tong-hop-pancake để tổng hợp.`
        : `${periodLabel}: không có hội thoại nào có tin nhắn của khách.`,
    });
  } else if (settings.notify) {
    const urgent = ai?.can_xu_ly_gap?.length || 0;
    const parts = [`${stats.conversations} hội thoại`];
    if (urgent) parts.push(`${urgent} cần xử lý gấp`);
    if (unanswered.length) parts.push(`${unanswered.length} chưa trả lời`);
    chrome.notifications.create(`report-${report.id}`, {
      type: "basic",
      iconUrl: "icons/icon128.png",
      title: "Đã có báo cáo Pancake",
      message: `${periodLabel}: ${parts.join(", ")}. Bấm để xem.`,
      priority: urgent ? 2 : 0,
    });
  }
  return report;
}


// ---------- Lưu hội thoại ra file cho Claude trong app đọc ----------

function fileStamp(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function utf8ToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function pancakeLink(pageId, conversationId) {
  return `https://pancake.vn/${encodeURIComponent(pageId)}?c_id=${encodeURIComponent(conversationId)}`;
}

async function exportForClaude({ reportId, analyzed, periodLabel, stats, unanswered, pageSummaries, errors, settings, untilMs }) {
  const header = [
    `Kỳ tổng hợp: ${periodLabel}`,
    `Mã lần chạy: ${reportId}`,
    settings.businessContext ? `Giới thiệu shop: ${settings.businessContext}` : null,
    `Thống kê: ${stats.conversations} hội thoại có khách nhắn, đưa vào file ${stats.analyzed}` +
      (stats.skipped ? ` (bỏ ${stats.skipped} hội thoại vì quá dài)` : "") +
      `, ${stats.customerMessages} tin nhắn của khách.`,
  ].filter(Boolean);

  const intro = [
    "# Hội thoại Pancake cần tổng hợp",
    ...header,
    "",
    "## Page đã đọc",
    ...pageSummaries.map((p) => `- ${p.name}: ${p.error ? `lỗi (${p.error})` : `${p.conversations} hội thoại`}`),
    ...(errors.length ? ["", `Có ${errors.length} page đọc lỗi, xem danh sách trên.`] : []),
    "",
    "## Khách nhắn chưa được trả lời",
    ...(unanswered.length
      ? unanswered.map(
          (u) =>
            `- ${u.ref} | ${u.pageName} | ${u.customer} | chờ ${u.waitingMinutes ?? "?"} phút | "${u.lastText}" | ${pancakeLink(u.pageId, u.conversationId)}`,
        )
      : ["(không có)"]),
    "",
    "## Link mở hội thoại trên Pancake",
    ...analyzed.map((t) => `- ${t.ref}: ${pancakeLink(t.pageId, t.conversationId)}`),
    "",
    "## Bản ghi hội thoại",
    "",
  ].join("\n");

  // Chia bản ghi thành nhiều phần, mỗi phần không quá EXPORT_PART_CHARS ký tự.
  const parts = [];
  let current = intro;
  for (const t of analyzed) {
    if (current.length + t.text.length > EXPORT_PART_CHARS && current !== intro) {
      parts.push(current);
      current = "";
    }
    current += `${t.text}\n\n`;
  }
  parts.push(current);

  const stamp = fileStamp(untilMs);
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const suffix = parts.length > 1 ? `_phan-${i + 1}-tren-${parts.length}` : "";
    const filename = `${EXPORT_DIR}/hoi-thoai_${stamp}${suffix}.md`;
    const body = i === 0 ? parts[i] : `# Hội thoại Pancake (phần ${i + 1}/${parts.length})\n${header.join("\n")}\n\n${parts[i]}`;
    await chrome.downloads.download({
      url: `data:text/markdown;charset=utf-8;base64,${utf8ToBase64(body)}`,
      filename,
      conflictAction: "uniquify",
      saveAs: false,
    });
    files.push(filename);
  }
  return files;
}
