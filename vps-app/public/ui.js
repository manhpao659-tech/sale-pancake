// Tiện ích dựng giao diện (chép từ extension/ui.js).
// Luôn dựng DOM bằng textContent: nội dung tin nhắn của khách không bao giờ được chèn dạng HTML.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") el.className = value;
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
    else if (key === "style" && typeof value === "object") Object.assign(el.style, value);
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

// Ngày giờ ghi thống nhất dạng "28/10 19:54" (giờ của máy đang xem).
export function fmtDateTime(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  const two = (n) => String(n).padStart(2, "0");
  return `${two(d.getDate())}/${two(d.getMonth() + 1)} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function fmtWaiting(minutes) {
  if (minutes === null || minutes === undefined) return "";
  if (minutes < 60) return `${minutes} phút`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ ${minutes % 60 ? `${minutes % 60} phút` : ""}`.trim();
  return `${Math.floor(hours / 24)} ngày ${hours % 24 ? `${hours % 24} giờ` : ""}`.trim();
}

// Mở đúng hội thoại trên giao diện web Pancake.
export function pancakeLink(pageId, conversationId) {
  return `https://pancake.vn/${encodeURIComponent(pageId)}?c_id=${encodeURIComponent(conversationId)}`;
}
