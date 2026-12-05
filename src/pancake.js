// Gọi API Pancake theo tài liệu chính thức: https://developer.pancake.biz/openapi/openapi.yaml
// Token luôn truyền qua query string (Pancake không dùng header Authorization).

const USER_API = "https://pages.fm/api/v1";
const PAGE_API_V1 = "https://pages.fm/api/public_api/v1";
const PAGE_API_V2 = "https://pages.fm/api/public_api/v2";

// Pancake giới hạn 5 request/giây cho mỗi page -> giữ khoảng cách 250ms giữa các lần gọi.
const MIN_GAP_MS = 250;
const MAX_RETRIES = 4;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class PancakeError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = "PancakeError";
    this.status = status;
    this.code = code;
  }
}

export function createPancakeClient({ fetchImpl = fetch } = {}) {
  let lastCallAt = 0;

  async function call(url, init = {}) {
    for (let attempt = 0; ; attempt++) {
      const wait = lastCallAt + MIN_GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      lastCallAt = Date.now();

      const res = await fetchImpl(url, init);
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= MAX_RETRIES) {
          throw new PancakeError(`Pancake trả lỗi ${res.status} sau ${MAX_RETRIES} lần thử lại`, { status: res.status });
        }
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new PancakeError("Token Pancake không hợp lệ hoặc đã hết hạn", { status: res.status });
      }
      if (!res.ok) {
        throw new PancakeError(`Pancake trả lỗi HTTP ${res.status}`, { status: res.status });
      }
      const data = await res.json();
      // Một số lỗi Pancake trả về HTTP 200 kèm success: false.
      if (data && data.success === false) {
        throw new PancakeError(data.message || `Pancake báo lỗi (mã ${data.error_code ?? "?"})`, {
          status: res.status,
          code: data.error_code,
        });
      }
      return data;
    }
  }

  // Danh sách page mà tài khoản quản lý, kèm page_access_token nếu tài khoản là admin page.
  async function listPages(userAccessToken) {
    const params = new URLSearchParams({
      access_token: userAccessToken,
      fields: "activated{id,name,platform,settings{page_access_token}}",
    });
    const data = await call(`${USER_API}/pages?${params}`);
    const groups = data.categorized || data.pages || {};
    const activated = Array.isArray(groups) ? groups : groups.activated || [];
    return activated.map((p) => ({
      id: String(p.id),
      name: p.name || String(p.id),
      platform: p.platform || "",
      pageAccessToken: p.settings?.page_access_token || "",
    }));
  }

  // Tạo Page Access Token cho page chưa có token. Chỉ admin page mới tạo được.
  // Pancake sẽ thay token cũ nếu đã có, nên chỉ gọi cho page mà listPages trả về token rỗng.
  async function generatePageToken(userAccessToken, pageId) {
    const params = new URLSearchParams({ access_token: userAccessToken, page_id: pageId });
    const url = `${USER_API}/pages/${encodeURIComponent(pageId)}/generate_page_access_token?${params}`;
    try {
      const data = await call(url, { method: "POST" });
      return findPageToken(data);
    } catch (e) {
      if (e instanceof PancakeError && e.status === 403) {
        throw new PancakeError("Tài khoản không phải quản trị viên page này", { status: 403 });
      }
      throw e;
    }
  }

  // Lấy các hội thoại có hoạt động trong khoảng [since, until] (giây, UTC).
  // API trả 60 hội thoại/lần, mới nhất trước; phân trang bằng last_conversation_id.
  async function listConversations({ pageId, pageAccessToken, since, until, maxConversations, onProgress }) {
    const result = [];
    let lastId = null;
    while (result.length < maxConversations) {
      const params = new URLSearchParams({
        page_access_token: pageAccessToken,
        since: String(since),
        until: String(until),
        order_by: "updated_at",
      });
      if (lastId) params.set("last_conversation_id", lastId);
      const data = await call(`${PAGE_API_V2}/pages/${encodeURIComponent(pageId)}/conversations?${params}`);
      const batch = data.conversations || [];
      if (batch.length === 0) break;

      let reachedOlder = false;
      for (const conv of batch) {
        const updated = parsePancakeTime(conv.updated_at);
        if (updated !== null && updated < since * 1000) {
          reachedOlder = true;
          continue;
        }
        result.push(conv);
        if (result.length >= maxConversations) break;
      }
      onProgress?.(result.length);
      if (reachedOlder || batch.length < 60) break;
      const nextId = batch[batch.length - 1].id;
      if (!nextId || nextId === lastId) break;
      lastId = nextId;
    }
    return result;
  }

  // 30 tin nhắn gần nhất của một hội thoại (API trả từ mới đến cũ).
  async function getMessages({ pageId, pageAccessToken, conversationId }) {
    const params = new URLSearchParams({ page_access_token: pageAccessToken });
    const url = `${PAGE_API_V1}/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(conversationId)}/messages?${params}`;
    const data = await call(url);
    return data.messages || [];
  }

  // Thống kê của page trong [since, until] (giây, UTC): mess mới, số điện thoại... Pancake trả theo từng giờ, cộng lại.
  async function getPageStats({ pageId, pageAccessToken, since, until }) {
    const params = new URLSearchParams({ page_access_token: pageAccessToken, since: String(since), until: String(until) });
    const data = await call(`${PAGE_API_V1}/pages/${encodeURIComponent(pageId)}/statistics/pages?${params}`);
    const rows = Array.isArray(data.data) ? data.data : [];
    const sum = (key) => rows.reduce((total, row) => total + (Number(row[key]) || 0), 0);
    return {
      newInbox: sum("new_inbox_count"),
      customerInbox: sum("customer_inbox_count"),
      newCustomers: sum("new_customer_count"),
      phones: sum("phone_number_count"),
      uniquePhones: sum("uniq_phone_number_count"),
      oldInteractive: sum("inbox_interactive_count"),   // khách CŨ quay lại nhắn tin (hội thoại cũ có tương tác) — mẫu số tỷ lệ "mới + cũ"
    };
  }

  // Thống kê từng nhân viên (sale). Pancake hiểu date_range theo giờ địa phương của page (mặc định UTC+7).
  async function getStaffStats({ pageId, pageAccessToken, sinceMs, untilMs, tzOffsetHours = 7 }) {
    const pad = (n) => String(n).padStart(2, "0");
    const local = (ms) => {
      const d = new Date(ms + tzOffsetHours * 3600 * 1000);
      return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
    };
    const params = new URLSearchParams({ page_access_token: pageAccessToken, date_range: `${local(sinceMs)} - ${local(untilMs - 1000)}` });
    const data = await call(`${PAGE_API_V1}/pages/${encodeURIComponent(pageId)}/statistics/users?${params}`);
    return Object.values(data.data?.users || {})
      .map((u) => ({
        name: String(u.user_name || "").normalize("NFC").trim() || "Không rõ tên",
        uniqueInbox: Number(u.unique_inbox_count) || 0,
        inbox: Number(u.inbox_count) || 0,
        phones: Number(u.phone_number_count) || 0,
        avgResponseSec: Math.round((Number(u.average_response_time) || 0) / 1000),
      }))
      .filter((u) => u.uniqueInbox > 0 || u.phones > 0)
      .sort((a, b) => b.uniqueInbox - a.uniqueInbox);
  }

  return { listPages, generatePageToken, listConversations, getMessages, getPageStats, getStaffStats };
}

// Tài liệu không mô tả cấu trúc phản hồi khi tạo token -> tìm khoá page_access_token ở bất kỳ tầng nào.
function findPageToken(data, depth = 0) {
  if (!data || typeof data !== "object" || depth > 4) return "";
  if (typeof data.page_access_token === "string" && data.page_access_token) return data.page_access_token;
  for (const value of Object.values(data)) {
    const found = findPageToken(value, depth + 1);
    if (found) return found;
  }
  return "";
}

// Thời gian Pancake trả về là ISO không kèm múi giờ, quy ước UTC+0.
// Có nơi trả giờ dạng số (giây hoặc mili giây) → đọc được cả kiểu đó.
export function parsePancakeTime(value) {
  if (!value) return null;
  if (typeof value === "number" || /^\d+(\.\d+)?$/.test(String(value))) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.round(n < 1e12 ? n * 1000 : n) : null;
  }
  const s = String(value);
  const hasZone = /[zZ]|[+-]\d\d:?\d\d$/.test(s);
  const ms = Date.parse(hasZone ? s : `${s}Z`);
  return Number.isNaN(ms) ? null : ms;
}
