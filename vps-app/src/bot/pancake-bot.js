// Gửi tin qua API Pancake cho bot (tài liệu: https://developer.pancake.biz/openapi/openapi.yaml):
// - Mỗi page một hàng đợi riêng, cách nhau ≥ 220 ms (Pancake giới hạn 5 lệnh/giây/page; tính cả lệnh tải ảnh).
// - 429 / 5xx → đợi rồi thử lại; HTTP 200 nhưng success: false → báo lỗi (vd invalid_upload_fb_attachments_result).
// - Ảnh: tải lên lấy content_id MỖI LẦN gửi (content_id chỉ sống một thời gian), gửi album tối đa 30 ảnh / tin.
// Token page truyền qua query (?page_access_token=), Pancake không dùng header Authorization.

const API = "https://pages.fm/api/public_api/v1";
const API2 = "https://pages.fm/api/public_api/v2";   // danh sách hội thoại (có ad_ids, inserted_at, message_count)
const KHOANG_MS = 220;
const THU_LAI = 4;
const SONG_SONG = 3;   // mỗi page tối đa 3 lệnh đang chờ cùng lúc (vẫn cách nhau ≥ 220 ms lúc bắt đầu) — 1 lệnh treo không chặn cả page
const ngu = (ms) => new Promise((r) => setTimeout(r, ms));

export class PancakeBotError extends Error {
  constructor(message, { status, code } = {}) { super(message); this.name = "PancakeBotError"; this.status = status; this.code = code; }
}

