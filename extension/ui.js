// Tiện ích dùng chung cho popup, trang cài đặt và trang báo cáo.
// Luôn dựng DOM bằng textContent: nội dung tin nhắn của khách không bao giờ được chèn dạng HTML.

export const ALARM_NAME = "pancake-auto";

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

const dateTimeFmt = new Intl.DateTimeFormat("vi-VN", {
  hour: "2-digit",
  minute: "2-digit",
  day: "2-digit",
  month: "2-digit",
  hour12: false,
});

export function fmtDateTime(ms) {
  return ms ? dateTimeFmt.format(new Date(ms)) : "";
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