// goc: đổi địa chỉ Pancake khi chạy thử với Pancake giả (biến PANCAKE_BOT_GOC, vd http://127.0.0.1:9999 → <goc>/v1, <goc>/v2)
export function createPancakeBot({ fetchImpl = fetch, khoangMs = KHOANG_MS, goc = process.env.PANCAKE_BOT_GOC || "" } = {}) {
  const v1 = goc ? `${goc.replace(/\/+$/, "")}/v1` : API, v2Goc = goc ? `${goc.replace(/\/+$/, "")}/v2` : API2;
  const hang = new Map();   // page_id → { moc: Promise (lượt bắt đầu), luc: lần bắt đầu cuối, dang: số lệnh đang chờ, cho: [] }
  function xepHang(pageId, viec) {
    const h = hang.get(pageId) || { moc: Promise.resolve(), luc: 0, dang: 0, cho: [] };
    hang.set(pageId, h);
    const toiLuot = h.moc.then(async () => {
      while (h.dang >= SONG_SONG) await new Promise((r) => h.cho.push(r));
      const cho = h.luc + khoangMs - Date.now();
      if (cho > 0) await ngu(cho);
      h.luc = Date.now();
      h.dang++;
    });
    h.moc = toiLuot;
    return toiLuot.then(() => viec()).finally(() => { h.dang--; h.cho.shift()?.(); });
  }
  // Thử lại: 429 luôn thử lại (Pancake chưa nhận lệnh); 5xx chỉ thử lại khi lệnh không gây trùng (đọc, tải ảnh) —
  // lệnh NHẮN TIN bị 502/504 có thể đã sang Facebook, gửi lại là khách nhận 2 lần.
  async function goi(pageId, method, duong, token, { json, form, v2, thuLai5xx = method === "GET" } = {}) {
    const url = `${v2 ? v2Goc : v1}/pages/${encodeURIComponent(pageId)}${duong}${duong.includes("?") ? "&" : "?"}page_access_token=${encodeURIComponent(token)}`;
    for (let lan = 0; ; lan++) {
      const res = await xepHang(pageId, () => fetchImpl(url, {
        method,
        ...(json ? { headers: { "content-type": "application/json" }, body: JSON.stringify(json) } : {}),
        ...(form ? { body: form } : {}),
        signal: AbortSignal.timeout(30000),
      }));
      if ((res.status === 429 || (res.status >= 500 && thuLai5xx)) && lan < THU_LAI) { await ngu(800 * 2 ** lan); continue; }
      if (res.status === 401 || res.status === 403) throw new PancakeBotError("Token page Pancake không hợp lệ hoặc hết hạn", { status: res.status });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new PancakeBotError(`Pancake trả lỗi HTTP ${res.status}`, { status: res.status });
      if (data && data.success === false) throw new PancakeBotError(data.message || `Pancake báo lỗi (${data.message_code || data.error_code || "?"})`, { status: res.status, code: data.message_code || data.error_code });
      return data;
    }
  }
  const tinDi = (pageId, convId, token, body) => goi(pageId, "POST", `/conversations/${encodeURIComponent(convId)}/messages`, token, { json: body });
  return {
    // Tin chữ → id tin Pancake (để nhận ra tin của bot khi webhook gửi lại)
    async guiChu(pageId, convId, token, chu) {
      const r = await tinDi(pageId, convId, token, { action: "reply_inbox", message: String(chu) });
      return r.id || r.message?.id || null;
    },
    // Tải 1 ảnh lên Pancake → content_id
    async taiAnh(pageId, token, { buf, loai, ten }) {
      const form = new FormData();
      form.append("file", new Blob([buf], { type: loai || "image/jpeg" }), ten || "anh.jpg");
      const r = await goi(pageId, "POST", "/upload_contents", token, { form, thuLai5xx: true });
      const id = r.id || r.data?.id || r.content_id;
      if (!id) throw new PancakeBotError("Pancake không trả content_id khi tải ảnh");
      return id;
    },
    // Album ảnh (content_id vừa tải) → id tin
    async guiAnh(pageId, convId, token, contentIds) {
      const r = await tinDi(pageId, convId, token, { action: "reply_inbox", content_ids: contentIds.slice(0, 30) });
      return r.id || r.message?.id || null;
    },
    // Bình luận: trả lời công khai / nhắn riêng 1 tin (trong 7 ngày từ bình luận)
    traLoiBinhLuan: (pageId, convId, token, { message_id, message }) => tinDi(pageId, convId, token, { action: "reply_comment", message_id, message }),
    nhanRieng: (pageId, convId, token, { post_id, message_id, from_id, message }) => tinDi(pageId, convId, token, { action: "private_replies", post_id, message_id, from_id, message }),
    async dsThe(pageId, token) {
      const r = await goi(pageId, "GET", "/tags", token);
      return (r.tags || r.data || []).map((t) => ({ id: String(t.id), ten: String(t.text ?? t.name ?? "") }));
    },
    ganThe: (pageId, convId, token, tagId) => goi(pageId, "POST", `/conversations/${encodeURIComponent(convId)}/tags`, token, { json: { action: "add", tag_id: String(tagId) } }),
    // 60 hội thoại cập nhật gần nhất (để biết khách mới / từ quảng cáo nào — webhook không kèm ad_ids)
    async hoiThoaiGan(pageId, token, { sau } = {}) {
      const r = await goi(pageId, "GET", `/conversations?order_by=updated_at&fields=id,type,ad_ids,inserted_at,updated_at,message_count,from,post_id,last_sent_by${sau ? `&last_conversation_id=${encodeURIComponent(sau)}` : ""}`, token, { v2: true });
      return (r.conversations || r.data || []).map((c) => ({
        id: String(c.id), ad_ids: (Array.isArray(c.ad_ids) ? c.ad_ids : []).map((a) => String(a?.ad_id ?? a?.id ?? a)).filter(Boolean),
        inserted_at: c.inserted_at || null, updated_at: c.updated_at || null, message_count: Number(c.message_count) || 0,
        type: c.type || "INBOX", from: c.from || null, post_id: c.post_id || null, last_sent_by: c.last_sent_by || null,
      }));
    },
    // 30 tin gần nhất của 1 cuộc chat (Pancake trả mới → cũ)
    async tinHoiThoai(pageId, token, convId) {
      const r = await goi(pageId, "GET", `/conversations/${encodeURIComponent(convId)}/messages`, token);
      return Array.isArray(r.messages) ? r.messages : [];
    },
    // Tên quảng cáo theo ad_id (tối đa 20 / lần) → { <ad_id>: { ten, chien_dich } }; ad chưa có dữ liệu thì không có tên
    async tenQuangCao(pageId, token, adIds) {
      const ds = [...new Set(adIds.map(String))].slice(0, 20);
      if (!ds.length) return {};
      const r = await goi(pageId, "GET", `/ads?ad_ids=${encodeURIComponent(ds.join(","))}`, token);
      return Object.fromEntries((r.data || []).filter((a) => a?.id && a.name).map((a) => [String(a.id), { ten: String(a.name).slice(0, 200), chien_dich: a.campaign_name ? String(a.campaign_name).slice(0, 200) : "" }]));
    },
    danhDau: (pageId, convId, token, daDoc) => goi(pageId, "POST", `/conversations/${encodeURIComponent(convId)}/${daDoc ? "read" : "unread"}`, token, { json: {} }),
  };
}
