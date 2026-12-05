// Giao diện app: đăng nhập, trang tổng hợp tất cả page, trang chi tiết từng page, trang cài đặt.
// Mọi nội dung tin nhắn đều chèn bằng textContent (qua h()), không bao giờ dạng HTML.

import { h, fmtDateTime, fmtWaiting, pancakeLink } from "./ui.js";
import { taoBoThu } from "./bot-thu.js";

const app = document.getElementById("app");
const LEVEL_LABEL = { cao: "Cao", trung_binh: "Trung bình", thap: "Thấp" };
const RANGE_LABEL = { today: "hôm nay", yesterday: "hôm qua (chốt)" };

function trashIcon() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: 18, height: 18, fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) {
    svg.setAttribute(k, v);
  }
  for (const d of ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
let pollTimer = null;

// ---------- Gọi API ----------

class AuthError extends Error {}

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (res.status === 401 && path !== "/api/login") throw new AuthError();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Lỗi ${res.status}`);
  return data;
}

// ---------- Khung trang ----------

function render(...children) {
  app.replaceChildren(...children.flat().filter(Boolean));
  watchDateHead();
}

// Hàng chọn ngày (trang Báo cáo) / tên page (trang chi tiết page, .dau-trang) dính trên cùng khi cuộn; thanh chỉ số
// (.sticky-head) dính ngay bên dưới nó → báo chiều cao hàng đầu cho CSS (--date-head-h), đổi theo khi hàng xuống dòng.
// Chiều cao thanh chỉ số (--sticky-head-h): dòng tiêu đề cột của bảng dài dính ngay bên dưới, khung bảng vừa phần màn còn lại.
const dateHeadObs = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => setDateHeadH()) : null;
function setDateHeadH() {
  const el = document.querySelector(".date-head, .dau-trang");
  const bar = document.querySelector(".sticky-head");
  document.documentElement.style.setProperty("--date-head-h", el ? `${el.offsetHeight}px` : "0px");
  document.documentElement.style.setProperty("--sticky-head-h", bar ? `${bar.offsetHeight}px` : "0px");
}
function watchDateHead() {
  dateHeadObs?.disconnect();
  for (const el of document.querySelectorAll(".date-head, .dau-trang, .sticky-head")) dateHeadObs?.observe(el);
  setDateHeadH();
}

// APP TỔNG: đang nằm trong khung của app tổng → đăng xuất ở khung bên ngoài, ẩn nút ở đây.
const IN_PORTAL = (() => { try { return window.self !== window.top; } catch { return true; } })();
// Quyền từng mục của phiên (APP TỔNG phân quyền từng mục SALE): { bao_cao, chay_bao_cao, page, cai_dat } = "none" | "view" | "edit".
// Vào bằng mật khẩu chung / vé cũ → máy chủ cho mọi mục cùng quyền cả mảng. null = chưa hỏi máy chủ.
const SECTIONS = ["bao_cao", "chay_bao_cao", "page", "cai_dat"];
let PERMS = null;
const canSee = (sec) => PERMS?.[sec] === "view" || PERMS?.[sec] === "edit";
const canEdit = (sec) => PERMS?.[sec] === "edit";
// Màn → mục: Báo cáo luôn mở được (không có quyền xem báo cáo thì màn tự báo), Page / Cài đặt cần quyền xem mục đó.
const VIEW_SEC = { pages: "page", settings: "cai_dat", kichban: "page", caidatbot: "page" };
const canOpen = (view) => !VIEW_SEC[view] || canSee(VIEW_SEC[view]);
// Nhúng trong app chung (nằm trong khung + máy chủ chạy chế độ APP TỔNG): menu chính của app chung
// thay thanh trên (logo + Báo cáo / Page / Cài đặt) → bỏ hẳn thanh trên, nội dung choán hết khung.
let EMBEDDED = false;

// Khung gửi "mở trang X" → chuyển; app báo lại trang đang xem (chỉ tên trang).
const VIEW_HASH = { home: "#/", pages: "#/pages", settings: "#/settings", kichban: "#/kich-ban", caidatbot: "#/cai-dat-bot" };
let currentView = "";
const viewOf = (pathPart) => {
  const view = pathPart === "/settings" ? "settings" : pathPart === "/pages" ? "pages" : pathPart === "/kich-ban" ? "kichban" : pathPart === "/cai-dat-bot" ? "caidatbot" : "home";
  return canOpen(view) ? view : "home";
};
function baoKhung(view, force) {
  if (!EMBEDDED || !view || (view === currentView && !force)) return;
  currentView = view;
  window.parent.postMessage({ type: "app-tong:view", view }, "*");
}
window.addEventListener("message", (e) => {
  if (!EMBEDDED || e.source !== window.parent || e.data?.type !== "app-tong:nav") return;
  const view = String(e.data.view || "");
  // trang không có / không được xem (không có quyền mục Page / Cài đặt) → báo lại trang đang ở
  if (!Object.hasOwn(VIEW_HASH, view) || !canOpen(view)) return baoKhung(currentView, true);
  const [pathPart, query = ""] = location.hash.replace(/^#/, "").split("?");
  if (view === viewOf(pathPart) && !pathPart.startsWith("/page/")) return baoKhung(view, true);
  // đang ở chi tiết 1 page → về đúng báo cáo đang xem
  const r = new URLSearchParams(query).get("r");
  location.hash = view === "home" && r ? `#/?r=${encodeURIComponent(r)}` : VIEW_HASH[view];
});

function topbar(active) {
  if (EMBEDDED) return null;
  const link = (href, label, key) => h("a", { href, class: active === key ? "active" : null }, label);
  return h(
    "header",
    { class: "topbar" },
    h("div", { class: "brand" }, h("img", { src: "icon.png", alt: "" }), h("span", { class: "brand-name" }, "Trợ lý Pancake")),
    h("span", { class: "spacer" }),
    h(
      "nav",
      {},
      link("#/", "Báo cáo", "home"),
      canOpen("pages") ? link("#/pages", "Page", "pages") : null,
      canOpen("kichban") ? link("#/kich-ban", "Kịch bản bot", "kichban") : null,
      canOpen("caidatbot") ? link("#/cai-dat-bot", "Cài đặt bot", "caidatbot") : null,
      canOpen("settings") ? link("#/settings", "Cài đặt", "settings") : null,
      SECTIONS.some(canEdit) ? null : h("span", { class: "badge", title: "Được cấp quyền xem từ APP TỔNG" }, "Chỉ xem"),
    ),
    IN_PORTAL ? null : h(
      "button",
      {
        class: "link",
        onclick: async () => {
          await api("/api/logout", {});
          showLogin();
        },
      },
      "Đăng xuất",
    ),
  );
}

function section(title, count, ...body) {
  return h("section", { class: "card" }, h("h2", {}, title, count !== null ? h("span", { class: "count" }, `(${count})`) : null), ...body);
}

// Khối kiểu bảng điều khiển APP TỔNG (portal BangDieuKhien.jsx Khoi): tiêu đề IN HOA bên trái, số đếm / nút nhỏ bên phải.
const khoiDau = (title, right = null) => h("div", { class: "khoi-dau" }, h("h2", {}, title), right);
const dem = (n, tone = "") => h("span", { class: `dem ${tone}` }, n);

// Ô số kiểu bảng điều khiển APP TỔNG (portal BangDieuKhien.jsx Kpi): ô vuông biểu tượng màu + nhãn IN HOA + số to + dòng phụ.
// Điện thoại: ô biểu tượng to ẩn, biểu tượng nhỏ nằm cạnh nhãn, số + dòng phụ chung 1 hàng (thanh dính 2 cột vẫn thấp).
// tone: alert = nền đỏ nhạt + số đỏ (Cần gọi gấp > 0), warn = số cam; noi = ô nổi bật nền nhạt cùng màu biểu tượng.
function kpi(label, value, { tone = "", sub = "", icon = "chart", color = "#2563eb", noi = false } = {}) {
  const el = h(
    "div",
    { class: `card kpi ${tone}${noi ? " noi" : ""}` },
    h("span", { class: "kpi-ic" }, ic(icon, 20)),
    h(
      "div",
      { class: "kpi-txt" },
      h("div", { class: "kpi-ten" }, h("span", { class: "kpi-ic-m" }, ic(icon, 12)), h("span", {}, label)),
      h("div", { class: "kpi-so" }, h("div", { class: "num" }, value), h("span", { class: "kpi-sub" }, sub)),
    ),
  );
  el.style.setProperty("--kc", color);
  return el;
}

// Thanh chỉ số cố định trên đầu khi cuộn (cùng thứ tự ở trang Báo cáo và trang page).
// Cần gọi gấp = mọi khách chưa bấm "Đã xử lý" (mới + đã báo nhóm); có khách đã báo thì ghi nhỏ số khách mới.
// ht = tỷ lệ theo hội thoại (báo cáo từ 20/11: hội thoại có số / hội thoại khách nhắn — cùng 1 tập, như tin Telegram + cột từng page).
// Báo cáo cũ chưa có ht → giữ cách cũ (số / mess Pancake). convSub = dòng phụ ô Hội thoại (trang Báo cáo: số page có tin).
function kpiBar({ conversations, phones, inbox, ht = null, urgent, urgentNew = urgent, unanswered, convSub = "" }) {
  const urgentCard = kpi("Cần gọi gấp", urgent, { tone: urgent ? "alert" : "", sub: urgent > urgentNew ? `${urgentNew} mới` : "", icon: "alert", color: "#ef4444" });
  urgentCard.dataset.kpi = "urgent";
  const rate = { icon: "phone", color: "#8b5cf6", noi: true };
  return h(
    "div",
    { class: "kpis" },
    kpi("Hội thoại", conversations, { sub: convSub, icon: "msg", color: "#2563eb" }),
    ht && ht.khach
      ? kpi("Tỷ lệ xin số", pct(ht.coSo, ht.khach), { ...rate, sub: `${ht.coSo}/${ht.khach}${ht.moi ? ` · khách mới ${pct(ht.moiCoSo, ht.moi)}` : ""}` })
      : kpi("Số / mess", inbox ? pct(phones, inbox) : "—", { ...rate, sub: inbox ? `${phones}/${inbox}` : "chưa có số liệu" }),
    urgentCard,
    kpi("Chưa trả lời", unanswered, { tone: unanswered ? "warn" : "", icon: "clock", color: "#f59e0b" }),
  );
}
// Bấm "Đã xử lý" / bỏ đánh dấu → mọi số khách cần gọi trên trang đổi theo ngay: ô "Cần gọi gấp" (+ số khách mới),
// cột "Cần gấp" của bảng page, số đếm khung "Khách cần gọi ngay", nút nhảy "Gấp (N)" ở trang chi tiết.
function syncUrgentCounts(pages) {
  const pending = pages.reduce((n, p) => n + pendingCount(p), 0);
  const fresh = pages.reduce((n, p) => n + freshCount(p), 0);
  for (const el of document.querySelectorAll('[data-kpi="urgent"]')) {
    el.classList.toggle("alert", pending > 0);
    el.querySelector(".num").textContent = pending;
    const sub = el.querySelector(".kpi-sub");
    if (sub) sub.textContent = pending > fresh ? `${fresh} mới` : "";
  }
  for (const p of pages) {
    for (const el of document.querySelectorAll(`[data-urgent-page="${CSS.escape(p.id)}"]`)) {
      el.textContent = pendingCount(p);
      el.classList.toggle("zero", !pendingCount(p));
    }
  }
  for (const el of document.querySelectorAll('[data-jump="urgent"]')) el.textContent = `Gấp (${pending})`;
}

function scoreTone(score) {
  return score >= 8 ? "ok" : score >= 5 ? "warn" : "danger";
}

function fmtMinutes(minutes) {
  if (minutes === null || minutes === undefined) return "—";
  return minutes < 1 ? "dưới 1 phút" : fmtWaiting(minutes);
}

function replyTimeText(minutes) {
  if (minutes === null || minutes === undefined) return "";
  return minutes < 1 ? "trả lời trong vòng 1 phút" : `trả lời sau khoảng ${fmtWaiting(minutes)}`;
}

// Câu trả lời mẫu Claude viết dạng "câu gửi khách (bản dịch tiếng Việt)": tách ra để chỉ sao chép phần gửi khách.
function splitReply(text) {
  const s = String(text || "").trim();
  const m = /^([\s\S]*?\S)\s*\(([^()]+)\)\s*$/.exec(s);
  if (m && /[\u0400-\u04FF]/.test(m[1]) && /[A-Za-zÀ-ỹ]/.test(m[2])) return { reply: m[1], gloss: m[2] };
  return { reply: s, gloss: "" };
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Trình duyệt chặn clipboard (ví dụ trang không chạy HTTPS): chép bằng ô chữ ẩn.
    const area = h("textarea", { readonly: true, style: { position: "fixed", top: "0", opacity: "0" } }, text);
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {}
    area.remove();
    return ok;
  }
}

function replyBlock(label, text) {
  const { reply, gloss } = splitReply(text);
  const status = h("span", { class: "small muted", role: "status" }, "");
  const copy = h(
    "button",
    {
      class: "link small",
      onclick: async () => {
        const ok = await copyText(reply);
        status.textContent = ok ? "Đã sao chép, dán vào Pancake để gửi khách." : "Không sao chép được, hãy bôi đen câu trên để chép.";
        setTimeout(() => (status.textContent = ""), 4000);
      },
    },
    "Sao chép câu gửi khách",
  );
  return h(
    "div",
    { class: "reply" },
    label ? h("span", { class: "label" }, `${label} `) : null,
    h("span", {}, reply),
    gloss ? h("span", { class: "gloss" }, `Nghĩa: ${gloss}`) : null,
    h("div", { class: "reply-actions" }, copy, status),
  );
}

function showNotice(el, text, kind) {
  el.hidden = !text;
  el.className = `small notice ${kind}`;
  el.textContent = text;
}

const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

// Tỷ lệ số điện thoại / mess của page và từng sale (thống kê chính thức của Pancake).
function renderLeads(page) {
  const l = page.leads;
  const ht = page.phoneSources && page.phoneSources.khach != null ? page.phoneSources : null;   // tỷ lệ theo hội thoại (báo cáo từ 20/11)
  if (!l) return page.leadsError ? notice(page.leadsError, "warn") : null;
  const sales = page.sales || [];
  const bySales = sales.reduce((sum, u) => sum + u.phones, 0);
  return section(
    "Tỷ lệ số / mess",
    null,
    h(
      "div",
      { class: "row", style: { gap: "18px" } },
      h("div", {}, h("div", { class: "small muted" }, "Mess mới"), h("div", { style: { fontSize: "22px", fontWeight: 700 } }, l.newInbox)),
      h("div", {}, h("div", { class: "small muted" }, "Số điện thoại"), h("div", { style: { fontSize: "22px", fontWeight: 700 } }, l.uniquePhones)),
      h("div", {}, h("div", { class: "small muted" }, "Tỷ lệ khách mới"), h("div", { style: { fontSize: "22px", fontWeight: 700 } }, ht ? pct(ht.moiCoSo, ht.moi) : pct(l.uniqueNew ?? l.uniquePhones, l.newInbox))),
      h("div", {}, h("div", { class: "small muted" }, "Khách cũ quay lại nhắn"), h("div", { style: { fontSize: "22px", fontWeight: 700 } }, l.oldInteractive ?? "—")),
      h("div", {}, h("div", { class: "small muted" }, "Tỷ lệ cả mới + cũ"), h("div", { style: { fontSize: "22px", fontWeight: 700 } }, ht ? pct(ht.coSo, ht.khach) : l.oldInteractive == null ? "—" : pct(l.uniquePhones, l.newInbox + l.oldInteractive))),
    ),
    sales.length
      ? h(
          "div",
          { class: "table-wrap", style: { marginTop: "12px" } },
          h(
            "table",
            {},
            h("thead", {}, h("tr", {}, h("th", {}, "Sale"), h("th", {}, "Mess"), h("th", {}, "Số"), h("th", {}, "Tỷ lệ"), h("th", {}, "Phản hồi"))),
            h(
              "tbody",
              {},
              ...sales.map((u) =>
                h(
                  "tr",
                  {},
                  h("td", { style: { fontWeight: 600 } }, u.name),
                  h("td", { class: "num" }, u.uniqueInbox),
                  h("td", { class: "num" }, u.phones),
                  h("td", { class: "num", style: { fontWeight: 700 } }, pct(u.phones, u.uniqueInbox)),
                  h("td", { class: "num" }, u.avgResponseSec < 60 ? `${u.avgResponseSec} giây` : `${Math.round(u.avgResponseSec / 60)} phút`),
                ),
              ),
              l.uniquePhones > bySales ? h("tr", {}, h("td", { class: "muted" }, "Bot / khách tự để lại"), h("td", {}, ""), h("td", { class: "num" }, l.uniquePhones - bySales), h("td", {}, ""), h("td", {}, "")) : null,
            ),
          ),
        )
      : null,
    h("p", { class: "small muted", style: { marginTop: "8px" } }, "Số liệu lấy từ thống kê của Pancake trong cùng kỳ báo cáo. Mess của sale là số hội thoại sale đó đã trả lời; phản hồi là thời gian trả lời trung bình."),
  );
}

function notice(text, kind = "info") {
  return h("p", { class: `notice ${kind}` }, text);
}

// ---------- Đăng nhập ----------

function showLogin(message) {
  PERMS = null;
  currentView = "";
  clearTimeout(pollTimer);
  app.classList.remove("bdk");
  const input = h("input", { type: "password", placeholder: "Mật khẩu", autocomplete: "current-password", "aria-label": "Mật khẩu" });
  const msg = h("p", { class: "small notice error", hidden: !message }, message || "");
  const form = h(
    "form",
    {
      class: "card stack login",
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api("/api/login", { password: input.value });
          route();
        } catch (err) {
          msg.hidden = false;
          msg.textContent = err.message;
        }
      },
    },
    h("div", { class: "brand" }, h("img", { src: "icon.png", alt: "" }), h("h1", {}, "Trợ lý Pancake")),
    input,
    msg,
    h("button", { class: "primary", type: "submit" }, "Đăng nhập"),
  );
  render(form);
  input.focus();
}

// ---------- Trang tổng hợp ----------

// Đang chạy thì hiện tiến độ từng page; lần chạy trước lỗi thì báo lỗi. Bình thường không hiện gì.
function progressCard(status) {
  if (status.running) {
    return h(
      "div",
      { class: "card stack", role: "status" },
      h("div", { class: "row" }, h("span", { class: "spinner", "aria-hidden": "true" }), h("span", {}, status.progress || "Đang chạy...")),
      status.pages?.length
        ? h(
            "div",
            { class: "table-wrap" },
            h(
              "table",
              {},
              h(
                "tbody",
                {},
                ...status.pages.map((p) =>
                  h(
                    "tr",
                    {},
                    h("td", { style: { fontWeight: 600 } }, p.name),
                    h("td", { class: "small", style: { color: p.step.startsWith("Lỗi") ? "var(--danger)" : p.step.startsWith("Xong") ? "var(--ok)" : "var(--muted)" } }, p.step),
                  ),
                ),
              ),
            ),
          )
        : null,
    );
  }
  if (status.lastRun && !status.lastRun.ok) return notice(`Lần chạy lúc ${fmtDateTime(status.lastRun.at)} có lỗi: ${status.lastRun.error}`, "error");
  return null;
}

// Báo cáo theo NGÀY (giờ Việt Nam, như lịch chạy): mỗi báo cáo là số cả ngày từ 00:00 tới lúc lấy → chỉ cần chọn ngày
// (bộ chọn ngày dùng chung APP TỔNG, datepick.js), mở bản đầy đủ nhất của ngày đó: hôm nay = lần lấy gần nhất,
// ngày đã qua = bản "chốt cả ngày" (chạy sáng hôm sau, đến 00:00 → vẫn thuộc ngày đó).
const VN = 7 * 3600 * 1000;
const two = (n) => String(n).padStart(2, "0");
const vnKey = (ms) => { const d = new Date(ms + VN); return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`; };
const vnHm = (ms) => { const d = new Date(ms + VN); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`; };
// Báo cáo kiểu mới (từ 18/11) bắt đầu 20:00 hôm trước → thuộc ngày kinh doanh (từ 20:00 là ngày hôm sau); kiểu cũ theo ngày lịch
const laNgayKD = (r) => r.sinceMs != null && vnHm(r.sinceMs) === "20:00";
const reportDay = (r) => vnKey((r.untilMs ?? r.createdAt) - 1 + (laNgayKD(r) ? 4 * 3600 * 1000 : 0));
// Bản đầy đủ nhất của 1 ngày: ưu tiên báo cáo tính từ 00:00 ngày đó (bỏ qua báo cáo "24 giờ / 3 ngày qua" chạy tay), đến muộn nhất.
function bestOfDay(reports, d) {
  const list = reports.filter((r) => reportDay(r) === d);
  const tuDauNgay = list.filter((r) => r.sinceMs != null && ((vnHm(r.sinceMs) === "00:00" && vnKey(r.sinceMs) === d) || (laNgayKD(r) && vnKey(r.sinceMs + 4 * 3600 * 1000) === d)));
  return (tuDauNgay.length ? tuDauNgay : list).sort((a, b) => (b.untilMs ?? b.createdAt) - (a.untilMs ?? a.createdAt))[0];
}

// Tiêu đề trang Báo cáo: nói rõ đang xem kỳ nào, chọn được báo cáo cũ theo ngày.
function reportHeader(reports, reportId, report) {
  const cur = reports.find((r) => r.id === reportId) || reports[0];
  const days = [...new Set(reports.map(reportDay))].sort();
  const day = cur ? reportDay(cur) : null;
  const at = days.indexOf(day);
  const mo = (d) => { const r = bestOfDay(reports, d); if (r) location.hash = `#/?r=${r.id}`; };
  const note = h("span", { class: "small muted", hidden: true });
  // Nút ‹ › giống Marketing (mũi tên mảnh)
  const navBtn = (title, disabled, onclick, path) => {
    const b = h("button", { class: "nav-day", title, "aria-label": title, disabled, onclick });
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
    return b;
  };
  const picker =
    reports.length > 1
      ? h(
          "div",
          { class: "report-days" },
          navBtn("Ngày trước", at <= 0, () => mo(days[at - 1]), "m15 18-6-6 6-6"),
          h("input", {
            type: "date", value: day, min: days[0], max: days[days.length - 1], required: true, "aria-label": "Ngày báo cáo", "data-loc": true,
            onchange: (e) => (days.includes(e.target.value) ? mo(e.target.value)
              : Object.assign(note, { hidden: false, textContent: `Ngày ${e.target.value.split("-").reverse().join("/")} không có báo cáo.` })),
          }),
          navBtn("Ngày sau", at >= days.length - 1, () => mo(days[at + 1]), "m9 18 6-6-6-6"),
          note,
        )
      : null;
  // Kiểu đầu trang APP TỔNG: tên trang + dòng phụ (kỳ báo cáo) bên trái, chọn ngày bên phải, chung 1 hàng
  return h(
    "div",
    { class: "row date-head" },
    h("div", { class: "dau-ten" }, h("h1", {}, ic("chart", 20), "Báo cáo"), report ? h("p", { class: "muted" }, `${report.periodLabel}${report.status === "running" ? " · đang chạy" : ""}`) : null),
    h("span", { class: "spacer" }),
    picker,
  );
}

// Cuối trang Báo cáo: lịch tự động gửi, chạy báo cáo mới (phải bấm 2 lần), gửi lại Telegram.
// Lối sang lịch gửi ở màn Cài đặt (theo quyền mục Cài đặt)
const scheduleLink = () =>
  canSee("cai_dat") ? h("a", { href: "#/settings" }, canEdit("cai_dat") ? "Đổi lịch trong Cài đặt" : "Xem lịch trong Cài đặt") : null;

// Quyền mục "Chạy & gửi báo cáo": không có → ẩn thẻ; chỉ xem → thẻ lịch gửi, không có nút.
function runCard(status, report) {
  if (!canSee("chay_bao_cao")) return null;
  if (!canEdit("chay_bao_cao")) {
    const link = scheduleLink();
    return h("section", { class: "card stack khoi" }, khoiDau("Lịch gửi báo cáo"), h("p", { class: "small muted" },
      status.nextRunAt ? `Tự động gửi lần tới: ${fmtDateTime(status.nextRunAt)}${status.nextRun ? `, số ${RANGE_LABEL[status.nextRun.range] || ""}` : ""}.` : "Đang tắt tự động gửi báo cáo.",
      link ? [" ", link] : null));
  }
  const range = h(
    "select",
    { "aria-label": "Khoảng thời gian của báo cáo mới", style: { width: "auto" } },
    h("option", { value: "today" }, "Hôm nay"),
    h("option", { value: "yesterday" }, "Hôm qua (chốt)"),
    h("option", { value: "24h" }, "24 giờ qua"),
    h("option", { value: "3d" }, "3 ngày qua"),
    h("option", { value: "7d" }, "7 ngày qua"),
  );
  const runMsg = h("p", { class: "small notice", hidden: true });
  const idleLabel = "Chạy báo cáo mới";
  let armed = false;
  let disarm = null;
  const runBtn = h(
    "button",
    {
      disabled: status.running || !status.setup.pages,
      onclick: async () => {
        // Lần bấm đầu chỉ hỏi lại, vì chạy báo cáo tốn hạn mức Claude và có thể gửi Telegram.
        if (!armed) {
          armed = true;
          runBtn.classList.add("primary");
          runBtn.textContent = `Bấm lần nữa để chạy ${status.setup.pages} page${status.setup.telegramManual ? ", xong sẽ gửi Telegram" : ""}`;
          disarm = setTimeout(() => {
            armed = false;
            runBtn.classList.remove("primary");
            runBtn.textContent = idleLabel;
          }, 6000);
          return;
        }
        clearTimeout(disarm);
        runBtn.disabled = true;
        const res = await api("/api/run", { range: range.value });
        if (res.started) return route();
        showNotice(runMsg, res.reason, "error");
        runBtn.disabled = false;
      },
    },
    idleLabel,
  );
  return h(
    "section",
    { class: "card stack khoi" },
    khoiDau("Chạy và gửi báo cáo"),
    h(
      "p",
      { class: "small muted" },
      status.nextRunAt
        ? `Tự động gửi lần tới: ${fmtDateTime(status.nextRunAt)}${status.nextRun ? `, số ${RANGE_LABEL[status.nextRun.range] || ""}` : ""}. `
        : "Đang tắt tự động gửi báo cáo. ",
      scheduleLink(),
    ),
    h("div", { class: "row" }, range, runBtn),
    runMsg,
    telegramBar(status, report),
  );
}

// ---------- Khách cần gọi ngay ----------
// Máy chủ đánh dấu từng mục: reported = đã có tên trong tin Telegram gửi nhóm ở lượt trước trong kỳ, khách chưa nhắn thêm;
// handled = đã bấm "Đã xử lý" (khách nhắn thêm sau tin cuối người bấm đã thấy thì máy chủ bỏ đánh dấu).
// Chỉ tin Telegram bỏ khách đã báo; trong app khách đã báo VẪN nằm trong danh sách gọi (xếp sau khách mới, có ghi chú),
// chỉ khách đã xử lý mới vào nhóm thu gọn.
const urgentState = (u) => (u.handled ? "handled" : u.reported ? "reported" : "new");
const urgentItems = (p) => p.ai?.can_xu_ly_gap || [];
// Đếm theo khách: Claude có khi ghi 2 mục cho cùng hội thoại
function uniqueUrgent(p) {
  const seen = new Set();
  return urgentItems(p).filter((u) => !u.conversationId || (!seen.has(u.conversationId) && seen.add(u.conversationId)));
}
const pendingCount = (p) => uniqueUrgent(p).filter((u) => !u.handled).length;
const freshCount = (p) => uniqueUrgent(p).filter((u) => urgentState(u) === "new").length;
// Giờ VN; khác ngày hôm nay thì kèm ngày.
const atText = (ms) => (vnKey(ms) === vnKey(Date.now()) ? vnHm(ms) : `${vnKey(ms).slice(8)}/${vnKey(ms).slice(5, 7)} ${vnHm(ms)}`);

function urgentNote(u) {
  // auto: máy chủ thấy nhân viên đã nhắn lại khách sau lần báo (by = tên nhân viên); không auto: có người bấm tay (by = người bấm)
  const by = u.handled?.by ? ` · ${u.handled.by}` : "";
  // Gắn thẻ trên Pancake (giờ gắn + người gắn theo lịch sử thẻ)
  if (u.handled?.auto === "tag") return h("div", { class: "call-state ok" }, `✓ Đã gắn thẻ ${u.handled.tag || "đã xử lý"} trên Pancake lúc ${atText(u.handled.at)}${by}`);
  if (u.handled?.auto) return h("div", { class: "call-state ok" }, `✓ Sale đã nhắn lại lúc ${atText(u.handled.at)}${by}`);
  if (u.handled) return h("div", { class: "call-state ok" }, `✓ Đã xử lý lúc ${atText(u.handled.at)}${u.handled.by ? ` · ${u.handled.by}` : ""}`);
  // Bấm "Vẫn cần gọi" ở mục tự xử lý: quay lại danh sách gọi tới khi có diễn biến mới
  if (u.reopened) return h("div", { class: "call-state" }, `↺ Vẫn cần gọi (mở lại lúc ${atText(u.reopened.at)}${u.reopened.by ? ` · ${u.reopened.by}` : ""})`);
  if (u.reported) return h("div", { class: "call-state" }, `Đã báo nhóm lúc ${atText(u.reported.at)}`);
  return null;
}

// Nút "Đã xử lý" / "Bỏ đánh dấu" / "Vẫn cần gọi" (chỉ người sửa được mục Báo cáo). Cùng hội thoại có thể có 2 mục →
// cập nhật cả 2 rồi vẽ lại. Mục tự xử lý (thẻ Pancake / nhân viên đã nhắn lại) có nút "Vẫn cần gọi": đưa khách về
// danh sách gọi, máy chủ không tự đánh dấu nữa tới khi có diễn biến mới sau lúc bấm.
function handledButton(page, u, redraw) {
  if (!canEdit("bao_cao") || !u.conversationId) return null;
  const auto = Boolean(u.handled?.auto);
  const done = Boolean(u.handled) && !auto;
  const btn = h(
    "button",
    {
      type: "button",
      class: done ? "undo" : auto ? "reopen" : "mark-done",
      onclick: async () => {
        btn.disabled = true;
        try {
          // Gửi kèm giờ tin cuối của khách (và nhân viên) trong mục này: diễn biến sau các tin đó mới tính là mới
          const base = { pageId: page.id, conversationId: u.conversationId, lastCustomerAt: u.lastCustomerAt ?? null };
          const res = await api("/api/urgent/handled", auto ? { ...base, reopen: true, lastStaffAt: u.lastStaffAt ?? null } : { ...base, done: !done });
          for (const x of urgentItems(page)) {
            if (x.conversationId !== u.conversationId) continue;
            delete x.reopened;
            if (res.reopened) {
              x.reopened = res.reopened;
              delete x.handled;
            } else if (res.handled) x.handled = res.handled;
            // bỏ bấm tay nhưng đã gắn thẻ / nhân viên đã nhắn lại → vẫn là đã xử lý (như máy chủ tính)
            else if (x.tagged) x.handled = { ...x.tagged, auto: "tag" };
            else if (x.staffReplied) x.handled = { ...x.staffReplied, auto: "staff" };
            else delete x.handled;
          }
          redraw();
        } catch (e) {
          if (e instanceof AuthError) return showLogin();
          btn.disabled = false;
          btn.textContent = "Lỗi, bấm lại";
          btn.title = e.message;
        }
      },
    },
    done ? "Bỏ đánh dấu" : auto ? "Vẫn cần gọi" : "✓ Đã xử lý",
  );
  return btn;
}

// Khung khách cần gọi: khách chưa xử lý (khách mới trước, khách đã báo nhóm sau; first mục đầu, còn lại thu gọn)
// → nhóm thu gọn "Đã xử lý". Nhóm lấy theo trạng thái lúc mở trang: bấm "Đã xử lý" thì mục mờ đi tại chỗ
// (bỏ đánh dấu được ngay), lần tải sau mới chuyển nhóm. pages: các page của danh sách (để cập nhật số trên trang).
function urgentGroups({ title, rows, row, pages, first = Infinity }) {
  if (!rows.length) return null;
  const rank = { new: 0, reported: 1 };
  const pending = rows.filter((r) => !r.u.handled).sort((a, b) => rank[urgentState(a.u)] - rank[urgentState(b.u)]);
  const done = rows.filter((r) => r.u.handled);
  const box = h("section", { class: "card calls khoi" });
  const open = {};
  const group = (key, label, list) =>
    list.length
      ? h("details", { class: "call-group", open: open[key], ontoggle: (e) => (open[key] = e.currentTarget.open) }, h("summary", {}, label), ...list.map((r) => row(r, draw)))
      : null;
  function draw(initial) {
    if (initial !== true) syncUrgentCounts(pages);
    const n = pages.reduce((s, p) => s + pendingCount(p), 0);
    box.replaceChildren(
      ...[
        khoiDau(title, dem(n, n ? "do" : "")),
        pending.length ? null : h("p", { class: "small muted" }, "Không còn khách cần gọi."),
        ...pending.slice(0, first).map((r) => row(r, draw)),
        group("more", `Xem thêm ${pending.length - first} khách`, pending.slice(first)),
        group("handled", `Đã xử lý (${done.length})`, done),
      ].filter(Boolean), // replaceChildren biến null thành chữ "null"
    );
  }
  draw(true);
  return box;
}

// Tỷ lệ xin số đếm theo hội thoại (anh 20/11): khách mới = hội thoại bắt đầu trong kỳ có số / hội thoại bắt đầu trong kỳ; dòng phụ: cả mới + cũ
// Số chính thành nhãn tròn tô theo mức (tone: pill-tot / pill-kem / pill-tim — pageList quyết theo nhóm 20% như trước).
const leadsCell = (l, ps, tone = "pill-tim") => {
  const v = (main, sub) => [h("span", { class: `pill ${tone}` }, main), h("span", { class: "sub" }, sub)];
  if (ps && ps.khach != null) return ps.khach ? v(pct(ps.moiCoSo, ps.moi), `mới + cũ ${pct(ps.coSo, ps.khach)}`) : "—";
  if (!l) return "—";
  if (!l.newInbox) return `${l.uniquePhones} số`;
  const moi = l.uniqueNew ?? l.uniquePhones;   // tỷ lệ khách mới (số mới / mess mới); dòng phụ: cả mới + cũ
  return v(pct(moi, l.newInbox), l.oldInteractive == null ? `${moi}/${l.newInbox}` : `mới + cũ ${pct(l.uniquePhones, l.newInbox + l.oldInteractive)}`);
};

// Danh sách "Khách cần gọi ngay": lấy xen kẽ việc gấp của từng page (page nhiều khách mới trước).
function callList(report, pages) {
  pages = pages.filter((p) => urgentItems(p).length);
  const queues = [...pages]
    .sort((a, b) => freshCount(b) - freshCount(a) || pendingCount(b) - pendingCount(a))
    .map((p) => ({ page: p, items: [...urgentItems(p)] }));
  const rows = [];
  while (queues.some((q) => q.items.length)) for (const q of queues) if (q.items.length) rows.push({ page: q.page, u: q.items.shift() });
  // Mỗi khách 1 dòng, viền trái theo trạng thái (st-new đỏ · st-reported cam · st-handled xanh lá): tên khách đậm, tên page xám
  const row = ({ page, u }, redraw) =>
    h(
      "div",
      { class: `call st-${urgentState(u)}${u.handled ? " done" : ""}` },
      h("div", { class: "who" }, h("b", {}, u.khach), h("span", { class: "pg" }, page.name)),
      h("div", { class: "why" }, `${u.van_de}${u.ly_do ? ` (${u.ly_do})` : ""}`),
      urgentNote(u),
      h(
        "div",
        { class: "acts" },
        u.conversationId
          ? h("a", { class: "btn primary", href: pancakeLink(page.id, u.conversationId), target: "_blank", rel: "noopener" }, "Mở chat")
          : h("a", { class: "btn", href: `#/page/${encodeURIComponent(page.id)}?r=${report.id}` }, "Xem page"),
        handledButton(page, u, redraw),
      ),
    );
  return urgentGroups({ title: "Khách cần gọi ngay", rows, row, pages, first: 8 });
}

// Bảng so sánh các page. Chỉ tô màu khoảng 20% page cần chú ý nhất ở mỗi cột để màu còn ý nghĩa.
function pageList(report, pages) {
  if (!pages.length) return null;
  const top = Math.max(1, Math.ceil(pages.length * 0.2));
  // Lấy đúng `top` page đứng đầu theo thứ hạng (bằng điểm thì giữ thứ tự hiện tại), để màu không lan ra cả bảng.
  const topSet = (valueOf, desc, keep = (v) => v !== null && v !== undefined) =>
    new Set(
      pages
        .map((p) => ({ p, v: valueOf(p) }))
        .filter(({ v }) => keep(v))
        .sort((a, b) => (desc ? b.v - a.v : a.v - b.v))
        .slice(0, top)
        .map(({ p }) => p.id),
    );
  const rateOf = (p) => (p.phoneSources && p.phoneSources.khach != null ? (p.phoneSources.khach >= 10 ? p.phoneSources.coSo / p.phoneSources.khach : null)
    : p.leads?.newInbox >= 10 ? p.leads.uniquePhones / p.leads.newInbox : null);   // tô đỏ page tỷ lệ thấp: theo hội thoại khi có
  const scoreOf = (p) => p.ai?.danh_gia_phan_hoi?.diem ?? null;
  const urgentOf = pendingCount;
  const hotUrgent = topSet(urgentOf, true, (v) => v > 0);
  const hotUnanswered = topSet((p) => p.unanswered.length, true, (v) => v > 0);
  const lowRate = topSet(rateOf, false);
  const highRate = topSet(rateOf, true);
  const lowScore = topSet(scoreOf, false);
  const cell = (label, value, cls = "", attrs = {}) => h("div", { class: `n ${cls}`, "data-label": label, ...attrs }, value);
  // Số tô màu theo loại; nhóm 20% đáng lo nhất (hot) thêm nền nhạt. Số 0 xám. Cột "Cần gấp": app tự đổi số khi bấm Đã xử lý.
  const so = (v, mau, hot = false, attrs = {}) => h("span", { class: `so ${mau}${hot ? " hot" : ""}${v ? "" : " zero"}`, ...attrs }, v);
  // Nhãn tròn: tỷ lệ xin số đỏ = 20% thấp nhất (như trước), xanh lá = 20% cao nhất, còn lại tím.
  // Điểm NV: theo mức điểm như trang page (≥ 8 tốt · ≥ 5 vừa · dưới 5 kém); nhóm 20% điểm thấp nhất ít nhất là "vừa" (trước tô vàng).
  const rateTone = (p) => (lowRate.has(p.id) ? "pill-kem" : highRate.has(p.id) ? "pill-tot" : "pill-tim");
  const scorePill = (p, score) => {
    const t = scoreTone(score) === "ok" && lowScore.has(p.id) ? "warn" : scoreTone(score);
    return h("span", { class: `pill ${t === "ok" ? "pill-tot" : t === "warn" ? "pill-vua" : "pill-kem"}` }, `${score}/10`);
  };

  return h(
    "section",
    { class: "card khoi khoi-bang" },
    khoiDau("Các page", dem(pages.length)),
    h("p", { class: "small muted khoi-ghi" }, "Xếp theo mức cần chú ý. Nhãn đỏ / số tô nền là nhóm khoảng 20% page đáng lo nhất ở cột đó. Bấm vào page để xem chi tiết."),
    h(
      "div",
      { class: "plist" },
      h("div", { class: "plist-head", "aria-hidden": "true" }, h("div", {}, "Page"), h("div", { class: "n" }, "Hội thoại"), h("div", { class: "n" }, "Tỷ lệ xin số"), h("div", { class: "n" }, "Chưa trả lời"), h("div", { class: "n" }, "Cần gấp"), h("div", { class: "n" }, "Điểm NV")),
      ...pages.map((p) => {
        const score = scoreOf(p);
        const urgent = urgentOf(p);
        const sub = p.error
          ? h("span", { class: "sub", style: { color: "var(--danger)" } }, `Lỗi: ${p.error}`)
          : p.status === "analyzing"
            ? h("span", { class: "sub" }, "Claude đang phân tích...")
            : p.ai?.viec_can_lam?.[0]
              ? h("span", { class: "sub" }, p.ai.viec_can_lam[0])
              : null;
        return h(
          "a",
          { class: "plist-row", href: `#/page/${encodeURIComponent(p.id)}?r=${report.id}` },
          h("div", { class: "name" }, p.name, sub),
          cell("Hội thoại", so(p.stats.conversations, "xanh")),
          cell("Tỷ lệ xin số", leadsCell(p.leads, p.phoneSources, rateTone(p))),
          cell("Chưa trả lời", so(p.unanswered.length, "cam", hotUnanswered.has(p.id))),
          cell("Cần gấp", so(urgent, "do", hotUrgent.has(p.id), { "data-urgent-page": p.id })),
          cell("Điểm NV", score !== null ? scorePill(p, score) : "—"),
        );
      }),
    ),
  );
}

// Dải số phụ kiểu APP TỔNG (portal BangDieuKhien.jsx DaiTyLe): biểu tượng tròn xám + tên + số + dòng phụ; tone (ok/warn/danger) tô màu số.
function daiSo(items) {
  if (!items.length) return null;
  return h(
    "div",
    { class: "card dai" },
    ...items.map((x) =>
      h(
        "div",
        { class: "dai-o" },
        h("span", { class: "dai-ic" }, ic(x.icon, 16)),
        h("div", { class: "dai-txt" }, h("div", { class: "dai-ten" }, x.ten), h("div", { class: `dai-so ${x.tone || ""}` }, x.v), h("div", { class: "dai-phu" }, x.phu)),
      ),
    ),
  );
}

function reportOverview(report) {
  const pages = report.pages || [];
  const active = pages
    .filter((p) => p.stats.conversations > 0 || p.error)
    .sort(
      (a, b) =>
        pendingCount(b) - pendingCount(a) ||
        b.unanswered.length - a.unanswered.length ||
        b.stats.conversations - a.stats.conversations,
    );
  const quiet = pages.filter((p) => p.stats.conversations === 0 && !p.error);
  const sum = (fn) => pages.reduce((s, p) => s + fn(p), 0);
  const urgent = sum(pendingCount);
  const urgentNew = sum(freshCount);
  const unanswered = sum((p) => p.unanswered.length);
  const phones = sum((p) => p.leads?.uniquePhones || 0);
  const inbox = sum((p) => p.leads?.newInbox || 0);
  const coHt = pages.filter((p) => p.phoneSources && p.phoneSources.khach != null);
  const ht = coHt.length ? ["khach", "coSo", "moi", "moiCoSo"].reduce((o, k) => ({ ...o, [k]: coHt.reduce((a, p) => a + (p.phoneSources[k] || 0), 0) }), {}) : null;
  const allFailed = pages.length > 0 && pages.every((p) => p.error);
  const coTin = pages.filter((p) => p.stats.conversations > 0).length;

  // Dải số phụ dưới thanh ô số (không dính): chỉ lấy số đã có trong báo cáo, không tính lại tỷ lệ
  const coLeads = pages.filter((p) => p.leads);
  const pos = coLeads.filter((p) => p.leads.nguonSo === "pos").length;
  const coTinKhach = pages.some((p) => p.stats.customerMessages != null);
  const scores = pages.map((p) => p.ai?.danh_gia_phan_hoi?.diem).filter((d) => Number.isFinite(d));
  const avgScore = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  const dai = [
    coLeads.length ? { icon: "phone", ten: "SĐT xin được", v: phones, phu: `${pos === coLeads.length ? "Theo POS" : pos ? "POS + Pancake" : "Theo Pancake"} · ${inbox} mess mới` } : null,
    ht ? { icon: "user", ten: "Khách mới", v: ht.moi, phu: `Xin được số ${pct(ht.moiCoSo, ht.moi)}` } : null,
    coTinKhach ? { icon: "comment", ten: "Tin khách nhắn", v: sum((p) => p.stats.customerMessages || 0), phu: "Trong kỳ báo cáo" } : null,
    {
      icon: "users", ten: "Điểm NV trung bình",
      v: avgScore === null ? "—" : `${avgScore.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}/10`,
      phu: scores.length ? `Trung bình ${scores.length} page có chấm` : "Chưa có nhận xét",
      tone: avgScore === null ? "" : scoreTone(avgScore),
    },
  ].filter(Boolean);

  return [
    report.status === "running" ? notice(`Đang tổng hợp: đã đọc xong ${pages.length} page trên Pancake, page nào Claude phân tích xong sẽ hiện thêm nhận xét. Trang tự cập nhật.`) : null,
    report.interrupted ? notice("Lần chạy này bị ngắt giữa chừng vì máy chủ khởi động lại, một số page chưa có phân tích. Bấm Chạy báo cáo mới để chạy lại.", "error") : null,
    report.noClaude ? notice("Báo cáo này chạy khi chưa kết nối Claude nên chỉ có số liệu, chưa có phân tích vấn đề và nhận xét nhân viên.") : null,
    allFailed ? notice("Không đọc được page nào trong lần chạy này. Bấm vào từng page để xem lỗi, hoặc kiểm tra token trong Cài đặt.", "error") : null,
    report.overview
      ? h(
          "section",
          { class: "card khoi" },
          khoiDau("Tổng quan tất cả page"),
          h("p", {}, report.overview.tong_quan),
          report.overview.viec_can_lam_ngay?.length ? h("ol", { class: "steps" }, ...report.overview.viec_can_lam_ngay.map((v) => h("li", {}, v))) : null,
        )
      : null,
    allFailed ? null : h("div", { class: "sticky-head" }, kpiBar({ conversations: sum((p) => p.stats.conversations), phones, inbox, ht, urgent, urgentNew, unanswered, convSub: `${coTin}/${pages.length} page có tin` })),
    allFailed ? null : daiSo(dai),
    callList(report, active),
    pageList(report, active),
    quiet.length ? h("p", { class: "small muted" }, `Không có tin nhắn mới (${quiet.length} page): ${quiet.map((p) => p.name).join(", ")}.`) : null,
  ];
}

function telegramBar(status, report) {
  if (!report || report.status !== "done" || (!status.setup.telegram && !report.telegram)) return null;
  const msg = h("span", { class: "small muted" }, "");
  if (report.telegram) {
    msg.textContent = report.telegram.ok
      ? `Đã gửi Telegram lúc ${fmtDateTime(report.telegram.at)} (${report.telegram.messages} tin).`
      : `Gửi Telegram lỗi: ${report.telegram.error}`;
    if (!report.telegram.ok) msg.style.color = "var(--danger)";
  }
  const btn = h(
    "button",
    {
      onclick: async () => {
        btn.disabled = true;
        msg.style.color = "";
        msg.textContent = "Đang gửi vào Telegram (mỗi page 1 tin, cách nhau vài giây)...";
        try {
          const res = await api("/api/telegram/send", { reportId: report.id });
          msg.textContent = res.ok ? `Đã gửi ${res.messages} tin qua Telegram.` : `Gửi lỗi: ${res.error}`;
          if (!res.ok) msg.style.color = "var(--danger)";
        } catch (e) {
          msg.textContent = `Gửi lỗi: ${e.message}`;
          msg.style.color = "var(--danger)";
        }
        btn.disabled = false;
      },
    },
    "Gửi báo cáo này vào Telegram",
  );
  return h("div", { class: "row" }, btn, msg);
}

async function homeView(params) {
  // Không có quyền mục Báo cáo (vd chỉ được chạy báo cáo) → không tải báo cáo, chỉ hiện thẻ chạy / tiến độ
  const seeReports = canSee("bao_cao");
  const [status, reports] = await Promise.all([api("/api/status"), seeReports ? api("/api/reports") : []]);
  // Mặc định: bản đầy đủ nhất của ngày có báo cáo mới nhất (không phải báo cáo "24 giờ / 3 ngày qua" chạy tay)
  const reportId = seeReports ? params.get("r") || (reports.length ? bestOfDay(reports, reportDay(reports[0]))?.id : undefined) : undefined;
  const report = reportId ? await api(`/api/reports/${reportId}`).catch(() => null) : null;
  const empty = canEdit("chay_bao_cao") ? "Chưa có báo cáo nào. Bấm \"Chạy báo cáo mới\" ở trên để chạy lần đầu." : "Chưa có báo cáo nào.";
  render(
    topbar("home"),
    reportHeader(reports, reportId, report),
    runCard(status, report),
    progressCard(status),
    status.setup.pages ? null : h("p", { class: "notice warn" }, "Chưa chọn page Pancake nào để tổng hợp. ", canOpen("pages") ? h("a", { href: "#/pages" }, "Mở tab Page") : null),
    !seeReports
      ? h("div", { class: "card" }, h("p", { class: "muted" }, "Bạn chưa được cấp quyền xem báo cáo trong SALE."))
      : report ? reportOverview(report) : h("div", { class: "card" }, h("p", { class: "muted" }, empty)),
  );
  if (status.running) pollTimer = setTimeout(route, 5000);
}

// ---------- Trang chi tiết một page ----------

function refLink(page, ref) {
  const t = page.threads.find((x) => x.ref === ref);
  if (!t) return h("span", { class: "small muted" }, ref);
  return h("a", { href: pancakeLink(page.id, t.conversationId), target: "_blank", rel: "noopener" }, `${ref} · ${t.customer}`);
}

function renderUrgent(page) {
  const badge = (u) => (u.handled ? h("span", { class: "badge ok" }, "Đã xử lý") : u.reported ? h("span", { class: "badge" }, "Đã báo") : h("span", { class: "badge danger" }, "Gấp"));
  return urgentGroups({
    title: "Cần xử lý gấp",
    pages: [page],
    rows: urgentItems(page).map((u) => ({ page, u })),
    row: ({ u }, redraw) =>
      h(
        "div",
        { class: `list-item${u.handled ? " done" : ""}` },
        h("div", { class: "row" }, badge(u), h("h3", {}, u.van_de)),
        h("p", { class: "small muted", style: { marginTop: "4px" } }, `Khách: ${u.khach} — ${u.ly_do}`),
        urgentNote(u),
        h("div", { class: "refs" }, refLink(page, u.ref), handledButton(page, u, redraw)),
      ),
  });
}

function renderIssues(page) {
  const issues = page.ai?.nhom_van_de || [];
  if (!issues.length) return null;
  const max = Math.max(...issues.map((i) => i.so_hoi_thoai || 0), 1);
  return section(
    "Vấn đề của khách hàng",
    issues.length,
    ...issues.map((i) =>
      h(
        "div",
        { class: "issue" },
        h(
          "div",
          { class: "issue-head" },
          h("div", {}, h("h3", {}, i.ten), h("p", { class: "small muted" }, i.mo_ta)),
          h("div", { style: { textAlign: "right" } }, h("div", { style: { fontWeight: 700 } }, `${i.so_hoi_thoai} hội thoại`), h("span", { class: `badge ${i.muc_do}` }, LEVEL_LABEL[i.muc_do] || i.muc_do)),
        ),
        h("div", { class: "bar", role: "presentation" }, h("span", { style: { width: `${Math.round(((i.so_hoi_thoai || 0) / max) * 100)}%` } })),
        ...(i.trich_dan || []).map((q) => h("blockquote", {}, `“${q}”`)),
        i.de_xuat ? h("div", { class: "suggest" }, h("b", {}, "Đề xuất: "), i.de_xuat) : null,
        h("div", { class: "refs" }, ...(i.hoi_thoai || []).slice(0, 6).map((r) => refLink(page, r)), (i.hoi_thoai || []).length > 6 ? h("span", { class: "small muted" }, `và ${i.hoi_thoai.length - 6} hội thoại khác`) : null),
      ),
    ),
  );
}

function renderUnanswered(page) {
  const rows = page.unanswered || [];
  if (!rows.length) return null;
  return section(
    "Khách nhắn chưa được trả lời",
    rows.length,
    h("p", { class: "small muted", style: { marginBottom: "8px" } }, "Tính đến lúc tạo báo cáo; nhân viên có thể đã trả lời sau đó."),
    h(
      "div",
      { class: "table-wrap" },
      h(
        "table",
        {},
        h("thead", {}, h("tr", {}, h("th", {}, "Khách"), h("th", {}, "Tin nhắn cuối"), h("th", {}, "Đã chờ"), h("th", {}, ""))),
        h(
          "tbody",
          {},
          ...rows.map((u) =>
            h(
              "tr",
              {},
              h("td", { style: { fontWeight: 600 } }, u.customer),
              h("td", {}, u.lastText),
              h("td", { class: "num" }, fmtWaiting(u.waitingMinutes)),
              h("td", {}, h("a", { href: pancakeLink(u.pageId, u.conversationId), target: "_blank", rel: "noopener" }, "Mở")),
            ),
          ),
        ),
      ),
    ),
  );
}

function renderFaq(page) {
  const items = page.ai?.cau_hoi_lap_lai || [];
  if (!items.length) return null;
  return section(
    "Câu hỏi lặp lại — gợi ý kịch bản trả lời",
    items.length,
    ...items.map((f) =>
      h(
        "div",
        { class: "list-item" },
        h("div", { class: "row" }, h("h3", {}, f.cau_hoi), h("span", { class: "badge" }, `${f.so_lan} lần`)),
        replyBlock("", f.goi_y_tra_loi),
      ),
    ),
  );
}

function renderProducts(page) {
  const products = page.ai?.san_pham_quan_tam || [];
  if (!products.length) return null;
  return section(
    "Sản phẩm được quan tâm",
    products.length,
    h(
      "table",
      {},
      h(
        "tbody",
        {},
        ...products.map((p) =>
          h("tr", {}, h("td", {}, h("div", { style: { fontWeight: 600 } }, p.ten), p.ghi_chu ? h("div", { class: "small muted" }, p.ghi_chu) : null), h("td", { class: "num" }, `${p.so_lan} lần`)),
        ),
      ),
    ),
  );
}

function renderStaff(page) {
  const d = page.ai?.danh_gia_phan_hoi;
  const st = page.replies;
  if (!d && !st?.customerTurns) return null;
  // Tên từ Pancake và từ Claude có thể mã hoá dấu tiếng Việt khác nhau: so sánh sau khi chuẩn hoá.
  const key = (name) => String(name || "").normalize("NFC").trim().toLowerCase();
  const byName = new Map((d?.theo_nhan_vien || []).map((n) => [key(n.ten), n.nhan_xet]));
  const stat = new Map((st?.staff || []).map((x) => [key(x.name), x]));
  const label = new Map([...(d?.theo_nhan_vien || []).map((n) => [key(n.ten), n.ten]), ...(st?.staff || []).map((x) => [key(x.name), x.name])]);
  const names = [...label.keys()];

  return section(
    "Cách nhân viên phản hồi",
    null,
    h(
      "div",
      { class: "row" },
      d ? h("span", { class: `badge ${scoreTone(d.diem)}`, style: { fontSize: "15px", padding: "4px 12px" } }, `Điểm ${d.diem}/10`) : null,
      st?.answered ? h("span", { class: "badge" }, `Thường ${replyTimeText(st.medianMinutes)}`) : null,
      st?.answered ? h("span", { class: "badge" }, `${Math.round((st.within30 / st.answered) * 100)}% trả lời trong 30 phút`) : null,
      st?.noStaffReply ? h("span", { class: "badge warn" }, `${st.noStaffReply}/${st.customerTurns} lượt khách chưa có nhân viên trả lời`) : null,
      st?.botFirst ? h("span", { class: "badge" }, `${st.botFirst} lượt bot trả lời trước`) : null,
    ),
    d?.tong_quan ? h("p", { style: { marginTop: "10px" } }, d.tong_quan) : null,
    d?.diem_tot?.length ? h("div", { style: { marginTop: "12px" } }, h("h3", {}, "Làm tốt"), h("ul", { class: "steps" }, ...d.diem_tot.map((x) => h("li", {}, x)))) : null,
    d?.can_cai_thien?.length
      ? h(
          "details",
          { style: { marginTop: "12px" } },
          h("summary", {}, `Cần cải thiện (${d.can_cai_thien.length}), kèm câu nên trả lời`),
          ...d.can_cai_thien.map((c) =>
            h(
              "div",
              { class: "list-item" },
              h("div", { style: { fontWeight: 600 } }, c.van_de),
              c.vi_du ? h("blockquote", {}, `Nhân viên viết: “${c.vi_du}”`) : null,
              c.nen_tra_loi ? replyBlock("Nên trả lời:", c.nen_tra_loi) : null,
              c.hoi_thoai?.length ? h("div", { class: "refs" }, ...c.hoi_thoai.slice(0, 6).map((r) => refLink(page, r))) : null,
            ),
          ),
        )
      : null,
    names.length
      ? h(
          "div",
          { class: "table-wrap", style: { marginTop: "12px" } },
          h(
            "table",
            {},
            h("thead", {}, h("tr", {}, h("th", {}, "Nhân viên"), h("th", {}, "Lượt trả lời"), h("th", {}, "Thường trả lời sau"), h("th", {}, "Nhận xét"))),
            h(
              "tbody",
              {},
              ...names.map((name) =>
                h(
                  "tr",
                  {},
                  h("td", { style: { fontWeight: 600 } }, label.get(name)),
                  h("td", { class: "num" }, stat.get(name)?.replies ?? "—"),
                  h("td", { class: "num" }, fmtMinutes(stat.get(name)?.medianMinutes)),
                  h("td", {}, byName.get(name) || ""),
                ),
              ),
            ),
          ),
        )
      : null,
    d?.co_hoi_bi_lo?.length
      ? h(
          "div",
          { style: { marginTop: "12px" } },
          h("h3", {}, `Cơ hội chốt đơn bị lỡ (${d.co_hoi_bi_lo.length})`),
          ...d.co_hoi_bi_lo.map((o) => h("div", { class: "list-item" }, h("div", {}, h("b", {}, o.khach), ` — ${o.mo_ta}`), h("div", { class: "refs" }, refLink(page, o.ref)))),
        )
      : null,
  );
}

async function pageView(pageId, params) {
  const reports = await api("/api/reports");
  const reportId = params.get("r") || reports[0]?.id;
  const report = reportId ? await api(`/api/reports/${reportId}`).catch(() => null) : null;
  const page = report?.pages.find((p) => p.id === pageId);
  if (!page) {
    return render(topbar("home"), h("div", { class: "card" }, h("p", {}, "Không tìm thấy page này trong báo cáo. "), h("a", { href: "#/" }, "← Về trang báo cáo")));
  }
  const urgent = pendingCount(page);
  const legacyStaff = !page.ai?.danh_gia_phan_hoi && page.ai?.nhan_xet_cham_soc ? section("Nhận xét cách chăm sóc khách", null, h("p", {}, page.ai.nhan_xet_cham_soc)) : null;
  // Thứ tự theo việc cần làm: tỷ lệ, khách gấp, khách đang chờ, việc cần làm, rồi mới đến phân tích.
  const parts = [
    ["rates", "Tỷ lệ số", renderLeads(page)],
    ["urgent", `Gấp (${urgent})`, renderUrgent(page)],
    ["unanswered", `Chưa trả lời (${page.unanswered.length})`, renderUnanswered(page)],
    ["todo", "Việc cần làm", page.ai?.viec_can_lam?.length ? section("Việc cần làm ngay", page.ai.viec_can_lam.length, h("ol", { class: "steps" }, ...page.ai.viec_can_lam.map((v) => h("li", {}, v)))) : null],
    ["issues", "Vấn đề", renderIssues(page)],
    ["staff", "Nhân viên", renderStaff(page) || legacyStaff],
    ["faq", "Câu hỏi lặp lại", renderFaq(page)],
    ["products", "Sản phẩm", renderProducts(page)],
  ].filter(([, , el]) => el);
  for (const [id, , el] of parts) el.id = id;
  const smooth = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  const jump =
    parts.length > 2
      ? h(
          "nav",
          { class: "jump", "aria-label": "Đi tới mục" },
          ...parts.map(([id, label]) =>
            h(
              "button",
              {
                "data-jump": id,
                onclick: () => {
                  const el = document.getElementById(id);
                  // mục nằm ngay dưới cả khối dính: tên page (.dau-trang) + thanh chỉ số
                  const head = document.querySelector(".sticky-head");
                  const dau = document.querySelector(".dau-trang");
                  if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - (head?.offsetHeight || 0) - (dau?.offsetHeight || 0) - 8, behavior: smooth });
                },
              },
              label,
            ),
          ),
        )
      : null;
  const back = h(
    "a",
    {
      class: "lui",
      href: `#/?r=${report.id}`,
      onclick: (e) => {
        // Quay lại đúng chỗ đang xem trong danh sách page.
        if (previousHash.startsWith("#/?") || previousHash === "#/" || previousHash === "") {
          e.preventDefault();
          history.back();
        }
      },
    },
    ic("left", 14),
    "Tất cả page",
  );

  render(
    topbar("home"),
    // Đầu trang (lối về + tên page + kỳ) dính trên cùng khi cuộn, thanh chỉ số dính ngay dưới (style.css .dau-trang)
    h("div", { class: "dau-trang" }, back, h("h1", {}, page.name), h("p", { class: "muted" }, report.periodLabel)),
    page.error ? notice(page.error, "error") : null,
    page.status === "analyzing" ? notice("Claude đang phân tích page này. Số liệu bên dưới đã có; phần phân tích vấn đề và nhận xét nhân viên sẽ tự hiện khi xong.") : null,
    report.noClaude && page.stats.conversations ? notice("Chưa kết nối Claude nên trang này chỉ có số liệu. Kết nối Claude trong Cài đặt để có phân tích vấn đề khách hàng và nhận xét nhân viên.") : null,
    h(
      "div",
      { class: "sticky-head" },
      kpiBar({
        conversations: page.stats.conversations, phones: page.leads?.uniquePhones || 0, inbox: page.leads?.newInbox || 0,
        ht: page.phoneSources?.khach != null ? page.phoneSources : null, urgent, urgentNew: freshCount(page), unanswered: page.unanswered.length,
        convSub: page.stats.customerMessages ? `${page.stats.customerMessages} tin khách nhắn` : "",
      }),
      jump,
    ),
    page.ai?.tong_quan ? h("p", { style: { maxWidth: "var(--measure)" } }, page.ai.tong_quan) : null,
    ...parts.map(([, , el]) => el),
    page.stats.skipped
      ? h("p", { class: "small muted" }, `${page.stats.skipped} hội thoại cũ hơn không được đưa vào phân tích vì vượt giới hạn dữ liệu (vẫn được tính ở mục chưa trả lời).`)
      : null,
    !page.ai && !page.error && page.stats.conversations === 0 ? notice("Page này không có tin nhắn mới của khách trong kỳ.") : null,
  );
  if (page.status === "analyzing") pollTimer = setTimeout(route, 10000);
}

// ---------- Trang Page: chỉ tích chọn page cần tổng hợp (token ở trang Cài đặt) ----------

// ---------- Kịch bản bot (chatbot giai đoạn 1): sản phẩm + kịch bản dán nguyên văn, gán page, công tắc bot ----------
// Mọi chữ chèn bằng textContent (h()). Bot CHƯA trả lời khách: công tắc chỉ lưu trạng thái, bật được khi kịch bản đã duyệt.
const NGON_NGU = { mn: "Tiếng Mông Cổ", vi: "Tiếng Việt", en: "Tiếng Anh" };
// ===================== 🤖 Giao diện bot — làm lại 14/11 theo bố cục Botcake =====================
// Kịch bản bot: cột trái = danh sách sản phẩm (tìm, lọc, chấm trạng thái); bên phải = 1 sản phẩm: đầu trang (page, ảnh, các bước
// "sẵn sàng bật bot") + 4 tab: Quy trình bot · Kiến thức · Ảnh · Học từ hội thoại.
// Quy trình bot = luồng như Botcake: Khách nhắn tới → Tin mở đầu → AI tư vấn → Nhắc lại → Luật & thẻ. Sửa thẳng tại chỗ, bên cạnh
// là khung điện thoại xem trước khách thấy gì. Lưu 1 lần cho cả quy trình → về nháp, duyệt lại thì bot mới dùng.
// Mọi chữ chèn bằng textContent (h()); biểu tượng dựng bằng createElementNS từ bảng hình cố định bên dưới.

// replaceChildren tự đổi null thành chữ "null" → lọc ô trống trước khi đặt con
let chuaLuu = null;   // () => true khi màn đang mở có thay đổi chưa lưu (route() hỏi trước khi rời)
const datCon = (el, ...con) => el.replaceChildren(...con.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
const fmtSo = (x) => Number(x || 0).toLocaleString("vi-VN");
// Biểu tượng nét (kiểu lucide): p = path d, c = circle cx,cy,r, r = rect x,y,w,h,rx
const ICON = {
  msg: ["p:M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.8-.8L3 21l1.9-5.2A8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5z"],
  ai: ["p:M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z", "p:M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z"],
  clock: ["c:12,12,9", "p:M12 7v5l3 2"],
  shield: ["p:M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z", "p:m9 12 2 2 4-4"],
  img: ["r:3,3,18,18,2", "c:9,9,2", "p:m21 15-5-5L5 21"],
  book: ["p:M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z", "p:M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"],
  chart: ["p:M3 3v18h18", "p:m7 14 4-4 3 3 5-6"],
  search: ["c:11,11,7", "p:m20 20-3.5-3.5"],
  plus: ["p:M12 5v14M5 12h14"],
  up: ["p:m18 15-6-6-6 6"],
  down: ["p:m6 9 6 6 6-6"],
  right: ["p:m9 18 6-6-6-6"],
  text: ["p:M4 7V4h16v3M9 20h6M12 4v16"],
  user: ["c:12,8,4", "p:M4 21a8 8 0 0 1 16 0"],
  users: ["c:9,8,4", "p:M2 21a7 7 0 0 1 14 0", "p:M16 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3"],
  tag: ["p:M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z", "c:7.5,7.5,1.5"],
  comment: ["p:M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"],
  layers: ["p:m12 2 10 5-10 5L2 7z", "p:m2 17 10 5 10-5", "p:m2 12 10 5 10-5"],
  expand: ["p:M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"],
  check: ["p:M20 6 9 17l-5-5"],
  lock: ["r:5,11,14,10,2", "p:M8 11V7a4 4 0 0 1 8 0v4"],
  refresh: ["p:M21 12a9 9 0 1 1-2.6-6.4L21 8", "p:M21 3v5h-5"],
  trash: ["p:M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"],
  phone: ["r:6,2,12,20,3", "p:M11 18h2"],
  send: ["p:m22 2-7 20-4-9-9-4z", "p:M22 2 11 13"],
  doc: ["p:M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z", "p:M14 3v6h6"],
  upload: ["p:M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "p:m17 8-5-5-5 5", "p:M12 3v12"],
  flag: ["p:M4 22V4a1 1 0 0 1 1-1h11l-2 4 2 4H5"],
  power: ["p:M12 2v10", "p:M18.4 6.6a9 9 0 1 1-12.8 0"],
  copy: ["r:9,9,13,13,2", "p:M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"],
  key: ["c:7.5,15.5,5.5", "p:m21 2-9.6 9.6", "p:m15.5 7.5 3 3L22 7l-3-3"],
  link: ["p:M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7", "p:M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"],
  pause: ["r:6,4,4,16,1", "r:14,4,4,16,1"],
  play: ["p:m6 3 14 9-14 9z"],
  zap: ["p:M13 2 3 14h9l-1 8 10-12h-9z"],
  pen: ["p:M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"],
  x: ["p:M18 6 6 18M6 6l12 12"],
  left: ["p:m15 18-6-6 6-6"],
  ext: ["p:M15 3h6v6", "p:M10 14 21 3", "p:M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"],
  alert: ["p:M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h16.9a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z", "p:M12 9v4", "p:M12 17h.01"],
  gear: ["c:12,12,3", "p:M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"],
};
function ic(ten, co = 16) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [a, v] of Object.entries({ viewBox: "0 0 24 24", width: co, height: co, fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "ic" })) svg.setAttribute(a, v);
  for (const s of ICON[ten] || []) {
    const [loai, gt] = [s[0], s.slice(2)];
    const so = gt.split(",");
    const el = document.createElementNS(ns, loai === "c" ? "circle" : loai === "r" ? "rect" : "path");
    const thuoc = loai === "c" ? { cx: so[0], cy: so[1], r: so[2] } : loai === "r" ? { x: so[0], y: so[1], width: so[2], height: so[3], rx: so[4] } : { d: gt };
    for (const [a, v] of Object.entries(thuoc)) el.setAttribute(a, v);
    svg.append(el);
  }
  return svg;
}
// Thông báo nổi góc dưới (thay cho dòng chữ nhỏ dễ bị bỏ qua)
function toast(chu, loai = "") {
  let el = document.querySelector(".bt-toast");
  if (!el) { el = h("div", { class: "bt-toast", role: "status", "aria-live": "polite" }); document.body.append(el); }
  el.className = `bt-toast hien ${loai}`;
  el.textContent = chu;
  clearTimeout(toast.hen);
  toast.hen = setTimeout(() => el.classList.remove("hien"), 4200);
}
const baoLoiBot = (e) => { if (e instanceof AuthError) return showLogin(); toast(`Lỗi: ${e.message}`, "loi"); };
const nutIcon = (ten, title, fn, { tat = false, lop = "" } = {}) => h("button", { type: "button", class: `bt-icon-nut ${lop}`, title, "aria-label": title, disabled: tat, onclick: fn }, ic(ten, 15));
const chip = (lop, ...con) => h("span", { class: `bt-chip ${lop}` }, ...con);
const swBot = (bat, onDoi, nhan, tat = false) => h("label", { class: "switch" },
  h("input", { type: "checkbox", checked: !!bat, disabled: tat, "aria-label": nhan, onchange: (e) => onDoi(e.target.checked) }), h("span", { class: "slider" }));
// Ô chữ tự cao theo nội dung
function tuCao(ta, min = 60) {
  const f = () => { ta.style.height = "auto"; ta.style.height = `${Math.max(min, ta.scrollHeight + 2)}px`; };
  ta.addEventListener("input", f);
  requestAnimationFrame(f);
  return ta;
}
const TEN_MAU = "Bat-Erdene";
const thayTen = (s) => String(s || "").replaceAll("{ten_khach}", TEN_MAU);
// Khung điện thoại Messenger để xem trước
function dienThoai(tenPage, ...con) {
  return h("div", { class: "bt-dt", role: "img", "aria-label": "Xem trước trên Messenger" },
    h("div", { class: "bt-dt-dau" },
      h("span", { class: "bt-dt-av" }, (tenPage || "P").trim().charAt(0).toUpperCase()),
      h("div", { style: { minWidth: 0 } }, h("div", { class: "bt-dt-ten" }, tenPage || "Page"), h("div", { class: "bt-dt-phu" }, "Thường trả lời ngay"))),
    h("div", { class: "bt-dt-than" }, ...con),
    h("div", { class: "bt-dt-chan" }, ic("plus", 18), ic("img", 18), h("span", { class: "bt-dt-o" }, "Aa")));
}
function tinXemTruoc(x, k, anh) {
  if (x.loai === "anh") {
    const a = (anh || k?.anh || []).find((y) => y.id === x.id);
    return a ? h("div", { class: "bt-tn-anh" }, h("img", { src: urlAnh(k.id, a.id), alt: a.ten })) : null;
  }
  return (x.mn || "").trim() ? h("div", { class: "bt-tn" }, thayTen(x.mn)) : null;
}
const ghiXT = (...t) => h("div", { class: "bt-dt-ghi" }, ...t);
const dangGo = () => h("div", { class: "bt-tn bt-go", "aria-label": "Bot đang soạn" }, h("i"), h("i"), h("i"));
const CHO_NHAC = { tat_ca: "Mọi khách", chua_so: "Khách chưa có số", co_so: "Khách đã có số" };
const chepKhoiBot = (x) => (x.loai === "anh" ? { loai: "anh", id: x.id } : { loai: "chu", mn: x.mn || "", vi: x.vi || "" });
// Trả lời mẫu (docs/BOT-CHAY-THAT.md mục 7): { id: "m<hex>", ten, tu_khoa: [], noi_dung: [khối], cho, bat }
const idMau = () => `m${[...crypto.getRandomValues(new Uint8Array(5))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
const chepMau = (m) => ({ id: typeof m?.id === "string" && m.id ? m.id : idMau(), ten: String(m?.ten || ""),
  tu_khoa: Array.isArray(m?.tu_khoa) ? m.tu_khoa.map((t) => String(t)).filter((t) => t.trim()) : [],
  noi_dung: Array.isArray(m?.noi_dung) ? m.noi_dung.map(chepKhoiBot) : [],
  cho: ["tat_ca", "chua_so", "co_so"].includes(m?.cho) ? m.cho : "tat_ca", bat: m?.bat !== false });
const chuanLuat = (l) => {
  const L = { ...MAC_LUAT, ...(l || {}) };
  L.nhac = Array.isArray(l?.nhac)
    ? l.nhac.map((b) => ({ sau: 45, cho: "tat_ca", cach: "ai", goi_y: "", giam: 0, ...b, noi_dung: Array.isArray(b.noi_dung) ? b.noi_dung.map(chepKhoiBot) : [] }))
    : JSON.parse(JSON.stringify(NHAC_MAC_DINH));
  return L;
};
const XIN_SO_RE = /утас|дугаараа|дугаарыг|số điện thoại|\bsđt\b|\bsdt\b|phone number/i;   // không bắt "гэрчилгээний дугаар"
// Giá trong chữ (₮ / төг / мянга / k, số có dấu nghìn) — cùng cách đọc với máy chủ
const giaChu = (t) => [...String(t || "").matchAll(/(\d{1,3}(?:[.,\s]\d{3})+|\d{2,7})\s*(₮|төг\p{L}*|mnt\b|мянга\p{L}*|мян|k\b|к\b)?/giu)].map((m) => { const dv = (m[2] || "").toLowerCase(); let v = Number(m[1].replace(/[.,\s]/g, "")); if (/^(мянга|мян|k|к)/u.test(dv)) v *= 1000; else if (!dv && !/[.,\s]\d{3}$/.test(m[1])) return 0; return v >= 5000 && v <= 3000000 && v % 500 === 0 ? v : 0; }).filter(Boolean);
// Khách có gửi số điện thoại không — cùng cách dò với báo cáo SALE (8 số đầu 5–9, hoặc 9–12 số có mã nước; cho phép cách / gạch / chấm)
const coSoChu = (t) => [...String(t || "").matchAll(/\+?\d[\d\s.-]{6,16}\d/g)].some((m) => { const d = m[0].replace(/\D/g, ""); return (d.length === 8 && /^[5-9]/.test(d)) || (d.length > 8 && d.length <= 12); });

// Danh sách khối chữ / ảnh (tin mở đầu, tin nhắc soạn sẵn, trả lời mẫu) — như khối Nội dung của Botcake. doi() = báo có thay đổi.
// toiDa = số khối tối đa (trả lời mẫu: 8); đủ rồi thì ẩn ô "Thêm một nội dung".
function oKhoiBot(arr, k, anh, sua, doi, toiDa = Infinity) {
  const box = h("div", { class: "bt-khoi-ds" });
  let chonAnh = false;
  const baoAnh = h("span", { class: "small muted", role: "status" });
  const file = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp,image/gif", hidden: true, onchange: async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    baoAnh.textContent = "Đang tải ảnh…";
    try {
      const { blob, type } = await thuNhoAnh(f);
      const r = await fetch(`/api/kich-ban/anh?sp=${encodeURIComponent(k.id)}&ten=${encodeURIComponent(f.name.replace(/\.[^.]+$/, "").slice(0, 80))}&dung_khi=khac`,
        { method: "POST", headers: { "content-type": type }, body: blob });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Lỗi ${r.status}`);
      anh.push(j.anh); if (arr.length < toiDa) arr.push({ loai: "anh", id: j.anh.id }); chonAnh = false; baoAnh.textContent = ""; ve(); doi();
    } catch (er) { baoAnh.textContent = `Lỗi tải ảnh: ${er.message}`; }
  } });
  function ve() {
    const the = arr.map((x, i) => {
      const nut = sua ? h("div", { class: "bt-khoi-nut" },
        nutIcon("up", "Đưa lên", () => { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; ve(); doi(); }, { tat: i === 0 }),
        nutIcon("down", "Đưa xuống", () => { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; ve(); doi(); }, { tat: i === arr.length - 1 }),
        nutIcon("trash", "Xoá nội dung này", () => { arr.splice(i, 1); ve(); doi(); }, { lop: "nguy" })) : null;
      if (x.loai === "anh") {
        const a = anh.find((y) => y.id === x.id);
        return h("div", { class: "bt-khoi anh" }, h("span", { class: "bt-khoi-so" }, i + 1),
          a ? h("div", { class: "bt-khoi-anh" }, h("img", { src: urlAnh(k.id, a.id), alt: a.ten, loading: "lazy" }), h("span", { class: "small muted" }, a.ten))
            : h("p", { class: "small muted" }, "Ảnh này đã bị xoá khỏi sản phẩm — bot sẽ bỏ qua."), nut);
      }
      const ta = tuCao(h("textarea", { class: "bt-o-tn", rows: 1, maxlength: 2000, readonly: !sua, placeholder: "Tin nhắn tiếng Mông Cổ bot gửi khách…" }), 46);
      ta.value = x.mn || "";
      const dem = h("span", { class: "bt-dem" }, `${ta.value.length}/2000`);
      ta.addEventListener("input", () => { x.mn = ta.value; dem.textContent = `${ta.value.length}/2000`; });
      const vi = h("input", { type: "text", class: "bt-o-vi", maxlength: 2000, readonly: !sua, value: x.vi || "", placeholder: "Nghĩa tiếng Việt (cho người đọc — bot không gửi)" });
      vi.addEventListener("input", () => { x.vi = vi.value; });
      return h("div", { class: "bt-khoi" }, h("span", { class: "bt-khoi-so" }, i + 1),
        h("div", { class: "bt-khoi-than" }, ta, h("div", { class: "bt-khoi-chan" }, vi, dem)), nut);
    });
    datCon(box, ...the,
      arr.length || sua ? null : h("p", { class: "small muted" }, "Chưa có nội dung."),
      sua && arr.length >= toiDa ? h("p", { class: "small muted" }, `Đã đủ ${toiDa} nội dung (tối đa) — xoá bớt nếu muốn thêm.`) : null,
      sua && arr.length < toiDa ? h("div", { class: "bt-them" },
        h("div", { class: "bt-them-tieu" }, "Thêm một nội dung"),
        h("div", { class: "bt-them-luoi" },
          h("button", { type: "button", class: "bt-them-o", onclick: () => { arr.push({ loai: "chu", mn: "", vi: "" }); ve(); doi(); [...box.querySelectorAll(".bt-o-tn")].pop()?.focus(); } }, ic("text", 20), "Văn bản"),
          h("button", { type: "button", class: "bt-them-o", "aria-expanded": String(chonAnh), onclick: () => { chonAnh = !chonAnh; ve(); } }, ic("img", 20), "Ảnh có sẵn"),
          h("button", { type: "button", class: "bt-them-o", onclick: () => file.click() }, ic("upload", 20), "Tải ảnh lên"), file),
        chonAnh ? h("div", { class: "bt-chon-anh" }, ...(anh.length ? anh.map((a) => h("button", { type: "button", class: "bt-chon-anh-o", title: `Thêm ảnh “${a.ten}”`,
          onclick: () => { arr.push({ loai: "anh", id: a.id }); chonAnh = false; ve(); doi(); } }, h("img", { src: urlAnh(k.id, a.id), alt: a.ten, loading: "lazy" }), h("span", {}, a.ten)))
          : [h("p", { class: "small muted" }, "Sản phẩm chưa có ảnh — bấm Tải ảnh lên.")])) : null,
        baoAnh) : null);
  }
  ve();
  return box;
}

async function kichBanView() {
  let d = await api("/api/kich-ban");
  let qt = { ds: [], viec: null };
  const taiQt = async () => { try { qt = await api("/api/kich-ban/quy-trinh"); } catch { /* SALE chạy riêng, không có Bộ não */ } };
  await taiQt();
  const docNho = () => { try { return JSON.parse(localStorage.getItem("bt-kb") || "{}") || {}; } catch { return {}; } };
  const ts = new URLSearchParams(location.hash.split("?")[1] || "");
  const nho = docNho();
  const st = { chon: ts.get("sp") || nho.sp || null, tab: ts.get("tab") || nho.tab || "quytrinh", buoc: nho.buoc || "mo_dau", loc: "tat_ca", tim: "", moi: false, vietMoi: false };
  let canhBao = null;   // () => true khi màn đang sửa có thay đổi chưa lưu
  let kiemQt = [];      // kết quả "Kiểm tra trước khi duyệt" của quy trình đang mở
  const boQua = () => !canhBao?.() || confirm("Có thay đổi chưa lưu — bỏ đi?");
  window.onbeforeunload = () => (canhBao?.() ? true : undefined);
  chuaLuu = () => !!canhBao?.();
  const nhoLai = () => {
    try { localStorage.setItem("bt-kb", JSON.stringify({ sp: st.chon, tab: st.tab, buoc: st.buoc })); } catch { /* chế độ riêng tư */ }
    if (st.chon && location.hash.startsWith("#/kich-ban")) {
      history.replaceState(history.state, "", `#/kich-ban?sp=${encodeURIComponent(st.chon)}&tab=${st.tab}`);
      currentHash = location.hash;   // địa chỉ đổi tại chỗ, không phải chuyển màn
    }
  };
  const qtCua = (id) => qt.ds.find((x) => x.sp_id === id);
  const tenPage = (pid) => d.pages?.find((p) => p.id === pid)?.name || pid;
  const pageCua = (id) => Object.entries(d.page || {}).filter(([, g]) => g.kich_ban_id === id)
    .map(([pid, g]) => ({ id: pid, ten: tenPage(pid), che_do: g.che_do || (g.bot ? "tat_ca" : "tat") }));
  const laChung = (k) => (k?.ten || "").startsWith("📌");
  const canDuyet = (k) => k.trang_thai !== "da_duyet" || (qtCua(k.id) && qtCua(k.id).trang_thai !== "da_duyet");
  const ttSp = (k) => {
    const q = qtCua(k.id);
    if (pageCua(k.id).some((p) => p.che_do !== "tat")) return { lop: "chay", chu: "Bot đang chạy" };
    if (laChung(k)) return { lop: k.trang_thai === "da_duyet" ? "san" : "nhap", chu: k.trang_thai === "da_duyet" ? "Đã duyệt" : "Nháp" };
    if (q && k.trang_thai === "da_duyet" && q.trang_thai === "da_duyet") return { lop: "san", chu: "Sẵn sàng" };
    if (q) return { lop: "nhap", chu: "Chờ duyệt" };
    return { lop: "", chu: "Chưa có quy trình" };
  };
  const HANG = { chay: 0, san: 1, nhap: 2, "": 3 };
  const sapXep = (ds) => ds.map((k, i) => ({ k, i }))
    .sort((a, b) => (laChung(b.k) - laChung(a.k)) || (HANG[ttSp(a.k).lop] - HANG[ttSp(b.k).lop]) || a.i - b.i).map((x) => x.k);
  const LOC = { tat_ca: "Tất cả", co_qt: "Có quy trình", co_page: "Có page", can_duyet: "Chờ duyệt" };
  const thuoc = { tat_ca: () => true, co_qt: (k) => !!qtCua(k.id), co_page: (k) => pageCua(k.id).length > 0, can_duyet: canDuyet };
  // Kho học (nguồn ③) — nhớ trong lúc mở màn
  const khoNho = new Map();
  const layKho = (id, moi = false) => {
    if (moi || !khoNho.has(id)) khoNho.set(id, api(`/api/kich-ban/kho-hoc?id=${encodeURIComponent(id)}`).catch((e) => { khoNho.delete(id); throw e; }));
    return khoNho.get(id);
  };

  const listEl = h("div", { class: "bt-ds-list" });
  const locEl = h("div", { class: "bt-loc", role: "group", "aria-label": "Lọc sản phẩm" });
  const timEl = h("input", { type: "search", placeholder: "Tìm sản phẩm…", "aria-label": "Tìm sản phẩm" });
  timEl.addEventListener("input", () => { st.tim = timEl.value; veDs(); });
  const chanDs = h("div", { class: "bt-ds-chan" });
  const demSp = h("span", { class: "count" });
  const ctEl = h("div", { class: "bt-ct" });
  let dauEl = null;

  function veDs() {
    const ds = sapXep(d.kich_ban);
    demSp.textContent = `(${ds.length})`;
    datCon(locEl, ...Object.entries(LOC).map(([v, t]) => h("button", { type: "button", "aria-pressed": String(st.loc === v), onclick: () => { st.loc = v; veDs(); } },
      t, h("span", { class: "dem" }, ds.filter(thuoc[v]).length))));
    const tim = st.tim.trim().toLowerCase();
    const loc = ds.filter((k) => thuoc[st.loc](k) && (!tim || k.ten.toLowerCase().includes(tim)));
    datCon(listEl, ...(loc.length ? loc.map((k) => {
      const tt = ttSp(k);
      const pg = pageCua(k.id);
      const soAnh = (k.anh || []).length;
      return h("button", { type: "button", class: "bt-sp", "aria-current": k.id === st.chon && !st.moi ? "true" : null, onclick: () => chonSp(k.id) },
        h("span", { class: `bt-cham ${tt.lop}`, title: tt.chu }),
        h("span", { class: "bt-sp-giua" },
          h("span", { class: "bt-sp-ten" }, k.ten),
          h("span", { class: "bt-sp-phu" }, [laChung(k) ? "Dùng cho mọi page" : tt.chu, pg.length ? `${pg.length} page` : "", soAnh ? `${soAnh} ảnh` : ""].filter(Boolean).join(" · "))));
    }) : [h("p", { class: "bt-ds-trong" }, d.kich_ban.length ? "Không có sản phẩm nào khớp." : "Chưa có sản phẩm nào.")]));
    const soNhap = d.kich_ban.filter((k) => k.trang_thai !== "da_duyet").length;
    datCon(chanDs, 
      d.sua ? h("button", { class: "primary", type: "button", onclick: () => { if (!boQua()) return; st.moi = true; veDs(); veCt(); } }, ic("plus", 16), "Thêm sản phẩm") : null,
      d.duyet && soNhap ? h("button", { type: "button", class: "link bt-duyet-het", onclick: duyetHet }, `Duyệt tất cả kịch bản nháp (${soNhap})`) : null);
  }
  async function duyetHet(e) {
    const nhap = d.kich_ban.filter((k) => k.trang_thai !== "da_duyet");
    if (!confirm(`Duyệt tất cả ${nhap.length} kịch bản đang nháp? Anh nên xem qua nội dung trước khi duyệt. (Quy trình bot vẫn duyệt riêng từng sản phẩm.)`)) return;
    e.currentTarget.disabled = true;
    try {
      for (const [i, k] of nhap.entries()) { toast(`Đang duyệt ${i + 1}/${nhap.length}…`); await api("/api/kich-ban/duyet", { id: k.id }); }
      toast(`Đã duyệt ${nhap.length} kịch bản.`, "ok");
    } catch (er) { baoLoiBot(er); }
    d = await api("/api/kich-ban");
    veDs(); veCt();
  }
  function chonSp(id) {
    if (id === st.chon && !st.moi) return;
    if (!boQua()) return;
    st.chon = id; st.moi = false; st.vietMoi = false;
    nhoLai(); veDs(); veCt();
    if (window.innerWidth < 900) ctEl.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function doiTab(t) {
    if (t === st.tab) return;
    if (!boQua()) return;
    st.tab = t; nhoLai(); veCt();
  }
  const tabsCua = (k) => (laChung(k) ? [["kienthuc", "Kiến thức", "book"]]
    : [["quytrinh", "Quy trình bot", "ai"], ["kienthuc", "Kiến thức", "book"], ["anh", "Ảnh", "img", (k.anh || []).length], ["hoc", "Học từ hội thoại", "chart"]]);

  function veCt() {
    canhBao = null;
    if (st.moi) { dauEl = null; datCon(ctEl, theKienThuc(null)); return; }
    let k = d.kich_ban.find((x) => x.id === st.chon);
    if (!k) {
      k = sapXep(d.kich_ban).find((x) => !laChung(x)) || d.kich_ban[0];
      if (k) { st.chon = k.id; veDs(); }
    }
    if (!k) {
      datCon(ctEl, h("section", { class: "card bt-trong" }, h("div", { class: "bt-trong-ic" }, ic("book", 28)), h("h3", {}, "Chưa có sản phẩm nào"),
        h("p", { class: "muted" }, "Bấm “Thêm sản phẩm” rồi dán kịch bản của sản phẩm vào — bot đọc kịch bản đó để tư vấn.")));
      return;
    }
    const tabs = tabsCua(k);
    if (!tabs.some((t) => t[0] === st.tab)) st.tab = tabs[0][0];
    const than = h("div", { class: st.tab === "quytrinh" ? "bt-than qt" : "bt-than" });
    dauEl = dauSp(k, tabs);
    datCon(ctEl, dauEl, than);
    theoDoiDau();
    if (st.tab === "quytrinh") tabQuyTrinh(k, than);
    else if (st.tab === "kienthuc") datCon(than, theKienThuc(k));
    else if (st.tab === "anh") {
      datCon(than, h("section", { class: "card bt-the" },
        h("div", { class: "bt-the-dau" }, h("div", {}, h("h3", {}, "Ảnh sản phẩm"),
          h("p", { class: "small muted" }, "Xếp theo mục: AI biết ảnh nào để giới thiệu, ảnh nào báo giá, ảnh nào feedback… rồi gửi đúng lúc. Ảnh cũng dùng được trong tin mở đầu và tin nhắc."))),
        oAnhSanPham(k, d.sua, async () => { d = await api("/api/kich-ban"); veDs(); lamMoiDau(); })));
    } else datCon(than, theHoc(k));
  }
  function lamMoiDau() {
    const k = d.kich_ban.find((x) => x.id === st.chon);
    if (!k || !dauEl?.isConnected) return;
    const moi = dauSp(k, tabsCua(k));
    dauEl.replaceWith(moi);
    dauEl = moi;
    theoDoiDau();
  }
  // Điện thoại / màn thấp (trang cuộn, không có khung cố định): đầu sản phẩm dính trên cùng nhưng lùi lên đúng bằng
  // khoảng từ mép trên thẻ tới hàng tab → tên + các bước trôi đi, hàng tab đứng yên (style.css .bt-dau-card, --an)
  const dauObs = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => doDau()) : null;
  function doDau() {
    const tab = dauEl?.isConnected && dauEl.querySelector(".bt-tabs");
    if (tab) dauEl.style.setProperty("--an", `${Math.round(tab.getBoundingClientRect().top - dauEl.getBoundingClientRect().top)}px`);
  }
  function theoDoiDau() {
    dauObs?.disconnect();
    if (dauEl) dauObs?.observe(dauEl);
    doDau();
  }

  // Đầu trang sản phẩm: tên, trạng thái, page đang dùng, các bước để bật bot (bấm vào bước = làm bước đó), tab
  function dauSp(k, tabs) {
    const q = qtCua(k.id);
    const pg = pageCua(k.id);
    const chung = laChung(k);
    const ss = chung ? [] : [
      { ten: "Dán kịch bản", xong: !!(k.kich_ban || "").trim(), lam: () => doiTab("kienthuc") },
      { ten: "Quy trình bot", xong: !!q, lam: () => { st.buoc = "mo_dau"; nhoLai(); if (st.tab === "quytrinh") veCt(); else doiTab("quytrinh"); } },
      { ten: "Duyệt", xong: k.trang_thai === "da_duyet" && q?.trang_thai === "da_duyet", lam: () => duyetSp(k) },
      { ten: "Gán page", xong: pg.length > 0, lam: () => { location.hash = "#/pages"; } },
      { ten: "Bật bot", xong: pg.some((p) => p.che_do !== "tat"), lam: () => { location.hash = "#/pages"; } },
    ];
    const tiep = ss.findIndex((x) => !x.xong);
    const conLai = ss.filter((x) => !x.xong).length;
    const CHE = { tat_ca: "bot chạy", thu: "chạy thử", tat: "bot tắt" };
    return h("section", { class: "card bt-dau-card" },
      h("div", { class: "bt-dau" },
        h("div", { class: "bt-dau-trai" },
          h("h2", { class: "bt-ten" }, k.ten),
          h("div", { class: "bt-chips" },
            k.trang_thai === "da_duyet" ? chip("ok", ic("check", 12), "Kịch bản đã duyệt") : chip("warn", "Kịch bản nháp"),
            chung ? null : q ? (q.trang_thai === "da_duyet" ? chip("ok", ic("check", 12), "Quy trình đã duyệt") : chip("warn", "Quy trình nháp")) : chip("", "Chưa có quy trình"),
            chung ? chip("xanh", "Dùng cho mọi page") : pg.length
              ? pg.map((p) => chip(p.che_do === "tat" ? "" : "ok", ic("flag", 12), `${p.ten} · ${CHE[p.che_do] || p.che_do}`))
              : chip("", ic("flag", 12), "Chưa gán page"))),
        h("div", { class: "bt-dau-nut" },
          d.duyet && canDuyet(k) ? h("button", { type: "button", class: "primary", onclick: () => duyetSp(k) }, ic("check", 15), chung || !q ? "Duyệt kịch bản" : "Duyệt") : null,
          d.sua ? h("button", { type: "button", class: "nguy", title: "Xoá sản phẩm này (kịch bản, ảnh, gán page)", onclick: () => xoaSp(k) }, ic("trash", 15), "Xoá") : null)),
      ss.length ? h("ol", { class: "bt-ss", "aria-label": "Các bước để bật bot" },
        ...ss.map((x, i) => h("li", {}, h("button", { type: "button", class: `bt-ss-o ${x.xong ? "xong" : i === tiep ? "tiep" : ""}`, onclick: x.lam, title: x.xong ? "Đã xong" : "Bấm để làm bước này" },
          h("span", { class: "bt-ss-so" }, x.xong ? ic("check", 11) : String(i + 1)), x.ten))),
        h("li", { class: "bt-ss-ket" }, tiep < 0 ? "Bot đang chạy" : `Còn ${conLai} bước nữa là bật được bot`)) : null,
      h("div", { class: "bt-tabs", role: "tablist" }, ...tabs.map(([v, t, icon, dem]) => h("button", { type: "button", role: "tab", class: "bt-tab", "aria-selected": String(st.tab === v), onclick: () => doiTab(v) },
        ic(icon, 15), t, dem ? h("span", { class: "dem" }, dem) : null))));
  }
  async function xoaSp(k) {
    if (!confirm(`Xoá sản phẩm “${k.ten}”?\nXoá luôn kịch bản và ảnh; page đang gán sẽ bỏ gán và tắt bot. Không lấy lại được.`)) return;
    try {
      await api("/api/kich-ban/xoa", { id: k.id });
      canhBao = null;
      toast(`Đã xoá “${k.ten}”.`, "ok");
      d = await api("/api/kich-ban");
      st.chon = null; st.vietMoi = false;
      veDs(); veCt(); nhoLai();
    } catch (e) { baoLoiBot(e); }
  }
  async function duyetSp(k) {
    if (!d.duyet) return toast("Cần người có quyền sửa Cài đặt (quản trị) bấm duyệt.");
    const q = qtCua(k.id);
    const viec = [k.trang_thai !== "da_duyet" ? "kịch bản" : "", q && q.trang_thai !== "da_duyet" ? "quy trình bot" : ""].filter(Boolean);
    if (!viec.length) return toast(q || laChung(k) ? "Đã duyệt hết rồi." : "Chưa có quy trình bot để duyệt — làm quy trình trước.");
    if (canhBao?.()) return toast("Lưu thay đổi trước rồi hãy duyệt.");
    const doQt = q && st.tab === "quytrinh" ? kiemQt.filter((x) => x.muc === "do") : [];
    if (!confirm(`${doQt.length ? `⚠️ Quy trình còn ${doQt.length} lỗi cần sửa:\n${doQt.map((x) => `• ${x.chu}`).join("\n")}\n\n` : ""}Duyệt ${viec.join(" + ")} của “${k.ten}”? Bot sẽ dùng đúng bản này.`)) return;
    try {
      if (k.trang_thai !== "da_duyet") await api("/api/kich-ban/duyet", { id: k.id });
      if (q && q.trang_thai !== "da_duyet") await api("/api/kich-ban/quy-trinh/duyet", { id: k.id });
      toast(`Đã duyệt ${viec.join(" + ")}.`, "ok");
      d = await api("/api/kich-ban");
      await taiQt();
      veDs(); veCt();
    } catch (e) { baoLoiBot(e); }
  }

  // ---------- Tab Quy trình bot ----------
  let hoi = null;
  function theoDoiHoc() {
    clearTimeout(hoi);
    if (!qt.viec?.dang_chay) return;
    hoi = setTimeout(async () => {
      if (!ctEl.isConnected) return;
      await taiQt();
      veDs();
      if (!qt.viec?.dang_chay) toast("Bộ não viết xong — xem lại rồi duyệt.", "ok");
      if (st.tab === "quytrinh" && !st.moi) veCt(); else lamMoiDau();
      theoDoiHoc();
    }, 5000);
  }
  async function hocQt(k, coRoi) {
    if (coRoi && !confirm("Bộ não đọc hướng dẫn hiện tại + kịch bản + kho hội thoại thật rồi VIẾT LẠI bản tốt hơn (thay hướng dẫn hiện tại; tin mở đầu, nhắc lại giữ nguyên). Tiếp tục?")) return;
    if (canhBao?.() && !confirm("Thay đổi chưa lưu sẽ bị bỏ. Tiếp tục?")) return;
    try {
      const r = await api("/api/kich-ban/quy-trinh/hoc", { id: k.id });
      qt.viec = r.viec; canhBao = null;
      toast("Bộ não đang viết (2–3 phút)…");
      veCt(); theoDoiHoc();
    } catch (e) { baoLoiBot(e); }
  }
  async function tabQuyTrinh(k, than) {
    const q = qtCua(k.id);
    if (qt.viec?.dang_chay) {
      datCon(than, h("section", { class: "card bt-trong" }, h("div", { class: "bt-quay", "aria-hidden": "true" }), h("h3", {}, "Bộ não đang viết hướng dẫn cho AI…"),
        h("p", { class: "muted" }, `${qt.viec.xong || 0}/${qt.viec.tong || 1} sản phẩm · thường 2–3 phút, màn này tự cập nhật.`)));
      theoDoiHoc();
      return;
    }
    if (!q && !st.vietMoi) {
      const coPage = pageCua(k.id).length > 0;
      datCon(than, h("section", { class: "card bt-trong" },
        h("div", { class: "bt-trong-ic" }, ic("ai", 28)),
        h("h3", {}, "Sản phẩm này chưa có quy trình bot"),
        h("p", { class: "muted" }, "Quy trình = tin mở đầu bot gửi ngay khi khách nhắn tới + hướng dẫn để AI tư vấn tiếp + nhắc lại khi khách im lặng."),
        d.sua ? h("div", { class: "bt-trong-nut" },
          h("button", { type: "button", class: "bt-lua-chon", onclick: () => hocQt(k, false) }, h("span", { class: "bt-lua-ic tim" }, ic("ai", 20)), h("b", {}, "Bộ não viết nháp"),
            h("span", { class: "small muted" }, coPage ? "Đọc kịch bản + hội thoại thật 14 ngày của page đang bán" : "Đọc kịch bản (chưa gán page nên chưa có hội thoại)")),
          h("button", { type: "button", class: "bt-lua-chon", onclick: () => { st.vietMoi = true; st.buoc = "mo_dau"; veCt(); } }, h("span", { class: "bt-lua-ic" }, ic("text", 20)), h("b", {}, "Tự viết"),
            h("span", { class: "small muted" }, "Soạn tin mở đầu, dán hướng dẫn cho AI như bên Botcake")))
          : h("p", { class: "small muted" }, "Chỉ người có quyền sửa mục Page mới tạo được.")));
      return;
    }
    let full = null;
    if (q) {
      datCon(than, h("div", { class: "card bt-dang-tai" }, h("div", { class: "bt-quay", "aria-hidden": "true" }), "Đang tải quy trình…"));
      try { full = await api(`/api/kich-ban/quy-trinh?id=${encodeURIComponent(k.id)}`); }
      catch (e) { datCon(than, h("section", { class: "card" }, h("p", { class: "muted" }, `Không tải được quy trình: ${e.message}`))); return; }
      if (st.chon !== k.id || st.tab !== "quytrinh" || !than.isConnected) return;
    }
    datCon(than, trinhSua(k, full));
  }

  function trinhSua(k, q) {
    const g = JSON.parse(JSON.stringify(q?.noi_dung || {}));
    const n = { tom_tat: g.tom_tat || "", mo_dau: (g.mo_dau || []).map(chepKhoiBot), mo_dau_xin_so: (g.mo_dau_xin_so || []).map(chepKhoiBot), huong_dan_ai: g.huong_dan_ai || "", luat: chuanLuat(g.luat),
      mau_tra_loi: (Array.isArray(g.mau_tra_loi) ? g.mau_tra_loi : []).map(chepMau) };
    let goc = JSON.stringify(n);
    const anh = [...(k.anh || [])];
    const sua = !!d.sua;
    const pg = pageCua(k.id);
    const tenPg = pg[0]?.ten || k.ten;
    let ban = false;
    canhBao = () => ban;
    const luongEl = h("div", { class: "bt-luong", role: "tablist", "aria-label": "Các bước của bot" });
    const giuaEl = h("div", { class: "bt-giua" });
    const phaiEl = h("aside", { class: "bt-phai" });
    const ttLuu = h("span", { class: "bt-luu-tt", role: "status" });
    const capLuu = () => { nutLuu.disabled = !ban; nutBo.hidden = !ban; ttLuu.textContent = ban ? "● Có thay đổi chưa lưu" : ""; ttLuu.classList.toggle("ban", ban); };
    const doi = () => { ban = JSON.stringify(n) !== goc; capLuu(); veLuong(); veXT(false); veKiem(); };
    // Kiểm tra trước khi duyệt (báo cáo cải tiến 14/11): chữ giữ chỗ còn sót, giá lệch kịch bản, tin nhắc hứa giảm % mà
    // hướng dẫn cấm giảm thêm, mốc nhắc quá 24 giờ. Đỏ = nên sửa trước khi duyệt; vàng = xem lại.
    function kiemTraQt() {
      const ds = [];
      const giuCho = /\[[^\]\n]{2,60}\]/;
      const chuKhoi = (arr) => (arr || []).filter((x) => x.loai !== "anh").map((x) => x.mn || "").join("\n");
      // giá hợp lệ = giá trong kịch bản + hướng dẫn cho AI (hướng dẫn là bảng giá AI dùng); chỉ soi giá ở tin cố định bot tự gửi
      const giaKb = new Set(giaChu(`${k.kich_ban || ""}\n${k.gia || ""}\n${n.huong_dan_ai}`));
      const choGia = [["Hướng dẫn cho AI", n.huong_dan_ai, "ai", false], ["Tin mở đầu", chuKhoi(n.mo_dau), "mo_dau", true], ["Câu xin số", chuKhoi(n.mo_dau_xin_so), "mo_dau", true]];
      for (const [ten, chu, buoc, soiGia] of choGia) {
        const m = chu.match(giuCho);
        if (m) ds.push({ muc: "do", buoc, chu: `${ten} còn chữ giữ chỗ ${m[0]} — AI có thể đọc nguyên chữ này cho khách` });
        const la = soiGia ? [...new Set(giaChu(chu).filter((g) => !giaKb.has(g)))] : [];
        if (la.length && giaKb.size) ds.push({ muc: "vang", buoc, chu: `${ten} có giá ${la.map((g) => `${g.toLocaleString("vi-VN")}₮`).join(", ")} không có trong kịch bản / hướng dẫn` });
      }
      const camGiam = /дахин хямдруулахгүй|нэмэлт хямдрал өгөхгүй|дахин хямдрал/i.test(n.huong_dan_ai);
      for (const b of n.luat.nhac_lai ? n.luat.nhac : []) {
        const chu = b.cach === "co_dinh" ? chuKhoi(b.noi_dung) : `${b.goi_y || ""}${b.giam ? ` ${b.giam}%` : ""}`;
        const ten = `Tin nhắc sau ${fmtSau(b.sau)}`;
        if (giuCho.test(chu)) ds.push({ muc: "do", buoc: "nhac", chu: `${ten} còn chữ giữ chỗ trong ngoặc vuông` });
        // chỉ báo % giảm KHÔNG có trong hướng dẫn (vd 10% / 15% thêm); 50% là ưu đãi đã ghi trong hướng dẫn thì bỏ qua
        const pt = [...chu.matchAll(/(\d{1,2})\s?%/g)].find((m) => !new RegExp(`(^|\\D)${m[1]}\\s?%`).test(n.huong_dan_ai));
        if (pt && camGiam) ds.push({ muc: "do", buoc: "nhac", chu: `${ten} hứa giảm ${pt[1]}% nhưng Hướng dẫn cho AI cấm giảm thêm — khách đòi ưu đãi này thì AI sẽ từ chối (ghi bảng giá sau giảm vào hướng dẫn, hoặc bỏ % ở tin nhắc)` });
        const la = [...new Set(giaChu(chu).filter((g) => !giaKb.has(g)))];
        if (la.length && giaKb.size) ds.push({ muc: "vang", buoc: "nhac", chu: `${ten} có giá ${la.map((g) => `${g.toLocaleString("vi-VN")}₮`).join(", ")} không có trong kịch bản / hướng dẫn` });
        if (b.sau > 1440) ds.push({ muc: "vang", buoc: "nhac", chu: `${ten} quá 24 giờ — Facebook chặn (Botcake gửi mốc 36 giờ: 0 lượt thành công)` });
      }
      if (giuCho.test(k.kich_ban || "")) ds.push({ muc: "vang", buoc: "ai", chu: `Kịch bản (Kiến thức) còn chữ giữ chỗ ${(k.kich_ban.match(giuCho) || [""])[0]} — AI đọc cả kịch bản nên có thể lặp lại` });
      // Trả lời mẫu (đang bật): bot gửi nguyên văn như tin mở đầu → soi chữ giữ chỗ + giá lệch; thiếu từ khoá / nội dung thì báo
      for (const m of n.mau_tra_loi.filter((x) => x.bat)) {
        const ten = `Trả lời mẫu “${m.ten.trim() || "chưa đặt tên"}”`;
        const chu = chuKhoi(m.noi_dung);
        if (!chu.trim() && !m.noi_dung.some((x) => x.loai === "anh")) ds.push({ muc: "do", buoc: "mau", chu: `${ten} chưa có nội dung — khách hỏi trúng từ khoá sẽ không nhận được gì` });
        else if (!m.tu_khoa.length) ds.push({ muc: "vang", buoc: "mau", chu: `${ten} chưa có từ khoá — bot sẽ không bao giờ gửi mẫu này` });
        const gc = chu.match(giuCho);
        if (gc) ds.push({ muc: "do", buoc: "mau", chu: `${ten} còn chữ giữ chỗ ${gc[0]} — bot gửi nguyên văn cho khách` });
        const la = [...new Set(giaChu(chu).filter((x) => !giaKb.has(x)))];
        if (la.length && giaKb.size) ds.push({ muc: "vang", buoc: "mau", chu: `${ten} có giá ${la.map((x) => `${x.toLocaleString("vi-VN")}₮`).join(", ")} không có trong kịch bản / hướng dẫn` });
      }
      return ds;
    }
    // Nút nhỏ ở thanh Lưu + ô nổi (anh 15/11: khung mở sẵn che hết phần khác) — bấm mới mở, không đẩy nội dung
    const popKiem = h("div", { class: "bt-pop trai", hidden: true });
    const nutKiem = h("button", { type: "button", class: "bt-nut-kiem", onclick: () => { popKiem.hidden = !popKiem.hidden; popLs.hidden = true; } });
    function veKiem() {
      kiemQt = kiemTraQt();
      const soDo = kiemQt.filter((x) => x.muc === "do").length, soVang = kiemQt.length - soDo;
      nutKiem.className = `bt-nut-kiem ${soDo ? "do" : soVang ? "vang" : "ok"}`;
      datCon(nutKiem, ic(kiemQt.length ? "shield" : "check", 13), kiemQt.length ? [soDo ? `${soDo} lỗi` : "", soVang ? `${soVang} cần xem` : ""].filter(Boolean).join(" · ") : "Không thấy lỗi");
      nutKiem.title = "Kiểm tra trước khi duyệt";
      datCon(popKiem, h("div", { class: "bt-pop-dau" }, h("b", {}, "Kiểm tra trước khi duyệt"), nutIcon("plus", "Đóng", () => { popKiem.hidden = true; }, { lop: "bt-pop-dong" })),
        kiemQt.length ? h("ul", { class: "bt-kiem-ds" }, ...kiemQt.map((x) => h("li", { class: x.muc },
          h("span", {}, x.chu),
          h("button", { type: "button", class: "link", onclick: () => { popKiem.hidden = true; if (st.buoc !== x.buoc) { st.buoc = x.buoc; nhoLai(); veLuong(); veGiua(true); veXT(true); } } }, "Mở →"))))
          : h("p", { class: "small muted" }, "Không thấy lỗi nào."));
    }
    // Lịch sử phiên bản: mỗi lần lưu / Bộ não viết / duyệt có 1 bản; "Mở bản này" nạp vào màn sửa (bấm Lưu để dùng lại)
    const popLs = h("div", { class: "bt-pop phai", hidden: true });
    const TEN_HD = { sua: "Sửa", tao: "Tạo", bo_nao: "Bộ não viết", duyet: "Duyệt" };
    async function moLichSu() {
      if (!popLs.hidden) { popLs.hidden = true; return; }
      popKiem.hidden = true; popLs.hidden = false;
      datCon(popLs, h("div", { class: "bt-ls" }, "Đang tải lịch sử…"));
      try {
        const r = await api(`/api/kich-ban/quy-trinh/lich-su?id=${encodeURIComponent(k.id)}`);
        datCon(popLs, h("div", { class: "bt-ls" },
          h("div", { class: "bt-pop-dau" }, h("b", {}, "Lịch sử phiên bản"), h("span", { class: "small muted" }, "giữ 30 bản gần nhất"), nutIcon("plus", "Đóng", () => { popLs.hidden = true; }, { lop: "bt-pop-dong" })),
          (r.ds || []).length ? h("ol", { class: "bt-ls-ds" }, ...r.ds.map((x) => h("li", {},
            h("span", { class: `bt-chip ${x.hanh_dong === "duyet" ? "ok" : x.hanh_dong === "bo_nao" ? "tim" : ""}` }, TEN_HD[x.hanh_dong] || x.hanh_dong),
            h("span", {}, fmtDateTime(Date.parse(x.luc))), h("span", { class: "small muted" }, x.ai || ""),
            sua ? h("button", { type: "button", class: "link", onclick: async () => {
              if (ban && !confirm("Thay đổi chưa lưu sẽ bị thay bằng bản này. Tiếp tục?")) return;
              try {
                const b = await api(`/api/kich-ban/quy-trinh/lich-su?id=${encodeURIComponent(k.id)}&ban=${x.id}`);
                const c = b.noi_dung || {};
                n.tom_tat = c.tom_tat || ""; n.mo_dau = (c.mo_dau || []).map(chepKhoiBot); n.mo_dau_xin_so = (c.mo_dau_xin_so || []).map(chepKhoiBot);
                n.huong_dan_ai = c.huong_dan_ai || ""; n.luat = chuanLuat(c.luat); n.mau_tra_loi = (Array.isArray(c.mau_tra_loi) ? c.mau_tra_loi : []).map(chepMau);
                hd.value = n.huong_dan_ai; tom.value = n.tom_tat; capDemHd();
                ban = JSON.stringify(n) !== goc; capLuu(); veLuong(); veGiua(true); veXT(true); veKiem(); popLs.hidden = true;
                toast(`Đã mở bản ${TEN_HD[x.hanh_dong] || ""} ${fmtDateTime(Date.parse(x.luc))} — bấm Lưu quy trình để dùng lại bản này.`, "ok");
              } catch (e) { baoLoiBot(e); }
            } }, "Mở bản này") : null)))
            : h("p", { class: "small muted" }, "Chưa có bản nào (lịch sử bắt đầu ghi từ hôm nay).")));
      } catch (e) { datCon(popLs, h("div", { class: "bt-ls" }, `Không tải được lịch sử: ${e.message}`)); }
    }
    // Ô hướng dẫn cho AI + tóm tắt: tạo 1 lần, đổi bước / vẽ lại không mất chữ đang gõ
    const MAX_HD = 20000;
    const hd = h("textarea", { class: "bt-hd", rows: 22, maxlength: MAX_HD, readonly: !sua, spellcheck: "false",
      placeholder: "Dán / viết hướng dẫn cho AI (tiếng Mông Cổ), như ô Instruction của Botcake:\n1. Thông tin sản phẩm\n2. Quy tắc + giới hạn của bot\n3. Quy tắc báo giá\nCác bước (АЛХАМ 1, 2, 3…)\nFAQ, xử lý từ chối…" });
    hd.value = n.huong_dan_ai;
    const demHd = h("span", { class: "bt-dem" });
    const capDemHd = () => { demHd.textContent = `${fmtSo(hd.value.length)} / ${fmtSo(MAX_HD)}`; };
    hd.addEventListener("input", () => { n.huong_dan_ai = hd.value; capDemHd(); });
    capDemHd();
    const tom = tuCao(h("textarea", { rows: 2, maxlength: 2000, readonly: !sua, placeholder: "Vd: Chào + ảnh chuyên gia → hỏi triệu chứng → xin số → báo giá combo 2 hộp" }), 56);
    tom.value = n.tom_tat;
    tom.addEventListener("input", () => { n.tom_tat = tom.value; });
    const chen = (txt) => {
      if (hd.value.trim() && !confirm("Thay toàn bộ hướng dẫn đang có bằng nội dung mới?")) return;
      hd.value = txt; n.huong_dan_ai = txt; capDemHd(); doi(); hd.focus();
    };
    const coHocCu = ["buoc", "hoi_dap", "tu_choi", "cach_xin_so"].some((x) => (g[x] || []).length);
    const nutLuu = h("button", { class: "primary", type: "button", disabled: true, onclick: luu }, "Lưu quy trình");
    const nutBo = h("button", { type: "button", hidden: true, onclick: () => {
      if (!confirm("Bỏ các thay đổi chưa lưu?")) return;
      const c = JSON.parse(goc);
      n.tom_tat = c.tom_tat; n.mo_dau = c.mo_dau; n.mo_dau_xin_so = c.mo_dau_xin_so; n.huong_dan_ai = c.huong_dan_ai; n.luat = chuanLuat(c.luat); n.mau_tra_loi = c.mau_tra_loi || [];
      hd.value = n.huong_dan_ai; tom.value = n.tom_tat; capDemHd();
      ban = false; capLuu(); veLuong(); veGiua(); veXT(true); veKiem();
    } }, "Bỏ thay đổi");
    async function luu() {
      nutLuu.disabled = true; ttLuu.textContent = "Đang lưu…";
      const conAnh = (x) => x.loai !== "anh" || anh.some((a) => a.id === x.id);
      const luat = { ...n.luat, nhac: [...n.luat.nhac].sort((a, b) => a.sau - b.sau).map((b) => ({ ...b, noi_dung: b.noi_dung.filter(conAnh) })) };
      // mẫu chưa đặt tên → lấy từ khoá đầu làm tên (sửa thẳng vào bản đang soạn để "chưa lưu" khỏi báo sai)
      for (const m of n.mau_tra_loi) { m.ten = m.ten.trim() || m.tu_khoa[0] || "Mẫu chưa đặt tên"; }
      const mau_tra_loi = n.mau_tra_loi.map((m) => ({ ...m, noi_dung: m.noi_dung.filter(conAnh) }));
      try {
        await api("/api/kich-ban/quy-trinh/sua", { id: k.id, noi_dung: { ...g, tom_tat: n.tom_tat, mo_dau: n.mo_dau.filter(conAnh), mo_dau_xin_so: n.mo_dau_xin_so.filter(conAnh), huong_dan_ai: n.huong_dan_ai, luat, mau_tra_loi } });
        goc = JSON.stringify(n); ban = false; capLuu(); veLuong();
        if (st.buoc === "mau") veGiua();
        toast("Đã lưu quy trình — đang là nháp, duyệt thì bot mới dùng bản mới.", "ok");
        const moiTao = !q;
        await taiQt();
        st.vietMoi = false;
        veDs(); lamMoiDau();
        const q2 = qtCua(k.id);
        ttQt.replaceWith(ttQt = trangThaiQt(q2 || { trang_thai: "nhap" }));
        if (moiTao) veCt();
      } catch (e) { baoLoiBot(e); nutLuu.disabled = false; ttLuu.textContent = ""; }
    }
    const trangThaiQt = (x) => (x ? (x.trang_thai === "da_duyet" ? chip("ok", ic("check", 12), "Đã duyệt — bot đang dùng bản này") : chip("warn", "Nháp — chờ duyệt")) : chip("", "Chưa lưu lần nào"));
    let ttQt = trangThaiQt(q);
    const aiSua = q?.sua_boi ? `Sửa: ${q.sua_boi}${q.sua_luc ? ` · ${fmtDateTime(Date.parse(q.sua_luc))}` : ""}`
      : q?.tao_luc ? `Bộ não viết · ${fmtDateTime(Date.parse(q.tao_luc))}` : "";
    // Bộ thử + đề xuất sửa hướng dẫn từ Bộ não (public/bot-thu.js): 2 nút cạnh nút kiểm tra, bấm mở ngăn bên phải
    const boThu = taoBoThu({ ic, toast, api, spId: k.id, sua, baoLoi: baoLoiBot,
      layNoiDung: () => ({ huong_dan_ai: n.huong_dan_ai, mo_dau: n.mo_dau, mo_dau_xin_so: n.mo_dau_xin_so, luat: n.luat, mau_tra_loi: n.mau_tra_loi }),
      apDungHd: (txt) => { hd.value = txt; n.huong_dan_ai = txt; capDemHd(); doi(); if (st.buoc !== "ai") { st.buoc = "ai"; nhoLai(); veLuong(); veGiua(true); veXT(true); } } });
    const thanhLuu = h("div", { class: "bt-luu" },
      h("div", { class: "bt-luu-trai" }, ttQt, nutKiem, boThu.nutThu, boThu.nutDeXuat, aiSua ? h("span", { class: "small muted" }, aiSua) : null, ttLuu),
      h("div", { class: "bt-luu-nut" }, q ? h("button", { type: "button", title: "Xem / mở lại các bản đã lưu", onclick: moLichSu }, ic("clock", 14), "Lịch sử") : null,
        sua ? nutBo : null, sua ? nutLuu : h("span", { class: "small muted" }, "Chỉ xem")),
      popKiem, popLs);

    const lichNgan = () => [...n.luat.nhac].sort((a, b) => a.sau - b.sau).slice(0, 4).map((x) => fmtSau(x.sau)).join(" → ") + (n.luat.nhac.length > 4 ? " …" : "");
    const BUOC = [
      { id: "mo_dau", ten: "Tin mở đầu", icon: "msg", tom: () => `${n.mo_dau.length ? `${n.mo_dau.length} nội dung` : "Trống"}${n.mo_dau_xin_so.length ? " · chưa số → xin số" : ""}` },
      { id: "ai", ten: "AI tư vấn", icon: "ai", tom: () => (n.huong_dan_ai.trim() ? `Hướng dẫn ${fmtSo(n.huong_dan_ai.length)} ký tự` : "Chưa có hướng dẫn") },
      { id: "mau", ten: "Trả lời mẫu", icon: "zap", tom: () => {
        const ds = n.mau_tra_loi, bat = ds.filter((m) => m.bat).length;
        return !ds.length ? "Chưa có mẫu" : bat === ds.length ? `${bat} mẫu · 0đ / lượt` : `${bat}/${ds.length} mẫu bật · 0đ`;
      } },
      { id: "nhac", ten: "Nhắc lại", icon: "clock", tom: () => (n.luat.nhac_lai && n.luat.nhac.length ? `${n.luat.nhac.length} tin · ${lichNgan()}` : "Đang tắt") },
      { id: "luat", ten: "Luật & thẻ", icon: "shield", tom: () => ["Có số", n.luat.can_nguoi ? "Cần người" : "", "Sale vào"].filter(Boolean).join(" · ") },
    ];
    function veLuong() {
      datCon(luongEl, 
        h("div", { class: "bt-luong-dau" }, ic("user", 14), h("span", {}, "Khách nhắn tới")),
        ...BUOC.flatMap((b) => [h("span", { class: "bt-mui", "aria-hidden": "true" }, ic("right", 14)),
          h("button", { type: "button", role: "tab", class: `bt-buoc b-${b.id}`, "aria-selected": String(st.buoc === b.id), title: `${b.ten}: ${b.tom()}`,
            onclick: () => { if (st.buoc === b.id) return; st.buoc = b.id; nhoLai(); veLuong(); veGiua(true); veXT(true); } },
            h("span", { class: "bt-buoc-ic" }, ic(b.icon, 17)),
            h("span", { class: "bt-buoc-chu" }, h("b", {}, b.ten), h("span", {}, b.tom())))]));
    }
    // cột soạn tự cuộn (màn rộng): vẽ lại giữ nguyên chỗ đang cuộn; đổi bước thì về đầu
    function veGiua(veDau) {
      const top = giuaEl.scrollTop;
      datCon(giuaEl, st.buoc === "ai" ? theAi() : st.buoc === "mau" ? theMau() : st.buoc === "nhac" ? theNhac() : st.buoc === "luat" ? theLuat() : theModau());
      giuaEl.scrollTop = veDau ? 0 : top;
    }
    const theModau = () => h("section", { class: "card bt-the" },
      h("div", { class: "bt-the-dau" }, h("div", {}, h("h3", {}, "Tin mở đầu"),
        h("p", { class: "small muted" }, "Khách nhắn tới là bot gửi ngay, đúng nguyên văn, lần lượt từ trên xuống (lời chào → ảnh → câu hỏi / xin số). Để trống thì AI trả lời ngay từ tin đầu."))),
      oKhoiBot(n.mo_dau, k, anh, sua, doi),
      theNhanh());
    // Sau tin mở đầu rẽ 2 nhánh (anh 14/11): ĐÃ có số → AI tư vấn luôn · CHƯA có số → gửi câu xin số (cố định, 1 lần)
    const theNhanh = () => {
      const cuoi = n.mo_dau[n.mo_dau.length - 1];
      const coTheChuyen = sua && !n.mo_dau_xin_so.length && cuoi && cuoi.loai !== "anh" && XIN_SO_RE.test(cuoi.mn || "");
      return h("div", { class: "bt-nhanh" },
        h("div", { class: "bt-them-tieu" }, "Gửi xong tin mở đầu, bot rẽ 2 nhánh"),
        h("div", { class: "bt-nhanh-o co" },
          h("div", { class: "bt-nhanh-ten" }, h("span", { class: "bt-nhanh-ic" }, ic("check", 13)), "Khách ĐÃ có số → AI tư vấn luôn"),
          h("div", { class: "small muted" }, "Có số trong tin khách vừa nhắn, ở bình luận hoặc thẻ Pancake: AI trả lời ngay sau tin mở đầu, không xin số nữa.")),
        h("div", { class: "bt-nhanh-o chua" },
          h("div", { class: "bt-nhanh-ten" }, h("span", { class: "bt-nhanh-ic" }, ic("phone", 13)), "Khách CHƯA có số → gửi câu xin số"),
          h("div", { class: "small muted" }, "Gửi đúng nguyên văn, 1 lần. Khách nhắn tiếp thì AI tư vấn theo Hướng dẫn cho AI."),
          coTheChuyen ? h("button", { type: "button", class: "bt-chuyen", onclick: () => { n.mo_dau_xin_so.push(n.mo_dau.pop()); veGiua(); doi(); } },
            ic("down", 14), "Chuyển câu xin số ở cuối tin mở đầu xuống đây") : null,
          oKhoiBot(n.mo_dau_xin_so, k, anh, sua, doi)));
    };
    const theAi = () => h("section", { class: "card bt-the" },
      h("div", { class: "bt-the-dau" },
        h("div", {}, h("h3", {}, "Hướng dẫn cho AI"),
          h("p", { class: "small muted" }, "Từ tin thứ 2 của khách, AI đọc hướng dẫn này + kịch bản + hội thoại đã học rồi tự trả lời. Viết như văn bản bình thường — như ô Instruction của Botcake.")),
        sua ? h("div", { class: "bt-the-nut" },
          h("button", { type: "button", class: "bt-nut-ai", title: "Bộ não đọc kịch bản + hội thoại thật của các page bán sản phẩm này", onclick: () => hocQt(k, !!q) }, ic("ai", 15), q ? "Bộ não cải thiện" : "Bộ não viết nháp"),
          h("button", { type: "button", onclick: () => chen(khungHuongDan(k)) }, ic("doc", 15), "Mẫu"),
          coHocCu ? h("button", { type: "button", title: "Đổi phần Bộ não đã học kiểu cũ (từng bước, hỏi đáp…) thành văn bản để sửa tiếp", onclick: () => chen(huongDanTuPhanHoc(g)) }, ic("refresh", 15), "Từ phần đã học") : null) : null),
      h("div", { class: "bt-hd-khung" }, hd,
        h("div", { class: "bt-hd-chan" },
          h("div", { class: "bt-hd-anh" }, ...(anh.length ? [h("span", { class: "small muted" }, "Ảnh AI gửi được:"), ...anh.slice(0, 10).map((a) => chip("", a.ten)), anh.length > 10 ? chip("", `+${anh.length - 10}`) : null]
            : [h("span", { class: "small muted" }, "Sản phẩm chưa có ảnh — thêm ở tab Ảnh.")])),
          nutIcon("expand", "Mở rộng / thu nhỏ ô", () => hd.classList.toggle("rong")), demHd)),
      h("label", { class: "f bt-tom" }, "Tóm tắt cho người đọc (tiếng Việt — bot không đọc)", tom));

    // Trả lời mẫu (16/11, docs/BOT-CHAY-THAT.md mục 7): khách hỏi trúng từ khoá → bot gửi câu soạn sẵn, không gọi AI (0đ).
    // Mỗi mẫu gửi 1 lần / cuộc chat. Gợi ý mẫu từ kho học: câu khách hay hỏi + câu sale trả lời ra số.
    const MAX_MAU = 40, MAX_TK = 20, MAX_KHOI_MAU = 8;
    const CHO_MAU = { tat_ca: "Mọi khách", chua_so: "Khách chưa số", co_so: "Khách có số" };
    const moMau = new Set();      // id mẫu đang mở ô sửa
    const gy = { mo: false, dang: false, loi: "", ds: null, daTao: new Map() };   // gợi ý từ kho học (daTao: câu khách → id mẫu đã tạo)
    // Hư từ / từ đệm hay gặp trong câu hỏi tiếng Mông Cổ (Kirin + Latin) — bỏ khi lấy từ khoá chính
    const HU_TU = new Set(["вэ", "бэ", "уу", "үү", "юу", "юм", "бол", "байна", "байгаа", "байдаг", "байх", "гэж", "гэсэн", "гээд", "энэ", "тэр", "үүнийг", "энийг",
      "танай", "манай", "миний", "надад", "танд", "нь", "болох", "болно", "бас", "тэгээд", "тэгвэл", "одоо", "ve", "be", "uu", "yu", "yum", "bna", "baina", "bnu", "ene", "ter",
      "tanai", "manai", "bol", "gej", "odoo", "tegeed"]);
    const tuChinh = (chu) => [...new Set(String(chu || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/)
      .filter((w) => [...w].length >= 3 && !HU_TU.has(w) && !/^\d+$/.test(w)))].slice(0, 3);
    const catNgan = (s, max) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
    const theMauEl = (id) => [...giuaEl.querySelectorAll(".bt-mtl")].find((el) => el.dataset.mau === id);
    const denMau = (id, oTen) => requestAnimationFrame(() => {
      const el = theMauEl(id);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      if (oTen) el.querySelector(".bt-mtl-sua input")?.focus({ preventScroll: true });
    });
    function themMau(m) {
      if (n.mau_tra_loi.length >= MAX_MAU) { toast(`Tối đa ${MAX_MAU} mẫu cho mỗi sản phẩm.`, "loi"); return null; }
      const moi = m || { id: idMau(), ten: "", tu_khoa: [], noi_dung: [{ loai: "chu", mn: "", vi: "" }], cho: "tat_ca", bat: true };
      n.mau_tra_loi.push(moi); moMau.add(moi.id);
      veGiua(); doi();
      return moi;
    }
    function xoaMau(m) {
      if (!confirm(`Xoá trả lời mẫu “${m.ten.trim() || "chưa đặt tên"}”?`)) return;
      const i = n.mau_tra_loi.indexOf(m);
      if (i >= 0) n.mau_tra_loi.splice(i, 1);
      moMau.delete(m.id);
      for (const [c, id] of gy.daTao) if (id === m.id) gy.daTao.delete(c);
      veGiua(); doi();
    }
    const doiMoMau = (m) => { if (moMau.has(m.id)) moMau.delete(m.id); else moMau.add(m.id); veGiua(); };
    // Gợi ý từ kho học: GET /api/kich-ban/kho-hoc/cau-hay-gap → { cau: [{ chu, so_lan, vi_du_tra_loi, ra_so }] }
    async function taiGoiY() {
      gy.dang = true; gy.loi = ""; veGiua();
      try {
        const res = await fetch(`/api/kich-ban/kho-hoc/cau-hay-gap?id=${encodeURIComponent(k.id)}&n=30`);
        if (res.status === 401) throw new AuthError();
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(res.status === 404 && (!j.error || j.error === "Không tìm thấy") ? "Máy chủ chưa có phần gợi ý từ kho học." : j.error || `Lỗi ${res.status}`);
        gy.ds = (Array.isArray(j.cau) ? j.cau : []).filter((c) => c && String(c.chu || "").trim());
      } catch (e) {
        if (e instanceof AuthError) { gy.dang = false; return showLogin(); }
        gy.loi = /failed to fetch|networkerror|load failed/i.test(e.message) ? "Mất kết nối tới máy chủ — kiểm tra mạng rồi thử lại." : e.message;
      }
      gy.dang = false;
      if (st.buoc === "mau" && giuaEl.isConnected) veGiua();
    }
    const moGoiY = () => { gy.mo = !gy.mo; if (gy.mo && !gy.ds && !gy.dang) taiGoiY(); else veGiua(); };
    function taoTuGoiY(c) {
      const m = themMau({ id: idMau(), ten: catNgan(c.chu, 40), tu_khoa: tuChinh(c.chu),
        noi_dung: [{ loai: "chu", mn: String(c.vi_du_tra_loi || "").trim().slice(0, 2000), vi: "" }], cho: "tat_ca", bat: true });
      if (!m) return;
      gy.daTao.set(c.chu, m.id); veGiua();
      toast(`Đã tạo mẫu “${m.ten}” ở cuối danh sách — xem lại từ khoá, nội dung rồi bấm Lưu quy trình.`, "ok");
    }
    const dongGoiY = (c) => {
      const pt = c.ra_so === undefined || c.ra_so === null || c.ra_so === "" ? null : Math.round(Number(c.ra_so) <= 1 ? Number(c.ra_so) * 100 : Number(c.ra_so));
      const idTao = gy.daTao.get(c.chu);
      const daTao = idTao && n.mau_tra_loi.some((m) => m.id === idTao);
      const tk = tuChinh(c.chu);
      const coMau = !daTao && n.mau_tra_loi.find((m) => m.tu_khoa.some((t) => tk.includes(t.toLowerCase())));
      return h("li", { class: "bt-gy-dong" },
        h("div", { class: "bt-gy-giua" },
          h("div", { class: "bt-gy-cau" }, c.chu),
          h("div", { class: "bt-gy-so" },
            h("span", {}, `${fmtSo(c.so_lan)} lần hỏi`),
            Number.isFinite(pt) ? h("span", { class: pt >= 25 ? "tot" : "" }, `${pt}% ra số`) : null,
            coMau ? chip("xanh", `Đã có mẫu “${catNgan(coMau.ten || coMau.tu_khoa[0] || "…", 24)}”`) : null),
          c.vi_du_tra_loi ? h("div", { class: "bt-gy-tl" }, h("span", { class: "bt-gy-nhan" }, "Sale trả lời tốt nhất"), h("span", { class: "bt-gy-tl-chu" }, c.vi_du_tra_loi))
            : h("div", { class: "small muted" }, "Chưa có câu sale trả lời ra số — tạo mẫu rồi tự viết nội dung.")),
        sua ? (daTao
          ? h("button", { type: "button", class: "bt-gy-nut xong", title: "Đến mẫu vừa tạo", onclick: () => { moMau.add(idTao); veGiua(); denMau(idTao); } }, ic("check", 14), "Đã tạo")
          : h("button", { type: "button", class: "bt-gy-nut", disabled: n.mau_tra_loi.length >= MAX_MAU, onclick: () => taoTuGoiY(c) }, ic("plus", 14), "Tạo mẫu")) : null);
    };
    const khungGoiY = () => h("div", { class: "bt-gy", role: "region", "aria-label": "Gợi ý trả lời mẫu từ kho học" },
      h("div", { class: "bt-gy-dau" },
        h("div", { class: "bt-gy-tieu" }, h("b", {}, "Câu khách hay hỏi"), h("span", { class: "small muted" }, "từ hội thoại thật của các page bán sản phẩm này — bấm Tạo mẫu rồi sửa lại cho gọn")),
        nutIcon("x", "Đóng gợi ý", () => { gy.mo = false; veGiua(); })),
      gy.dang ? h("div", { class: "bt-dang-tai bt-gy-cho" }, h("div", { class: "bt-quay", "aria-hidden": "true" }), "Đang lấy câu khách hay hỏi…")
        : gy.loi ? h("div", { class: "bt-gy-loi", role: "alert" }, ic("alert", 15),
          h("div", {}, h("b", {}, "Chưa lấy được gợi ý"), h("div", { class: "small" }, gy.loi), h("div", { class: "small" }, "Anh vẫn bấm “Thêm mẫu” để tự soạn được.")),
          h("button", { type: "button", onclick: taiGoiY }, ic("refresh", 13), "Thử lại"))
        : !gy.ds?.length ? h("p", { class: "small muted bt-gy-trong" }, "Kho học chưa có câu hay gặp cho sản phẩm này (cần page đang bán sản phẩm + Bộ não đã học hội thoại, mỗi đêm 02:30). Anh bấm “Thêm mẫu” để tự soạn.")
        : h("ol", { class: "bt-gy-ds" }, ...gy.ds.map(dongGoiY)));
    // Ô từ khoá: gõ rồi Enter (hoặc dấu phẩy) thành chip; Backspace ở ô trống bỏ chip cuối; rời ô mà còn chữ thì cũng thêm
    const oTuKhoa = (m, khiDoi = () => {}) => {
      const box = h("div", { class: "bt-tk-o" });
      const chips = h("span", { class: "bt-tk-ds" });
      const o = h("input", { type: "text", class: "bt-tk-nhap", maxlength: 60, readonly: !sua, "aria-label": "Thêm từ khoá", enterkeyhint: "enter", autocomplete: "off", spellcheck: "false" });
      const ve = () => {
        datCon(chips, ...m.tu_khoa.map((t, i) => h("span", { class: "bt-tk" }, h("span", { class: "bt-tk-chu" }, t),
          sua ? h("button", { type: "button", class: "bt-tk-xoa", title: `Bỏ từ khoá “${t}”`, "aria-label": `Bỏ từ khoá “${t}”`, onclick: () => { m.tu_khoa.splice(i, 1); ve(); doi(); o.focus(); } }, ic("x", 12)) : null)));
        o.hidden = !sua || m.tu_khoa.length >= MAX_TK;
        o.placeholder = m.tu_khoa.length ? "Thêm từ khoá…" : "Gõ từ khoá rồi Enter, vd: үнэ";
        khiDoi();
      };
      const them = () => {
        const moi = o.value.split(/[,;\n]/).map((x) => x.replace(/\s+/g, " ").trim().slice(0, 60)).filter(Boolean);
        o.value = "";
        let co = false;
        for (const t of moi) {
          if (m.tu_khoa.length >= MAX_TK) { toast(`Mỗi mẫu tối đa ${MAX_TK} từ khoá.`, "loi"); break; }
          if (m.tu_khoa.some((x) => x.toLowerCase() === t.toLowerCase())) continue;
          m.tu_khoa.push(t); co = true;
        }
        if (co) { ve(); doi(); }
      };
      o.addEventListener("keydown", (e) => {
        if (e.isComposing) return;
        if (e.key === "Enter" || e.key === ",") { e.preventDefault(); them(); }
        else if (e.key === "Backspace" && !o.value && m.tu_khoa.length) { m.tu_khoa.pop(); ve(); doi(); }
      });
      o.addEventListener("blur", () => { if (o.value.trim()) them(); });
      box.addEventListener("click", (e) => { if (e.target === box || e.target === chips) o.focus(); });
      box.append(chips, o);
      ve();
      return box;
    };
    // Xem trước gọn trong thẻ mẫu: tối đa 2 tin chữ (Mông Cổ + dòng dịch Việt mờ) + ảnh nhỏ
    const xemMau = (m) => {
      const chu = m.noi_dung.filter((x) => x.loai !== "anh" && (x.mn || "").trim());
      const anhM = m.noi_dung.filter((x) => x.loai === "anh").map((x) => anh.find((a) => a.id === x.id)).filter(Boolean);
      if (!chu.length && !anhM.length) return h("p", { class: "bt-mtl-thieu" }, ic("alert", 13), "Chưa có nội dung — bấm sửa để soạn câu bot gửi.");
      return h("div", { class: "bt-mtl-xt" },
        ...chu.slice(0, 2).map((x) => h("div", { class: "bt-mtl-tin" }, h("div", { class: "bt-mtl-mn" }, thayTen(x.mn)), (x.vi || "").trim() ? h("div", { class: "bt-mtl-vi" }, x.vi) : null)),
        chu.length > 2 || anhM.length ? h("div", { class: "bt-mtl-anh" },
          ...anhM.slice(0, 5).map((a) => h("img", { src: urlAnh(k.id, a.id), alt: a.ten, title: a.ten, loading: "lazy" })),
          anhM.length > 5 ? h("span", { class: "bt-mtl-them" }, `+${anhM.length - 5} ảnh`) : null,
          chu.length > 2 ? h("span", { class: "bt-mtl-them" }, `+${chu.length - 2} tin chữ`) : null) : null);
    };
    const theMotMau = (m) => {
      const mo = moMau.has(m.id);
      const ten = m.ten.trim() || "Mẫu chưa đặt tên";
      const cho = h("select", { class: "bt-mtl-cho", "aria-label": `Gửi mẫu “${ten}” cho`, title: "Mẫu này gửi cho khách nào", disabled: !sua, onchange: (e) => { m.cho = e.target.value; doi(); } },
        ...Object.entries(CHO_MAU).map(([v, t]) => h("option", { value: v, selected: m.cho === v }, t)));
      const dau = h("div", { class: "bt-mtl-dau" },
        h("button", { type: "button", class: "bt-mtl-ten", "aria-expanded": String(mo), title: mo ? "Thu gọn" : "Mở để sửa", onclick: () => doiMoMau(m) },
          h("span", { class: "bt-mtl-ic", "aria-hidden": "true" }, ic("zap", 14)), h("b", { class: m.ten.trim() ? "" : "muted" }, ten), m.bat ? null : chip("", "Đang tắt")),
        h("div", { class: "bt-mtl-nut" },
          h("label", { class: "bt-mtl-gui" }, h("span", {}, "Gửi cho"), cho),
          swBot(m.bat, (v) => { m.bat = v; veGiua(); doi(); }, `Bật trả lời mẫu “${ten}”`, !sua),
          nutIcon(mo ? "up" : "pen", mo ? "Thu gọn" : sua ? "Sửa mẫu" : "Xem mẫu", () => doiMoMau(m), { lop: mo ? "mo" : "" }),
          sua ? nutIcon("trash", "Xoá mẫu", () => xoaMau(m), { lop: "nguy" }) : null));
      if (!mo) {
        return h("div", { class: `bt-mtl ${m.bat ? "" : "tat"}`, "data-mau": m.id }, dau,
          h("div", { class: "bt-mtl-than" },
            m.tu_khoa.length ? h("div", { class: "bt-mtl-tk" }, h("span", { class: "bt-mtl-nhan" }, "Khi khách gõ"), ...m.tu_khoa.map((t) => h("span", { class: "bt-tk" }, h("span", { class: "bt-tk-chu" }, t))))
              : h("p", { class: "bt-mtl-thieu" }, ic("alert", 13), "Chưa có từ khoá — bot không gửi mẫu này."),
            xemMau(m)));
      }
      const oTen = h("input", { type: "text", maxlength: 80, value: m.ten, readonly: !sua, placeholder: "Vd: Hỏi giá · Hỏi ship · Cách dùng" });
      oTen.addEventListener("input", () => { m.ten = oTen.value; });
      const demTk = h("span", { class: "bt-dem" }, `${m.tu_khoa.length}/${MAX_TK}`);
      const demKhoi = h("span", { class: "bt-dem" }, `${m.noi_dung.length}/${MAX_KHOI_MAU} nội dung`);
      return h("div", { class: `bt-mtl mo ${m.bat ? "" : "tat"}`, "data-mau": m.id }, dau,
        h("div", { class: "bt-mtl-sua" },
          h("label", { class: "f" }, "Tên mẫu", h("span", { class: "bt-mtl-goi" }, " — cho người đọc, bot không gửi"), oTen),
          h("div", { class: "bt-mtl-o" },
            h("div", { class: "bt-mtl-o-ten" }, "Từ khoá khách hay gõ", demTk),
            oTuKhoa(m, () => { demTk.textContent = `${m.tu_khoa.length}/${MAX_TK}`; }),
            h("p", { class: "small muted" }, "Gõ từ rồi Enter. Ghi cả chữ Kirin lẫn chữ Latin khách hay gõ (vd: үнэ · une · хэд вэ). Khớp cả đuôi từ: “үнэ” khớp “үнэтэй”, “үнээ”.")),
          h("div", { class: "bt-mtl-o" },
            h("div", { class: "bt-mtl-o-ten" }, "Bot gửi", demKhoi),
            oKhoiBot(m.noi_dung, k, anh, sua, () => { doi(); demKhoi.textContent = `${m.noi_dung.length}/${MAX_KHOI_MAU} nội dung`; }, MAX_KHOI_MAU)),
          h("div", { class: "bt-mtl-chan" }, h("button", { type: "button", onclick: () => doiMoMau(m) }, ic("check", 14), "Xong"))));
    };
    const theMau = () => {
      const ds = n.mau_tra_loi;
      const du = ds.length >= MAX_MAU;
      return h("section", { class: "card bt-the" },
        h("div", { class: "bt-the-dau" },
          h("div", {}, h("h3", {}, "Trả lời mẫu"),
            h("p", { class: "small muted" }, "Khách hỏi trúng từ khoá (giá, ship, cách dùng…) → bot gửi ngay câu soạn sẵn, không tốn tiền AI. Mỗi mẫu gửi 1 lần cho mỗi khách — khách hỏi lại thì AI trả lời.")),
          sua ? h("div", { class: "bt-the-nut" },
            h("button", { type: "button", class: `bt-nut-gy ${gy.mo ? "mo" : ""}`, "aria-expanded": String(gy.mo), onclick: moGoiY }, ic("book", 15), "Gợi ý từ kho học"),
            h("button", { type: "button", class: "primary", disabled: du, title: du ? `Tối đa ${MAX_MAU} mẫu` : null, onclick: () => { const m = themMau(); if (m) denMau(m.id, true); } }, ic("plus", 15), "Thêm mẫu")) : null),
        gy.mo ? khungGoiY() : null,
        ds.length ? h("div", { class: "bt-mtl-ds" }, ...ds.map(theMotMau))
          : gy.mo ? null : h("div", { class: "bt-trong nho bt-mtl-trong" }, h("div", { class: "bt-trong-ic" }, ic("zap", 24)), h("b", {}, "Chưa có trả lời mẫu"),
            h("p", { class: "small muted" }, sua ? "Bấm “Gợi ý từ kho học” để xem câu khách hỏi nhiều nhất kèm câu sale trả lời ra số — bấm Tạo mẫu là có ngay. Hoặc “Thêm mẫu” để tự soạn." : "Sản phẩm này chưa có mẫu nào.")),
        h("ul", { class: "bt-mtl-luat" },
          h("li", {}, "Chỉ dùng sau tin mở đầu; tin khách dài quá 15 từ thì để AI trả lời."),
          h("li", {}, "Nhiều mẫu cùng khớp → bot lấy mẫu có từ khoá dài nhất."),
          h("li", {}, "Thử ngay ở khung Chat thử: gõ câu có từ khoá, tin trả lời mẫu có ghi “Trả lời mẫu · 0đ”.")));
    };

    const moNhac = new WeakSet();
    const theNhac = () => {
      const L = n.luat;
      L.nhac.sort((a, b) => a.sau - b.sau);
      return h("section", { class: "card bt-the" },
        h("div", { class: "bt-the-dau" },
          h("div", {}, h("h3", {}, "Nhắc lại khi khách không trả lời"),
            h("p", { class: "small muted" }, "Tính từ tin khách nhắn cuối; khách trả lời là dừng chuỗi nhắc. Thêm bao nhiêu mốc cũng được (tối đa 30), mỗi mốc 1 nội dung. Viết {ten_khach} để gọi tên khách.")),
          swBot(L.nhac_lai, (v) => { L.nhac_lai = v; veGiua(); doi(); }, "Bật nhắc lại", !sua)),
        h("div", { class: "bt-so-bc" }, h("span", { class: "small muted" }, "Botcake của anh:"),
          chip("", "Nhắc thường → 0,2–1% để lại số"), chip("ok", "Ảnh feedback mốc 10 giờ → 2,8%"), chip("ok", "Ưu đãi cuối mốc 23 giờ → 3,8%")),
        !L.nhac_lai ? h("p", { class: "bt-tat" }, "Đang tắt — khách im lặng thì bot không nhắn thêm.")
          : h("div", { class: "bt-tl" },
            ...L.nhac.map((b) => mocNhac(b)),
            sua && L.nhac.length < 30 ? h("div", { class: "bt-moc them" },
              h("span"), h("span", { class: "bt-moc-truc" }, h("span", { class: "bt-moc-cham" })),
              h("button", { type: "button", class: "bt-them-moc", onclick: () => {
                const cuoi = L.nhac.reduce((m, x) => Math.max(m, x.sau), 0);
                const b = { sau: cuoi ? Math.min(10080, cuoi + 60) : 60, cho: "tat_ca", cach: "co_dinh", goi_y: "", giam: 0, noi_dung: [{ loai: "chu", mn: "", vi: "" }] };
                L.nhac.push(b); moNhac.add(b); veGiua(); doi();
              } }, ic("plus", 15), "Thêm tin nhắc")) : null));
    };
    const mocNhac = (b) => {
      const mo = moNhac.has(b);
      const gioEl = h("span", {}, `Sau ${fmtSau(b.sau)}`);
      const quaGio = b.sau > 1380;
      const tomNd = b.cach === "co_dinh"
        ? (() => {
          const chu = b.noi_dung.find((x) => x.loai === "chu" && (x.vi || x.mn || "").trim());
          const soAnh = b.noi_dung.filter((x) => x.loai === "anh").length;
          return `${chu ? (chu.vi || chu.mn) : soAnh ? "" : "Chưa có nội dung"}${soAnh ? `${chu ? " · " : ""}${soAnh} ảnh` : ""}`;
        })()
        : `${b.goi_y || "Nhắc theo đúng điều khách đang hỏi dở"}${b.giam ? ` · ưu đãi ${b.giam}%` : ""}`;
      const tieu = h("button", { type: "button", class: "bt-moc-tom", "aria-expanded": String(mo), onclick: () => { if (mo) moNhac.delete(b); else moNhac.add(b); veGiua(); } },
        chip(b.cho === "co_so" ? "ok" : b.cho === "chua_so" ? "warn" : "", CHO_NHAC[b.cho] || "Mọi khách"),
        chip(b.cach === "co_dinh" ? "xanh" : "tim", b.cach === "co_dinh" ? "Soạn sẵn" : "AI viết"),
        h("span", { class: "bt-moc-nd" }, tomNd),
        ic(mo ? "up" : "down", 15));
      let than = null;
      if (mo) {
        const laGio = b.sau >= 60 && b.sau % 60 === 0;
        const soEl = h("input", { type: "number", min: 1, max: 10080, value: laGio ? b.sau / 60 : b.sau, "aria-label": "Sau bao lâu", disabled: !sua });
        const dv = h("select", { "aria-label": "Đơn vị", disabled: !sua }, h("option", { value: "phut", selected: !laGio }, "phút"), h("option", { value: "gio", selected: laGio }, "giờ"));
        const cb = h("div", { class: "bt-canh-bao", hidden: !quaGio }, "⚠️ Quá 24 giờ kể từ tin khách cuối — Facebook có thể chặn tin này (Botcake vẫn để mốc 36 giờ).");
        const cap = () => { const v = Number(soEl.value) || 0; b.sau = Math.min(10080, Math.max(5, dv.value === "gio" ? v * 60 : v)); gioEl.textContent = `Sau ${fmtSau(b.sau)}`; cb.hidden = b.sau <= 1380; };
        soEl.addEventListener("input", cap);
        soEl.addEventListener("change", () => { cap(); veGiua(); doi(); });
        dv.addEventListener("change", () => { cap(); veGiua(); doi(); });
        const cho = h("select", { "aria-label": "Gửi cho", disabled: !sua, onchange: (e) => { b.cho = e.target.value; veGiua(); doi(); } },
          ...Object.entries(CHO_NHAC).map(([v, t]) => h("option", { value: v, selected: b.cho === v }, t)));
        const cach = h("div", { class: "bt-seg", role: "radiogroup", "aria-label": "Cách nhắc" },
          ...[["co_dinh", "Soạn sẵn chữ / ảnh"], ["ai", "AI viết theo cuộc chat"]].map(([v, t]) => h("button", { type: "button", role: "radio",
            "aria-checked": String((b.cach === "co_dinh" ? "co_dinh" : "ai") === v), disabled: !sua,
            onclick: () => { b.cach = v; if (v === "co_dinh" && !b.noi_dung.length) b.noi_dung.push({ loai: "chu", mn: "", vi: "" }); veGiua(); doi(); } }, v === "ai" ? ic("ai", 14) : ic("text", 14), t)));
        const giam = h("input", { type: "number", min: 0, max: 50, value: b.giam || 0, disabled: !sua, "aria-label": "% ưu đãi", class: "bt-so-nho" });
        giam.addEventListener("input", () => { b.giam = Math.min(50, Math.max(0, Number(giam.value) || 0)); });
        const goiY = tuCao(h("textarea", { rows: 2, maxlength: 500, readonly: !sua, placeholder: "Gợi ý cho AI, vd: gửi 1–2 ảnh feedback khách dùng thật, hỏi khách còn băn khoăn gì" }), 56);
        goiY.value = b.goi_y || "";
        goiY.addEventListener("input", () => { b.goi_y = goiY.value; });
        than = h("div", { class: "bt-moc-than" },
          h("div", { class: "bt-moc-dk" },
            h("div", { class: "bt-dk" }, h("span", {}, "Khách không trả lời sau"), h("span", { class: "bt-dk-o" }, soEl, dv)),
            h("div", { class: "bt-dk" }, h("span", {}, "Gửi cho"), cho),
            sua ? nutIcon("trash", "Xoá tin nhắc này", () => { if (!confirm("Xoá tin nhắc này?")) return; n.luat.nhac.splice(n.luat.nhac.indexOf(b), 1); veGiua(); doi(); }, { lop: "nguy" }) : null),
          cb, cach,
          b.cach === "co_dinh" ? oKhoiBot(b.noi_dung, k, anh, sua, doi)
            : h("div", { class: "bt-moc-ai" }, goiY,
              h("div", { class: "bt-dk-o" }, h("span", { class: "small" }, "Ưu đãi được phép nói"), giam, h("span", { class: "small muted" }, "% — 0 = không nói ưu đãi, bot không tự bịa giảm giá"))));
      }
      return h("div", { class: `bt-moc ${mo ? "mo" : ""}` },
        h("div", { class: "bt-moc-gio" }, ic("clock", 14), gioEl),
        h("div", { class: "bt-moc-truc" }, h("span", { class: `bt-moc-cham ${quaGio ? "canh" : ""}` })),
        h("div", { class: "bt-moc-the" }, tieu, than));
    };
    // Xin số điện thoại (anh 14/11): đã có số → không xin, tư vấn + chốt đơn; chưa có số → AI xin theo kiểu chọn ở đây,
    // khách lờ đi thì xin tối đa N lần (tính cả câu xin số trong tin mở đầu), sau đó chỉ xin lại khi khách hỏi giá / muốn mua.
    const theLuat = () => {
      const L = n.luat;
      const kw = tuCao(h("textarea", { rows: 2, maxlength: 1000, readonly: !sua, placeholder: "Mỗi dòng 1 từ tiếng Mông Cổ, vd: цус гарах" }), 56);
      kw.value = L.tu_khoa_can_nguoi || "";
      kw.addEventListener("input", () => { L.tu_khoa_can_nguoi = kw.value; });
      const khoa = (ten, mo) => h("div", { class: "bt-luat" }, h("span", { class: "bt-luat-ic" }, ic("lock", 15)),
        h("div", { class: "bt-luat-giua" }, h("div", { class: "bt-luat-ten" }, ten), h("div", { class: "small muted" }, mo)), chip("", "Luôn bật"));
      return h("section", { class: "card bt-the" },
        h("div", { class: "bt-the-dau" }, h("div", {}, h("h3", {}, "Luật & thẻ"), h("p", { class: "small muted" }, "Máy tự làm theo luật — không để AI tự quyết."))),
        khoa("Khách cho số → gắn thẻ “ĐÃ CÓ SỐ”, AI vẫn tư vấn đến khi chốt đơn", "Cách tư vấn, cách hỏi, khi nào xin số: viết trong Hướng dẫn cho AI (bước AI tư vấn)."),
        h("div", { class: "bt-luat" }, h("span", { class: "bt-luat-ic" }, ic("tag", 15)),
          h("div", { class: "bt-luat-giua" },
            h("div", { class: "bt-luat-ten" }, "Triệu chứng nặng / khiếu nại → gắn thẻ “CẦN NGƯỜI”"),
            h("div", { class: "small muted" }, "Bot vẫn trả lời theo hướng dẫn; thẻ để sale vào xem."),
            L.can_nguoi ? h("label", { class: "f bt-kw" }, "Từ khoá thêm cho sản phẩm này", kw) : null),
          swBot(L.can_nguoi, (v) => { L.can_nguoi = v; veGiua(); doi(); }, "Gắn thẻ CẦN NGƯỜI", !sua)),
        khoa("Bot chỉ dừng khi sale nhắn vào cuộc chat", "Dừng ở đúng khách đó; sale không nhắn nữa thì tự bật lại (số phút chỉnh ở Cài đặt bot)."),
        khoa("Chỉ trả lời trong 24 giờ kể từ tin khách gần nhất", "Quy định của Facebook — vi phạm có thể bị khoá page."),
        canOpen("caidatbot") ? h("a", { class: "bt-lien-ket", href: "#/cai-dat-bot" }, ic("gear", 15), "Thẻ Pancake, bình luận, giờ chạy, khi sale vào → Cài đặt bot", ic("right", 14)) : null);
    };

    // Chat thử (như ô "Xem thử" của Botcake): gõ như khách → tin đầu: bot gửi tin mở đầu; tin sau: AI trả lời theo bản ĐANG SOẠN
    // (chưa lưu cũng được) + kịch bản + câu sale thật đã ra số. Không lưu, không nhắn khách thật.
    const chat = [];      // { ai: khach | bot | anh | ghi | the | ly | mau | loi, chu, vi?, id?, ten? }
    const daMau = [];     // id trả lời mẫu đã gửi trong cuộc chat thử này (gửi lên da_mau để mẫu không lặp)
    let choAI = false;
    let hienVi = true;
    const dtThan = h("div", { class: "bt-dt-than", "aria-live": "polite" });
    const oNhap = h("input", { type: "text", class: "bt-dt-nhap", maxlength: 1000, disabled: !sua, "aria-label": "Tin nhắn thử (giả làm khách)",
      placeholder: sua ? "Gõ như khách rồi Enter…" : "Cần quyền sửa mục Page để chat thử" });
    oNhap.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); gui(); } });
    const nutGui = h("button", { type: "button", class: "bt-dt-gui", title: "Gửi", "aria-label": "Gửi", disabled: !sua, onclick: () => gui() }, ic("send", 18));
    const dtChat = h("div", { class: "bt-dt" },
      h("div", { class: "bt-dt-dau" },
        h("span", { class: "bt-dt-av" }, (tenPg || "P").trim().charAt(0).toUpperCase()),
        h("div", { style: { minWidth: 0 } }, h("div", { class: "bt-dt-ten" }, tenPg || "Page"), h("div", { class: "bt-dt-phu" }, "Thường trả lời ngay"))),
      dtThan,
      h("div", { class: "bt-dt-chan" }, oNhap, nutGui));
    const nutVi = h("button", { type: "button", "aria-pressed": "true", title: "Hiện / ẩn nghĩa tiếng Việt dưới tin bot", onclick: () => { hienVi = !hienVi; nutVi.setAttribute("aria-pressed", String(hienVi)); veChat(); } }, "Tiếng Việt");
    const nutLai = h("button", { type: "button", title: "Xoá cuộc chat thử, bắt đầu lại", onclick: () => { if (choAI) return; chat.length = 0; daMau.length = 0; veChat(); oNhap.focus(); } }, ic("refresh", 13), "Làm lại");
    const chatDau = h("div", { class: "bt-chat-dau" }, h("span", { class: "bt-xt-tieu" }, ic("phone", 14), "Chat thử"), h("span", { class: "bt-chat-nut" }, nutVi, nutLai));
    const daChat = () => chat.some((x) => x.ai === "khach");
    // Như Messenger thật (anh 14/11): chưa nhắn gì → khung trống; khách gửi → bot gửi LẦN LƯỢT từng tin (có "đang nhập…"),
    // khung luôn bám theo tin mới nhất ở dưới. Vẽ thêm từng tin (không vẽ lại cả khung) để ảnh không tải lại, không nhảy.
    const goEl = dangGo();
    const ngu = (ms) => new Promise((r) => setTimeout(r, ms));
    const ganDay = () => dtThan.scrollHeight - dtThan.scrollTop - dtThan.clientHeight < 160;
    const cuonXuong = () => { dtThan.scrollTop = dtThan.scrollHeight; };
    const capNut = () => { oNhap.disabled = !sua || choAI; nutGui.disabled = !sua || choAI; };
    function nutCho(x) {
      if (x.ai === "khach") return [h("div", { class: "bt-tn khach" }, x.chu)];
      if (x.ai === "bot") return [h("div", { class: "bt-tn" }, thayTen(x.chu)), hienVi && x.vi ? h("div", { class: "bt-tn-vi" }, x.vi) : null].filter(Boolean);
      if (x.ai === "anh") {
        const el = tinXemTruoc({ loai: "anh", id: x.id }, k, anh);
        if (!el) return [ghiXT(`[ảnh “${x.ten}” đã bị xoá]`)];
        const img = el.querySelector("img");
        let day = true;
        img.addEventListener("load", () => { if (day) cuonXuong(); });
        requestAnimationFrame(() => { day = ganDay(); });
        return [el];
      }
      if (x.ai === "the") return [h("div", { class: "bt-dt-the" }, ic("tag", 11), `Gắn thẻ “${x.chu}”`)];
      if (x.ai === "ly") return [h("div", { class: "bt-dt-ly" }, h("b", {}, "Vì sao AI trả lời vậy: "), x.chu,
        h("span", { class: "bt-dt-ly-phu" }, ` · ${x.mau ? `dựa ${x.mau} câu sale thật đã ra số` : "chưa có câu sale thật để học"} · ${Math.round((x.ms || 0) / 1000)} giây`))];
      if (x.ai === "mau") return [h("div", { class: "bt-dt-mau", title: "Bot gửi câu soạn sẵn, không gọi AI" }, ic("zap", 11), `Trả lời mẫu: ${x.chu || "?"} · 0đ`)];
      if (x.ai === "loi") return [h("div", { class: "bt-dt-loi" }, x.chu)];
      return [ghiXT(x.chu)];
    }
    const manTrong = () => h("div", { class: "bt-dt-trong" },
      h("span", { class: "bt-dt-av lon" }, (tenPg || "P").trim().charAt(0).toUpperCase()),
      h("b", {}, tenPg || "Page"), h("span", { class: "small" }, "Thường trả lời ngay"),
      h("p", {}, sua ? "Gõ tin như khách ở ô dưới để thử bot: tin đầu → bot gửi tin mở đầu, các tin sau → trả lời mẫu nếu trúng từ khoá, còn lại AI trả lời theo hướng dẫn đang soạn." : "Chỉ người có quyền sửa mục Page mới chat thử được."));
    function veChat() {
      if (!daChat()) { datCon(dtThan, manTrong()); capNut(); return; }
      datCon(dtThan, ...chat.flatMap(nutCho), choAI ? goEl : null);
      cuonXuong(); capNut();
    }
    // Gửi lần lượt: tin chữ / ảnh có "đang nhập…" trước (lâu hơn chút với tin dài), ghi chú / thẻ hiện ngay
    async function phat(ds) {
      for (const x of ds) {
        if (x.ai === "bot" || x.ai === "anh") {
          dtThan.append(goEl); cuonXuong();
          await ngu(x.ai === "anh" ? 650 : Math.min(1500, 450 + (x.chu || "").length * 6));
          goEl.remove();
        }
        chat.push(x);
        dtThan.append(...nutCho(x));
        cuonXuong();
      }
    }
    async function gui() {
      const chu = oNhap.value.trim();
      if (!chu || choAI || !sua) return;
      oNhap.value = "";
      choAI = true; capNut();
      if (!daChat()) datCon(dtThan);          // bỏ màn trống, bắt đầu cuộc chat
      const dau = !daChat();
      const x0 = { ai: "khach", chu };
      chat.push(x0); dtThan.append(...nutCho(x0)); cuonXuong();
      const conKhoi = (ds) => ds.filter((x) => (x.loai === "anh" ? anh.some((a) => a.id === x.id) : (x.mn || "").trim()))
        .map((x) => { if (x.loai !== "anh") return { ai: "bot", chu: x.mn, vi: x.vi || "" }; const a = anh.find((y) => y.id === x.id); return { ai: "anh", id: a.id, ten: a.ten }; });
      const moDau = conKhoi(n.mo_dau), xinSo = conKhoi(n.mo_dau_xin_so);
      const coSo = chat.some((x) => x.ai === "khach" && coSoChu(x.chu));
      let goiAI = !dau;
      if (dau) {
        await ngu(350);
        if (moDau.length) await phat([{ ai: "ghi", chu: "Bot gửi tin mở đầu (đúng nguyên văn)" }, ...moDau]);
        if (coSo) { await phat([{ ai: "ghi", chu: "Khách đã có số → AI tư vấn luôn" }]); goiAI = true; }
        else if (xinSo.length) await phat([{ ai: "ghi", chu: "Khách chưa có số → gửi câu xin số" }, ...xinSo, { ai: "ghi", chu: "Khách nhắn tiếp → AI trả lời" }]);
        else if (moDau.length) await phat([{ ai: "ghi", chu: "Khách nhắn tiếp → AI trả lời" }]);
        else goiAI = true;
      }
      if (goiAI) {
        dtThan.append(goEl); cuonXuong();
        const ra = [];
        try {
          const tin = chat.filter((x) => ["khach", "bot", "anh"].includes(x.ai)).map((x) => (x.ai === "anh" ? { ai: "bot", chu: `[Ảnh: ${x.ten}]` } : { ai: x.ai, chu: x.chu }));
          const r = await api("/api/kich-ban/thu-chat", { id: k.id, tin, da_mau: [...daMau],
            noi_dung: { huong_dan_ai: n.huong_dan_ai, mo_dau: n.mo_dau, mo_dau_xin_so: n.mo_dau_xin_so, luat: n.luat, mau_tra_loi: n.mau_tra_loi } });
          // Trả lời mẫu: r.mau = { id, ten } (không gọi AI); trả lời AI: r.mau = số câu sale thật đã dựa vào
          const mauTl = r.mau && typeof r.mau === "object" && r.mau.id ? r.mau : null;
          (r.tin || []).forEach((t, i) => ra.push({ ai: "bot", chu: t, vi: r.dich?.[i] || "" }));
          for (const a of r.anh || []) ra.push({ ai: "anh", id: a.id, ten: a.ten });
          for (const t of r.the || []) if (!chat.some((x) => x.ai === "the" && x.chu === t)) ra.push({ ai: "the", chu: t });
          if (mauTl) {
            if (!daMau.includes(mauTl.id)) daMau.push(mauTl.id);
            ra.push({ ai: "mau", chu: mauTl.ten || n.mau_tra_loi.find((m) => m.id === mauTl.id)?.ten || "" });
          } else if (r.ghi_chu) ra.push({ ai: "ly", chu: r.ghi_chu, mau: typeof r.mau === "number" ? r.mau : 0, ms: r.ms });
          if (r.kiem?.length) ra.push({ ai: "loi", chu: `⚠️ Máy kiểm (bot thật sẽ KHÔNG gửi câu này, gắn CẦN NGƯỜI): ${r.kiem.join(" · ")}` });
        } catch (e) {
          if (e instanceof AuthError) return showLogin();
          ra.push({ ai: "loi", chu: `Không trả lời được: ${e.message}` });
        }
        goEl.remove();
        await phat(ra);
      }
      choAI = false; capNut(); oNhap.focus();
    }

    // Cột phải: chat thử (tin mở đầu, AI tư vấn) · chuỗi nhắc xem trước (nhắc lại) · thẻ bot gắn (luật)
    let xtDang = null;
    function veXT(ep) {
      if (st.buoc === "mo_dau" || st.buoc === "ai" || st.buoc === "mau") {
        if (ep || xtDang !== st.buoc) { xtDang = st.buoc; datCon(phaiEl, chatDau, dtChat); if (!choAI) veChat(); }
        return;
      }
      if (st.buoc === "luat") { xtDang = st.buoc; datCon(phaiEl, theThe()); return; }
      xtDang = st.buoc;
      const con = [ghiXT("… khách chat rồi im lặng …")];
      if (!n.luat.nhac_lai || !n.luat.nhac.length) con.push(ghiXT("Nhắc lại đang tắt"));
      else for (const b of [...n.luat.nhac].sort((a, c) => a.sau - c.sau)) {
        con.push(ghiXT(ic("clock", 11), `Sau ${fmtSau(b.sau)} · ${CHO_NHAC[b.cho] || "Mọi khách"}`));
        if (b.cach === "co_dinh") {
          const tin = b.noi_dung.map((x) => tinXemTruoc(x, k, anh)).filter(Boolean);
          con.push(...(tin.length ? tin : [h("div", { class: "bt-tn rong" }, "(chưa có nội dung)")]));
        } else con.push(h("div", { class: "bt-tn ai" }, ic("ai", 12), `AI viết: ${b.goi_y || "nhắc theo đúng điều khách đang hỏi dở"}${b.giam ? ` (ưu đãi ${b.giam}%)` : ""}`));
      }
      const cuCuon = phaiEl.querySelector(".bt-dt-than")?.scrollTop;
      const dt = dienThoai(tenPg, ...con);
      datCon(phaiEl, h("div", { class: "bt-xt-tieu" }, ic("phone", 14), "Chuỗi nhắc khách thấy trên Messenger"), dt);
      if (!ep && cuCuon != null) dt.querySelector(".bt-dt-than").scrollTop = cuCuon;
    }
    const theThe = () => h("section", { class: "card bt-the bt-the-nho" },
      h("h3", {}, "Thẻ bot gắn trên Pancake"),
      h("div", { class: "bt-the-ds" }, chip("ok", ic("tag", 12), "ĐÃ CÓ SỐ"), n.luat.can_nguoi ? chip("warn", ic("tag", 12), "CẦN NGƯỜI") : null, chip("do", ic("tag", 12), "BOT LỖI")),
      h("p", { class: "small muted" }, "Tên thẻ đổi được ở Cài đặt bot › Thẻ Pancake."),
      h("h3", { class: "bt-h3-cach" }, "Khi sale nhắn vào"),
      h("p", { class: "small muted" }, "Bot dừng ngay ở khách đó để sale chat tiếp. Sale không nhắn nữa thì bot tự bật lại sau số phút đặt ở Cài đặt bot (Botcake đang để 30 phút)."));

    // thanh lưu nằm ở cột trái (dính đáy khi cuộn) → không che ô gõ của chat thử bên phải
    const wrap = h("div", { class: "bt-qt-wrap" }, luongEl, h("div", { class: "bt-qt" }, h("div", { class: "bt-trai" }, giuaEl, thanhLuu), phaiEl));
    let hen = null;
    wrap.addEventListener("input", (e) => { if (e.target.closest?.(".bt-dt")) return; clearTimeout(hen); hen = setTimeout(doi, 200); });
    veLuong(); veGiua(); veXT(true); veKiem();
    return wrap;
  }

  // ---------- Tab Học từ hội thoại ----------
  function theHoc(k) {
    const box = h("div", { class: "bt-hoc" }, h("div", { class: "card bt-dang-tai" }, h("div", { class: "bt-quay", "aria-hidden": "true" }), "Đang tải kho học…"));
    const ve = (kho) => {
      if (!box.isConnected && box.parentNode === null && st.tab !== "hoc") return;
      if (!kho.so_page) {
        datCon(box, h("section", { class: "card bt-trong" }, h("div", { class: "bt-trong-ic" }, ic("chart", 28)), h("h3", {}, "Chưa có hội thoại để học"),
          h("p", { class: "muted" }, "Gán sản phẩm này cho page đang bán nó — Bộ não tự quét hội thoại Pancake mỗi đêm 02:30, học câu sale trả lời ra số / ra đơn."),
          canOpen("pages") ? h("a", { class: "btn primary", href: "#/pages" }, ic("flag", 15), "Gán page") : null));
        return;
      }
      const o = (so, ten, lop = "") => h("div", { class: `bt-kpi ${lop}` }, h("div", { class: "bt-kpi-so" }, so), h("div", { class: "small muted" }, ten));
      const gia = kho.gia || {};
      datCon(box, 
        h("section", { class: "card bt-the" },
          h("div", { class: "bt-the-dau" },
            h("div", {}, h("h3", {}, "Học từ hội thoại Pancake"),
              h("p", { class: "small muted" }, `${kho.so_page} page · quét lúc ${kho.lan_cuoi ? fmtDateTime(Date.parse(kho.lan_cuoi)) : "chưa quét"} · tự quét mỗi đêm 02:30`)),
            d.sua ? h("button", { type: "button", onclick: async (e) => {
              const b = e.currentTarget; b.disabled = true; b.lastChild.textContent = "Đang quét…";
              try { await api("/api/kich-ban/kho-hoc/cap-nhat", {}); ve(await layKho(k.id, true)); toast("Đã quét xong.", "ok"); }
              catch (er) { baoLoiBot(er); b.disabled = false; b.lastChild.textContent = "Quét ngay"; }
            } }, ic("refresh", 15), h("span", {}, "Quét ngay")) : null),
          h("div", { class: "bt-kpis" },
            o(fmtSo(kho.hoi_thoai), "hội thoại"),
            o(fmtSo(kho.cap), "cặp khách hỏi → sale trả lời"),
            o(fmtSo(kho.cap_ra_so), "câu trả lời đã ra số", "ok"),
            o(`${fmtSo(kho.ra_don_giao)} / ${fmtSo(kho.ra_don_huy)}`, "chat ra đơn giao / huỷ")),
          gia.lech?.length ? h("div", { class: "bt-canh-bao" }, `⚠️ Sale hay báo giá không có trong kịch bản: ${gia.lech.map((x) => `${fmtSo(x.gia)}₮ (${x.so_lan} lần)`).join(", ")}. Giá trong kịch bản: ${(gia.kich_ban || []).map((x) => `${fmtSo(x)}₮`).join(", ")}.`)
            : gia.sale?.length ? h("p", { class: "small bt-ok" }, ic("check", 13), ` Giá sale báo trong chat khớp kịch bản (${(gia.kich_ban || []).map((x) => `${fmtSo(x)}₮`).join(", ")}).`) : null),
        kho.noi_bat?.length ? h("section", { class: "card bt-the" },
          h("h3", {}, "Câu trả lời ra số dùng nhiều nhất"),
          h("p", { class: "small muted" }, "Khi khách hỏi điều tương tự, bot tra những câu này (ưu tiên cuộc chat ra đơn giao)."),
          h("ol", { class: "bt-mau-ds" }, ...kho.noi_bat.map((x) => h("li", { class: "bt-mau" },
            x.vi_du_khach ? h("div", { class: "bt-mau-hoi" }, ic("user", 12), h("span", {}, x.vi_du_khach)) : null,
            h("div", { class: "bt-tn" }, x.tra_loi),
            h("div", { class: "small muted" }, `${fmtSo(x.so_lan)} lần`))))) : null);
    };
    layKho(k.id).then(ve).catch((e) => datCon(box, h("section", { class: "card" }, h("p", { class: "muted" }, `Không tải được: ${e.message}`))));
    return box;
  }

  // ---------- Tab Kiến thức (kịch bản sản phẩm) / thêm sản phẩm mới ----------
  function theKienThuc(k) {
    const moi = !k;
    const sua = !!d.sua;
    const ten = h("input", { type: "text", value: k?.ten || "", placeholder: "VD: Con lăn Bách Mộc Plus", maxlength: 120, readonly: !sua });
    const gia = h("input", { type: "text", value: k?.gia || "", placeholder: "VD: 89.000₮ · combo 2 hộp 159.000₮", maxlength: 200, readonly: !sua });
    const nn = h("select", { disabled: !sua }, ...Object.entries(NGON_NGU).map(([v, t]) => h("option", { value: v, selected: (k?.ngon_ngu || "mn") === v }, t)));
    const kb = h("textarea", { class: "bt-kb", rows: 22, readonly: !sua, placeholder: "Dán nguyên kịch bản (copy cả sheet Excel): thông tin sản phẩm, giá, quy trình tư vấn, xử lý từ chối…" });
    kb.value = k?.kich_ban || "";
    const dem = h("span", { class: "bt-dem" });
    const capDem = () => { dem.textContent = `${fmtSo(kb.value.length)} ký tự`; };
    kb.addEventListener("input", capDem);
    capDem();
    const gc = tuCao(h("textarea", { rows: 2, readonly: !sua, placeholder: "Ghi chú nội bộ (bot không đọc)" }), 56);
    gc.value = k?.ghi_chu || "";
    const giaTri = () => JSON.stringify([ten.value, gia.value, nn.value, kb.value, gc.value]);
    const goc = giaTri();
    canhBao = () => giaTri() !== goc;
    const ttLuu = h("span", { class: "bt-luu-tt", role: "status" });
    const nutLuu = h("button", { class: "primary", type: "button", disabled: !moi, onclick: async () => {
      if (!ten.value.trim()) { toast("Nhập tên sản phẩm."); ten.focus(); return; }
      nutLuu.disabled = true; ttLuu.textContent = "Đang lưu…";
      try {
        const r = await api("/api/kich-ban/luu", { ...(k?.id ? { id: k.id } : {}), ten: ten.value, gia: gia.value, ngon_ngu: nn.value, kich_ban: kb.value, ghi_chu: gc.value,
          // giữ các ô chi tiết cũ (nếu có) khi sửa
          ...(k ? { khuyen_mai: k.khuyen_mai, cong_dung: k.cong_dung, cach_dung: k.cach_dung, khong_nen_dung: k.khong_nen_dung, buoc: k.buoc, hoi_dap: k.hoi_dap, tu_choi: k.tu_choi, chinh_sach: k.chinh_sach } : {}) });
        canhBao = null;
        toast(k?.trang_thai === "da_duyet" ? "Đã lưu — kịch bản về nháp, cần duyệt lại." : moi ? "Đã thêm sản phẩm — làm tiếp quy trình bot." : "Đã lưu kịch bản.", "ok");
        d = await api("/api/kich-ban");
        if (moi) { st.moi = false; st.chon = r.kich_ban?.id || st.chon; st.tab = r.kich_ban && !laChung(r.kich_ban) ? "quytrinh" : "kienthuc"; nhoLai(); }
        if (k) khoNho.delete(k.id);
        veDs(); veCt();
      } catch (e) { baoLoiBot(e); nutLuu.disabled = false; ttLuu.textContent = ""; }
    } }, moi ? "Thêm sản phẩm" : "Lưu kịch bản");
    const giaBox = h("div", {});
    if (k && !laChung(k)) layKho(k.id).then((kho) => {
      const lech = kho?.gia?.lech || [];
      if (lech.length) datCon(giaBox, h("div", { class: "bt-canh-bao" }, `⚠️ Sale hay báo giá KHÔNG có trong kịch bản: ${lech.map((x) => `${fmtSo(x.gia)}₮ (${x.so_lan} lần)`).join(", ")}. Bot chỉ báo giá theo kịch bản — sửa giá ở đây nếu đã đổi.`));
    }).catch(() => {});
    const form = h("section", { class: "card bt-the" },
      h("div", { class: "bt-the-dau" }, h("div", {}, h("h3", {}, moi ? "Thêm sản phẩm" : "Kiến thức sản phẩm"),
        h("p", { class: "small muted" }, "Bot đọc toàn bộ kịch bản này để tư vấn: thông tin, giá, cách dùng, xử lý từ chối. Sửa xong là về nháp, duyệt lại thì bot mới dùng."))),
      h("div", { class: "bt-luoi-3" },
        h("label", { class: "f" }, "Tên sản phẩm", ten),
        h("label", { class: "f" }, "Giá / combo", gia),
        h("label", { class: "f" }, "Bot trả lời bằng", nn)),
      giaBox,
      h("label", { class: "f" }, h("span", { class: "bt-nhan-dem" }, "Kịch bản", dem), kb),
      h("label", { class: "f" }, "Ghi chú", gc),
      sua ? h("div", { class: "bt-luu" }, h("div", { class: "bt-luu-trai" }, ttLuu),
        h("div", { class: "bt-luu-nut" }, moi ? h("button", { type: "button", onclick: () => { st.moi = false; canhBao = null; veDs(); veCt(); } }, "Huỷ") : null, nutLuu)) : null);
    form.addEventListener("input", () => { const b = canhBao?.(); ttLuu.textContent = b ? "● Có thay đổi chưa lưu" : ""; ttLuu.classList.toggle("ban", !!b); nutLuu.disabled = !b && !moi; });
    return h("div", { class: "bt-kt" }, form,
      !moi && sua ? h("section", { class: "card bt-nguy-khu" },
        h("div", {}, h("b", {}, "Xoá sản phẩm"), h("div", { class: "small muted" }, "Page đang gán sẽ bỏ gán và tắt bot. Không lấy lại được.")),
        h("button", { type: "button", class: "nguy", onclick: () => xoaSp(k) }, ic("trash", 15), "Xoá")) : null);
  }

  veDs();
  veCt();
  nhoLai();
  theoDoiHoc();
  document.body.classList.add("bt-full");   // khung cố định, từng vùng tự cuộn (style.css)
  render(
    topbar("kichban"),
    h("div", { class: "bt-wrap" },
      h("aside", { class: "card bt-ds" },
        h("div", { class: "bt-ds-dau" },
          h("div", { class: "bt-ds-tieu" }, h("h2", {}, "Sản phẩm"), demSp),
          h("div", { class: "bt-tim" }, ic("search", 15), timEl),
          locEl),
        listEl, chanDs),
      ctEl),
  );
}


// ── Ảnh của sản phẩm: tải lên (ảnh lớn thu nhỏ còn cạnh dài 1600px), đặt tên + lúc gửi, xoá. Ảnh hiện qua /api/kich-ban/anh (cùng nguồn).
function oAnhSanPham(k, sua, onDoi) {
  // Ảnh theo MỤC (anh 14/11): chọn mục → tải ảnh lên thì ảnh thuộc mục đó; kéo ảnh thả vào tên mục khác để chuyển;
  // kéo file từ máy thả vào khung ảnh = tải vào mục đang chọn. AI đọc mục + tên ảnh để gửi đúng lúc.
  const box = h("div", { class: "bt-anh" });
  const bao = h("span", { class: "small muted", role: "status" });
  const loiApi = async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Lỗi ${r.status}`); return j; };
  let anh = [...(k.anh || [])];
  const mucCua = (a) => (DUNG_KHI[a.dung_khi] ? a.dung_khi : "khac");
  let muc = (() => { try { const m = localStorage.getItem("bt-anh-muc"); if (DUNG_KHI[m]) return m; } catch { /* riêng tư */ } return "gioi_thieu"; })();
  let moMenu = null;      // id ảnh đang mở menu "Chuyển mục"
  let keoAnh = null;      // id ảnh đang kéo
  const guiSua = async (a, thayDoi, chu = "Đã lưu ảnh.") => {
    try {
      await loiApi(await fetch("/api/kich-ban/anh/sua", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sp: k.id, id: a.id, ...thayDoi }) }));
      Object.assign(a, thayDoi); toast(chu, "ok"); onDoi?.();
    } catch (er) { toast(`Lỗi: ${er.message}`, "loi"); }
  };
  const chuyen = async (a, v) => { moMenu = null; if (mucCua(a) === v) return ve(); await guiSua(a, { dung_khi: v }, `Đã chuyển “${a.ten}” sang mục ${DUNG_KHI[v]}.`); ve(); };
  async function taiLen(files) {
    const ds = [...files].filter((f) => /^image\/(jpeg|png|webp|gif)$/.test(f.type));
    if (!ds.length) return toast("Chỉ nhận ảnh JPG, PNG, WEBP, GIF.", "loi");
    let loi = false;
    for (const [i, f] of ds.entries()) {
      bao.textContent = `Đang tải ảnh ${i + 1}/${ds.length} vào mục ${DUNG_KHI[muc]}…`;
      try {
        const { blob, type } = await thuNhoAnh(f);
        const r = await fetch(`/api/kich-ban/anh?sp=${encodeURIComponent(k.id)}&ten=${encodeURIComponent(f.name.replace(/\.[^.]+$/, "").slice(0, 80))}&dung_khi=${muc}`,
          { method: "POST", headers: { "content-type": type }, body: blob });
        anh.push((await loiApi(r)).anh);
      } catch (er) { bao.textContent = `Lỗi: ${er.message}`; loi = true; break; }
    }
    if (!loi) { bao.textContent = ""; toast(`Đã tải ${ds.length} ảnh vào mục ${DUNG_KHI[muc]}.`, "ok"); }
    ve(); onDoi?.();
  }
  const chonFile = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp,image/gif", multiple: true, hidden: true,
    onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; if (f.length) taiLen(f); } });
  function ve() {
    const dem = (v) => anh.filter((a) => mucCua(a) === v).length;
    const trongMuc = anh.filter((a) => mucCua(a) === muc);
    const chip = ([v, t]) => {
      const nut = h("button", { type: "button", class: "bt-anh-muc", "aria-pressed": String(muc === v), title: sua ? "Bấm để xem / tải ảnh vào mục này · kéo ảnh thả vào đây để chuyển mục" : null,
        onclick: () => { muc = v; moMenu = null; try { localStorage.setItem("bt-anh-muc", v); } catch { /* riêng tư */ } ve(); } },
        t, h("span", { class: "dem" }, dem(v)));
      if (sua) {
        nut.addEventListener("dragover", (e) => { if (keoAnh) { e.preventDefault(); nut.classList.add("keo"); } });
        nut.addEventListener("dragleave", () => nut.classList.remove("keo"));
        nut.addEventListener("drop", (e) => { e.preventDefault(); nut.classList.remove("keo"); const a = anh.find((x) => x.id === keoAnh); keoAnh = null; if (a) chuyen(a, v); });
      }
      return nut;
    };
    const the = (a) => {
      const hinh = h("img", { src: urlAnh(k.id, a.id), alt: a.ten, loading: "lazy", draggable: sua ? "true" : "false" });
      if (sua) {
        hinh.addEventListener("dragstart", (e) => { keoAnh = a.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", a.ten); });
        hinh.addEventListener("dragend", () => { keoAnh = null; });
      }
      return h("div", { class: "bt-anh-o" },
        h("div", { class: "bt-anh-hinh" }, hinh,
          sua ? h("div", { class: "bt-anh-nut" },
            nutIcon("layers", "Chuyển sang mục khác", () => { moMenu = moMenu === a.id ? null : a.id; ve(); }, { lop: moMenu === a.id ? "mo" : "" }),
            nutIcon("trash", "Xoá ảnh", async () => {
              if (!confirm(`Xoá ảnh “${a.ten}”?`)) return;
              try { await loiApi(await fetch("/api/kich-ban/anh/xoa", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sp: k.id, id: a.id }) })); anh = anh.filter((x) => x.id !== a.id); toast("Đã xoá ảnh.", "ok"); ve(); onDoi?.(); }
              catch (er) { toast(`Lỗi: ${er.message}`, "loi"); }
            }, { lop: "nguy" })) : null,
          moMenu === a.id ? h("div", { class: "bt-anh-menu", role: "menu" }, h("div", { class: "bt-anh-menu-tieu" }, "Chuyển sang mục"),
            ...Object.entries(DUNG_KHI).filter(([v]) => v !== mucCua(a)).map(([v, t]) => h("button", { type: "button", role: "menuitem", onclick: () => chuyen(a, v) }, t))) : null),
        sua ? h("input", { type: "text", value: a.ten, maxlength: 80, "aria-label": "Tên ảnh (AI gửi theo tên này)", onchange: (e) => guiSua(a, { ten: e.target.value }) })
          : h("div", { class: "bt-anh-ten" }, a.ten));
    };
    const luoi = h("div", { class: "bt-anh-luoi" },
      sua ? h("button", { type: "button", class: "bt-anh-them", onclick: () => chonFile.click() }, ic("upload", 22),
        h("b", {}, `Tải ảnh vào mục “${DUNG_KHI[muc]}”`), h("span", { class: "small muted" }, "Chọn nhiều ảnh, hoặc kéo ảnh từ máy thả vào đây")) : null,
      ...trongMuc.map(the));
    if (sua) {
      luoi.addEventListener("dragover", (e) => { if (!keoAnh && [...(e.dataTransfer?.types || [])].includes("Files")) { e.preventDefault(); luoi.classList.add("keo"); } });
      luoi.addEventListener("dragleave", (e) => { if (!luoi.contains(e.relatedTarget)) luoi.classList.remove("keo"); });
      luoi.addEventListener("drop", (e) => { if (keoAnh) return; e.preventDefault(); luoi.classList.remove("keo"); if (e.dataTransfer.files?.length) taiLen(e.dataTransfer.files); });
    }
    datCon(box,
      h("div", { class: "bt-anh-mucs", role: "group", "aria-label": "Mục ảnh" }, ...Object.entries(DUNG_KHI).map(chip)),
      sua ? h("p", { class: "small muted bt-anh-goi-y" }, "Ảnh tải lên thuộc mục đang chọn. Muốn chuyển mục: kéo ảnh thả vào tên mục ở trên, hoặc bấm nút ", ic("layers", 12), " trên ảnh.") : null,
      bao, chonFile, luoi,
      trongMuc.length ? null : h("p", { class: "small muted bt-anh-trong" }, sua ? `Mục “${DUNG_KHI[muc]}” chưa có ảnh.` : `Mục “${DUNG_KHI[muc]}” chưa có ảnh.`));
  }
  ve();
  return box;
}

// ---------- ⚙️ Cài đặt bot (theo cách Botcake đang chạy page tai — bỏ phần sự kiện quảng cáo) ----------
// Chung cho mọi page; bố cục như trang cài đặt Botcake: cột trái các mục, bên phải nội dung mục đang chọn, thanh lưu dính đáy.
// Chế độ chạy từng page (Tắt / Chỉ người thử / Mọi khách) chọn ở màn Page. Xem: quyền mục Page; sửa: quyền sửa Cài đặt.
// ── Bot chạy thật (15/11): mục "Chạy bot" + "Hội thoại" trong Cài đặt bot. API theo docs/BOT-CHAY-THAT.md mục 2–3.
const CHE_DO_BOT = { tat: "Tắt", thu: "Chỉ người thử", tat_ca: "Mọi khách" };
const BO_QUA_LY_DO = { nguoi_thu: "page đang chạy thử, khách không phải người thử", ngoai_gio: "ngoài giờ chạy", khong_quang_cao: "khách không đến từ quảng cáo",
  ty_le: "ngoài % khách bot nhận (đang bật dần)", het_tran_chi_phi: "đã chạm trần chi phí AI hôm nay — chuyển sale", chua_co_khoa: "chưa nhập API key cho bot", sale_giu: "sale đang giữ cuộc chat", chua_duyet: "quy trình chưa duyệt", tat_khan: "bot đang tắt khẩn" };
const NHAC_BO_LY_DO = { co_so: "khách đã có số", sale_giu: "sale đang giữ cuộc chat", qua_gio: "quá 24 giờ từ tin khách cuối (Facebook không cho nhắn)", qua_24h: "quá 24 giờ từ tin khách cuối (Facebook không cho nhắn)",
  khach_tra_loi: "khách đã nhắn lại", tat_khan: "bot đang tắt khẩn", tat: "bot đã tắt ở page", ngoai_gio: "ngoài giờ chạy" };
const lyDo = (bang, v) => bang[v] || String(v).replace(/_/g, " ");
// Nhóm sự kiện để lọc + màu chấm: tra_loi xanh · co_so xanh lá · can_nguoi cam · sale tím · loi đỏ · bo_qua xám
const NHOM_SK = { tra_loi: "Bot trả lời", co_so: "Có số", can_nguoi: "Cần người", sale: "Sale / tạm dừng", loi: "Lỗi / bị chặn", bo_qua: "Không nhận" };
const LOAI_SK = {
  khach_nhan: "khach", mo_dau: "tra_loi", xin_so: "tra_loi", ai_tra_loi: "tra_loi", mau_tra_loi: "tra_loi", nhac: "tra_loi", nhac_ai: "tra_loi", binh_luan: "tra_loi",
  co_so: "co_so", can_nguoi: "can_nguoi", sale_vao: "sale", bat_lai: "sale", tam_dung: "sale", kiem_chan: "loi", loi: "loi", bo_qua: "bo_qua", nhac_bo: "bo_qua",
};
const giayMs = (ms) => (ms >= 60000 ? `${Math.round(ms / 60000)} phút` : `${(Math.round(ms / 100) / 10).toLocaleString("vi-VN")} giây`);
const fmtUsd = (x) => `$${Number(x || 0).toFixed(Number(x || 0) >= 10 ? 1 : 2)}`;
// "vừa xong" / "5 phút trước" / "3 giờ trước" / "14/11 09:16" (giờ máy đang xem)
function truocDay(ms) {
  if (!ms) return "";
  const p = Math.floor((Date.now() - ms) / 60000);
  if (p < 1) return "vừa xong";
  if (p < 60) return `${p} phút trước`;
  if (p < 24 * 60) return `${Math.floor(p / 60)} giờ trước`;
  return fmtDateTime(ms);
}
const gioNgan = (ms) => { const d = new Date(ms); return d.toDateString() === new Date().toDateString() ? fmtDateTime(ms).slice(6) : fmtDateTime(ms); };
// Câu tiếng Việt dễ hiểu cho 1 sự kiện trong nhat_ky
function moTaSk(x) {
  const u = x.du_lieu || {};
  const them = (...a) => a.filter(Boolean).join(" · ");
  switch (x.loai) {
    case "khach_nhan": return u.co_so ? "Khách nhắn tới (tin có số điện thoại)" : "Khách nhắn tới";
    case "mo_dau": return them("Đã gửi tin mở đầu", u.so_khoi ? `${u.so_khoi} tin` : "");
    case "xin_so": return "Đã hỏi xin số điện thoại";
    case "ai_tra_loi": return them("AI đã trả lời", u.ms ? `sau ${giayMs(u.ms)}` : "", u.so_anh ? `gửi ${u.so_anh} ảnh` : "",
      (u.the || []).length ? `gắn thẻ ${u.the.join(", ")}` : "", u.du_phong ? "dùng AI dự phòng" : "", u.usd ? fmtUsd(u.usd) : "");
    case "mau_tra_loi": return `Gửi trả lời mẫu “${u.ten || "?"}” · 0đ`;
    case "kiem_chan": return `Câu AI viết bị chặn, không gửi khách${(u.loi || []).length ? `: ${u.loi.join("; ")}` : ""}`;
    case "nhac": case "nhac_ai": return them(`Đã gửi tin nhắc lại${Number.isFinite(Number(u.buoc)) ? ` (lần ${Number(u.buoc) + 1})` : ""}`, x.loai === "nhac_ai" ? "AI viết" : "soạn sẵn");
    case "nhac_bo": return `Bỏ tin nhắc${u.ly_do ? `: ${lyDo(NHAC_BO_LY_DO, u.ly_do)}` : ""}`;
    case "co_so": return "Khách cho số điện thoại";
    case "can_nguoi": return `Gắn thẻ cần người${u.ly_do ? `: ${u.ly_do}` : ""}`;
    case "sale_vao": return `Sale vào trả lời — bot dừng ${u.den ? `tới ${gioNgan(u.den)}` : "tới khi bật lại bằng tay"}`;
    case "bat_lai": return u.tay ? "Bật lại bot (bằng tay)" : "Bot tự bật lại";
    case "tam_dung": return "Tạm dừng bot (bằng tay)";
    case "bo_qua": return `Bot không nhận${u.ly_do ? `: ${lyDo(BO_QUA_LY_DO, u.ly_do)}` : ""}`;
    case "binh_luan": return [u.tra_loi ? "Trả lời bình luận" : "", u.inbox ? "nhắn riêng cho khách" : ""].filter(Boolean).join(" + ") || "Bình luận (không trả lời)";
    case "loi": return `Lỗi${u.buoc ? ` khi ${u.buoc}` : ""}${u.loi ? `: ${u.loi}` : ""}`;
    default: return x.loai || "?";
  }
}
// Thẻ Pancake bot đã gắn (kho mới: the_da_gan; hợp đồng cũ: the_cuoi)
const theHt = (ht) => (Array.isArray(ht?.the_da_gan) ? ht.the_da_gan : Array.isArray(ht?.the_cuoi) ? ht.the_cuoi : []);
const botDangDung = (ht) => ht?.giu === "nguoi";

async function caiDatBotView() {
  const d = await api("/api/kich-ban/cai-dat");
  let c = JSON.parse(JSON.stringify(d.cai_dat));
  let goc = JSON.stringify(c);
  const sua = !!d.sua;
  // Trạng thái bot chạy thật — máy chủ chưa có phần này (404) thì 2 mục đầu báo, các mục cài đặt vẫn dùng được
  let tt = null, ttLoi = "";
  const taiTt = async () => { try { tt = await api("/api/bot/trang-thai"); ttLoi = ""; } catch (e) { if (e instanceof AuthError) throw e; ttLoi = e.message; } };
  await taiTt();
  const MUC = [
    ["chay", "Chạy bot", "ai", "Công tắc, khoá AI, số liệu"],
    ["hoi_thoai", "Hội thoại", "msg", "Bot đang chat với ai"],
    ["chung", "Chung", "gear", "Bắt đầu khi nào, AI, người thử"],
    ["sale_vao", "Khi sale vào", "users", "Dừng / tự bật lại"],
    ["pancake", "Trên Pancake", "layers", "Đánh dấu đọc, phân công"],
    ["the", "Thẻ Pancake", "tag", "Tên thẻ bot gắn"],
    ["binh_luan", "Bình luận", "comment", "Trả lời + nhắn inbox"],
    ["gio_chay", "Giờ chạy", "clock", "Cả ngày / theo giờ"],
  ];
  let muc = (() => { try { return localStorage.getItem("bt-cd") || "chay"; } catch { return "chay"; } })();
  if (!MUC.some((m) => m[0] === muc)) muc = "chay";
  const ht = { chon: null, tim: "", loc: "tat_ca", ct: null, ctLoi: "", suKien: true };   // mục Hội thoại: cuộc đang mở + chi tiết đã tải
  let locSk = "tat_ca", kySl = "h24", hetPage = false;   // mục Chạy bot: lọc sự kiện, số liệu 24 giờ / 7 ngày, hiện cả page chưa gán
  const ttLuu = h("span", { class: "bt-luu-tt", role: "status" }, d.sua_luc ? `Sửa lần cuối: ${d.sua_boi || "?"} · ${fmtDateTime(d.sua_luc)}` : "");
  const nutLuu = h("button", { class: "primary", type: "button", disabled: true, onclick: async () => {
    nutLuu.disabled = true; ttLuu.textContent = "Đang lưu…";
    try {
      const r = await api("/api/kich-ban/cai-dat", { cai_dat: c });
      c = JSON.parse(JSON.stringify(r.cai_dat)); goc = JSON.stringify(c);
      ttLuu.textContent = `Đã lưu · ${fmtDateTime(r.sua_luc)}`; ttLuu.classList.remove("ban");
      toast("Đã lưu cài đặt bot.", "ok");
      ve();
    } catch (e) { baoLoiBot(e); nutLuu.disabled = false; ttLuu.textContent = ""; }
  } }, "Lưu cài đặt");
  const kiem = () => { const ban = JSON.stringify(c) !== goc; nutLuu.disabled = !ban; if (ban) { ttLuu.textContent = "● Có thay đổi chưa lưu"; ttLuu.classList.add("ban"); } };
  window.onbeforeunload = () => (JSON.stringify(c) !== goc ? true : undefined);
  chuaLuu = () => JSON.stringify(c) !== goc;
  const chon = (obj, key, opts) => h("div", { class: "bt-opts", role: "radiogroup" },
    ...opts.map(([v, t, mo]) => h("label", { class: "bt-opt" },
      h("input", { type: "radio", name: `cd-${key}`, checked: obj[key] === v, disabled: !sua, onchange: () => { obj[key] = v; kiem(); ve(); } }),
      h("span", { class: "bt-opt-ten" }, t), mo ? h("span", { class: "bt-opt-mo" }, mo) : null)));
  const dongSw = (obj, key, ten, mo) => h("div", { class: "bt-dong-sw" },
    h("div", {}, h("div", { class: "bt-dong-ten" }, ten), mo ? h("div", { class: "small muted" }, mo) : null),
    swBot(obj[key], (v) => { obj[key] = v; kiem(); ve(); }, ten, !sua));
  const oSo = (obj, key, min, max, donVi) => {
    const el = h("input", { type: "number", min, max, value: obj[key], disabled: !sua, class: "bt-so-nho", "aria-label": donVi });
    el.addEventListener("input", () => { obj[key] = el.value === "" ? "" : Number(el.value); kiem(); });
    return h("span", { class: "bt-dk-o" }, el, h("span", { class: "small muted" }, donVi));
  };
  const oChu = (obj, key, ph, max = 40) => {
    const el = h("input", { type: "text", value: obj[key] || "", placeholder: ph, maxlength: max, disabled: !sua });
    el.addEventListener("input", () => { obj[key] = el.value; kiem(); veXtBl(); });
    return el;
  };
  const oVanBan = (obj, key, ph, max) => {
    const el = tuCao(h("textarea", { rows: 3, placeholder: ph, maxlength: max, disabled: !sua }), 70);
    el.value = obj[key] || "";
    el.addEventListener("input", () => { obj[key] = el.value; kiem(); veXtBl(); });
    return el;
  };
  const oGio = (obj, key) => {
    const el = h("input", { type: "time", value: obj[key], disabled: !sua });
    el.addEventListener("input", () => { obj[key] = el.value; kiem(); });
    return el;
  };
  const tieuMuc = (t, mo) => h("div", { class: "bt-cd-muc" }, h("div", { class: "bt-cd-muc-ten" }, t), mo ? h("div", { class: "small muted" }, mo) : null);
  // chung.ty_le (0–100, mặc định 100) — ô số + nút nhanh 20 / 50 / 100. Chưa đặt thì không ghi vào c (khỏi báo "chưa lưu" khi chỉ mở xem).
  const oTyLe = () => {
    const gt = () => (c.chung.ty_le === undefined || c.chung.ty_le === null ? 100 : c.chung.ty_le);
    const el = h("input", { type: "number", min: 0, max: 100, step: 5, value: gt(), disabled: !sua, class: "bt-so-nho", "aria-label": "Phần trăm khách mới bot nhận" });
    const nut = [20, 50, 100].map((v) => h("button", { type: "button", role: "radio", "aria-checked": String(Number(gt()) === v), disabled: !sua,
      onclick: () => { c.chung.ty_le = v; el.value = v; kiem(); doiNut(); } }, `${v}%`));
    const doiNut = () => nut.forEach((b, i) => b.setAttribute("aria-checked", String(Number(el.value) === [20, 50, 100][i])));
    el.addEventListener("input", () => { c.chung.ty_le = el.value === "" ? "" : Math.min(100, Math.max(0, Number(el.value))); kiem(); doiNut(); });
    return h("div", { class: "bt-dk-o" }, el, h("span", { class: "small muted" }, "% khách mới"), h("div", { class: "bt-seg", role: "radiogroup", "aria-label": "Chọn nhanh" }, ...nut));
  };
  // chung.tu_cam — danh sách chữ (mỗi dòng 1), lưu dạng mảng như người thử
  const oTuCam = () => {
    const el = tuCao(h("textarea", { rows: 3, disabled: !sua, placeholder: "Mỗi dòng 1 chữ, vd:\nэмчилнэ\nбүрэн эдгэрнэ\n100% баталгаатай" }), 70);
    const v = c.chung.tu_cam;
    el.value = Array.isArray(v) ? v.join("\n") : String(v || "");
    el.addEventListener("input", () => { c.chung.tu_cam = el.value.split("\n").map((x) => x.trim()).filter(Boolean); kiem(); });
    return el;
  };
  // Xem trước bình luận như trên Facebook
  const xtBl = h("div", { class: "bt-fb-khung" });
  function veXtBl() {
    const b = c.binh_luan;
    const thay = (s) => thayTen(s || "").trim();
    datCon(xtBl, 
      h("div", { class: "bt-xt-tieu" }, ic("comment", 14), "Xem trước dưới bài quảng cáo"),
      h("div", { class: "bt-fb" },
        h("div", { class: "bt-fb-bl" }, h("span", { class: "bt-fb-av" }, "B"),
          h("div", {}, h("div", { class: "bt-fb-bong" }, h("b", {}, TEN_MAU), h("div", {}, "Үнэ хэд вэ?")), h("div", { class: "bt-fb-hd" }, "Thích · Trả lời · 2 phút"))),
        b.tra_loi ? h("div", { class: "bt-fb-bl con" }, h("span", { class: "bt-fb-av page" }, "P"),
          h("div", {}, h("div", { class: "bt-fb-bong" }, h("b", {}, "Page"), h("div", {}, b.ai ? "✨ AI viết câu trả lời theo bình luận" : thay(b.noi_dung) || "(trống — không trả lời)")), h("div", { class: "bt-fb-hd" }, "Vừa xong"))) : null,
        b.inbox ? h("div", { class: "bt-fb-ib" }, ic("msg", 14), h("span", {}, h("b", {}, "Inbox: "), thay(b.noi_dung_inbox) || "(trống — không nhắn)", h("div", { class: "small", style: { marginTop: "4px" } }, "Khách nhắn lại → bot gửi tin mở đầu, rồi AI tư vấn"))) : null),
      b.tra_loi && !b.ai ? h("div", { class: "bt-fb" },
        h("div", { class: "bt-fb-bl" }, h("span", { class: "bt-fb-av" }, "B"),
          h("div", {}, h("div", { class: "bt-fb-bong" }, h("b", {}, TEN_MAU), h("div", {}, "99112233")), h("div", { class: "bt-fb-hd" }, "Bình luận có số"))),
        h("div", { class: "bt-fb-bl con" }, h("span", { class: "bt-fb-av page" }, "P"),
          h("div", {}, h("div", { class: "bt-fb-bong" }, h("b", {}, "Page"), h("div", {}, thay(b.noi_dung_co_so) || "(trống — không trả lời)"))))) : null);
  }
  const navEl = h("nav", { class: "card bt-cd-nav", "aria-label": "Mục cài đặt" });
  const thanEl = h("div", { class: "bt-cd-than" });
  // Dải báo trên đầu: máy chủ chưa có phần chạy thật / đang TẮT KHẨN (bot chạy bình thường thì ẩn, khỏi chiếm chỗ)
  const baoEl = h("div", { class: "bt-bao", role: "status" });
  function veBao() {
    const kb = canOpen("kichban") ? h("a", { href: "#/kich-ban" }, "Kịch bản bot") : "Kịch bản bot";
    baoEl.hidden = !!tt && (tt.bat || muc === "chay");   // đang ở Chạy bot thì thẻ công tắc đã báo
    baoEl.classList.toggle("do", !!tt && !tt.bat);
    if (!tt) datCon(baoEl, ic("ai", 15), h("span", {}, "Bot chưa nhắn khách thật — cài đặt lưu sẵn, chạy khi máy chủ có phần gửi / nhận tin qua Pancake. Nội dung riêng từng sản phẩm ở ", kb, "."));
    else if (!tt.bat) datCon(baoEl, ic("alert", 15), h("span", {}, h("b", {}, "Bot đang TẮT KHẨN ở mọi page"), " — không trả lời khách nào. Bật lại ở mục ",
      h("button", { type: "button", class: "link", onclick: () => doiMuc("chay") }, "Chạy bot"), "."));
  }
  // Rời mục cài đặt đang sửa dở → vẫn giữ thay đổi trong c (thanh Lưu hiện lại khi quay về)
  function doiMuc(v) {
    if (v === muc) return;
    muc = v;
    try { localStorage.setItem("bt-cd", v); } catch { /* riêng tư */ }
    clearTimeout(pollTimer);
    ve();
    veBao();
    if (window.innerWidth < 861) thanEl.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  // Tự tải lại mỗi 15 giây khi đang mở Chạy bot / Hội thoại; rời mục → doiMuc xoá hẹn, rời màn → route() xoá pollTimer
  function henTai() {
    clearTimeout(pollTimer);
    if (!tt) return;
    pollTimer = setTimeout(async () => {
      if (!navEl.isConnected || (muc !== "chay" && muc !== "hoi_thoai")) return;
      if (!document.hidden) {
        await taiTt().catch(() => {});
        if (muc === "hoi_thoai" && ht.chon) await taiCt(ht.chon, true);
        if (!navEl.isConnected) return;
        if (muc === "chay") capNhatChay(); else if (muc === "hoi_thoai") capNhatHt();
      }
      henTai();
    }, 15000);
  }
  const tenPageBot = (pid) => tt?.pages?.find((p) => String(p.id) === String(pid))?.name || (pid ? `Page ${String(pid).slice(-4)}` : "");
  const tenSpBot = (id) => tt?.pages?.find((p) => p.kich_ban_id === id)?.kich_ban_ten || "";
  const moHoiThoai = (conv) => { if (!conv) return; Object.assign(ht, { chon: conv, ct: null, ctLoi: "", loc: "tat_ca", tim: "" }); timHt.value = ""; doiMuc("hoi_thoai"); };
  const chuaCo = () => h("section", { class: "card bt-trong" }, h("div", { class: "bt-trong-ic" }, ic("ai", 28)), h("h3", {}, "Máy chủ chưa có phần chạy bot thật"),
    h("p", { class: "muted" }, "Cài đặt bên dưới vẫn lưu được. Khi bản SALE có phần gửi / nhận tin qua Pancake, mục này hiện công tắc, khoá AI, webhook và số liệu."),
    ttLoi ? h("p", { class: "small muted" }, `Chi tiết: ${ttLoi}`) : null,
    h("button", { type: "button", onclick: async () => { await taiTt(); ve(); } }, ic("refresh", 15), "Thử lại"));

  // ---------- Mục Chạy bot ----------
  let C = null;   // các khối của mục Chạy bot (vẽ lại từng khối khi tải lại, không đụng ô đang nhập)
  function mucChay() {
    if (!tt) return chuaCo();
    C = { dau: h("div", {}), sl: h("div", {}), page: h("div", { id: "bt-chay-page" }), sk: h("div", {}), khoa: h("div", { id: "bt-chay-khoa" }), wh: h("div", { id: "bt-chay-wh" }), khoaKy: "" };
    veChay();
    // Chưa cài xong (chưa khoá AI) → khối cài đặt lên ngay dưới công tắc; cài xong thì số liệu lên trước
    const caiXong = tt.co_khoa;
    return h("div", { class: "bt-chay" }, C.dau, ...(caiXong ? [C.sl, C.page, C.sk, C.khoa, C.wh] : [C.khoa, C.wh, C.page, C.sl, C.sk]));
  }
  const capNhatChay = () => { veBao(); if (C && C.dau.isConnected && tt) veChay(); };
  function veChay() {
    datCon(C.dau, theDau());
    datCon(C.sl, theSoLieu());
    datCon(C.page, thePage());
    datCon(C.sk, theSuKien());
    // ô khoá: chỉ vẽ lại khi khoá đổi và người dùng không đang gõ
    const ky = `${tt.co_khoa}|${tt.khoa_cuoi}`;
    const oKhoa = C.khoa.querySelector("input");
    if (C.khoaKy === null || (ky !== C.khoaKy && !(oKhoa && (oKhoa.value || document.activeElement === oKhoa)))) { C.khoaKy = ky; datCon(C.khoa, theKhoa()); }
    datCon(C.wh, theWebhook());
  }
  const cuonToi = (id) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const guiBot = async (body, bao) => {
    let ok = false;
    try { tt = await api("/api/bot/cai-dat", body); toast(bao, "ok"); ok = true; if (C && (body.api_key || body.xoa_khoa)) C.khoaKy = null; }   // null = vẽ lại ô khoá ngay
    catch (e) { baoLoiBot(e); }
    capNhatChay();
    return ok;
  };
  // Công tắc tổng + các bước để bot trả lời được khách
  function theDau() {
    const bat = !!tt.bat;
    const pgs = tt.pages || [];
    const dangBat = pgs.filter((p) => p.che_do && p.che_do !== "tat");
    const moi = dangBat.filter((p) => p.che_do === "tat_ca").length;
    const chuaChay = dangBat.filter((p) => !p.san_sang).length;
    const buoc = [
      { ten: tt.khong_ai ? "Không dùng AI (0đ)" : !tt.co_khoa && tt.thu_bang_goi ? "Thử bằng gói Claude" : "Nhập khoá AI", xong: !!tt.co_khoa || !!tt.khong_ai || !!tt.thu_bang_goi, lam: () => cuonToi("bt-chay-khoa") },
      { ten: "Bot đọc được tin Pancake", xong: !!tt.nhan_tin_cuoi && Date.now() - tt.nhan_tin_cuoi < 5 * 60000, lam: () => cuonToi("bt-chay-wh") },
      { ten: "Bật bot cho page", xong: dangBat.length > 0, lam: () => { if (canOpen("pages")) location.hash = "#/pages"; } },
      { ten: "Page sẵn sàng", xong: dangBat.some((p) => p.san_sang), lam: () => cuonToi("bt-chay-page") },
    ];
    const tiep = buoc.findIndex((x) => !x.xong);
    const doi = async (v) => {
      if (!v && !confirm("TẮT KHẨN bot ở mọi page?\n\nBot ngừng trả lời mọi khách ngay (kể cả tin nhắc đang hẹn). Sale trả lời tay trên Pancake. Bật lại bất cứ lúc nào ở đây.")) return capNhatChay();
      await guiBot({ bat: v }, v ? "Đã bật lại bot." : "Đã TẮT KHẨN bot ở mọi page.");
    };
    const moTa = !bat ? "Bot không trả lời khách nào, kể cả page đang bật. Bật lại khi đã xử lý xong."
      : !dangBat.length ? "Chưa page nào bật bot — gán sản phẩm và chọn chế độ ở màn Page."
      : [moi ? `${moi} page trả lời mọi khách` : "", dangBat.length - moi ? `${dangBat.length - moi} page chỉ người thử` : "", chuaChay ? `${chuaChay} page chưa chạy được` : ""].filter(Boolean).join(" · ");
    return h("section", { class: `card bt-chay-dau ${bat ? "bat" : "tat"}` },
      h("div", { class: "bt-chay-hang" },
        h("span", { class: "bt-chay-den", "aria-hidden": "true" }, ic("power", 22)),
        h("div", { class: "bt-chay-chu" },
          h("h2", {}, bat ? "Bot đang chạy" : "Bot đang TẮT KHẨN ở mọi page"),
          h("p", { class: "small muted" }, moTa)),
        h("label", { class: "bt-sw-lon" }, h("span", {}, bat ? "Đang bật" : "Đang tắt"),
          swBot(bat, doi, bat ? "Tắt khẩn bot ở mọi page" : "Bật lại bot", !sua))),
      h("ol", { class: "bt-ss", "aria-label": "Các bước để bot trả lời khách" },
        ...buoc.map((x, i) => h("li", {}, h("button", { type: "button", class: `bt-ss-o ${x.xong ? "xong" : i === tiep ? "tiep" : ""}`, onclick: x.lam, title: x.xong ? "Đã xong" : "Bấm để làm bước này" },
          h("span", { class: "bt-ss-so" }, x.xong ? ic("check", 11) : String(i + 1)), x.ten))),
        h("li", { class: "bt-ss-ket" }, tiep >= 0 ? `Còn ${buoc.filter((x) => !x.xong).length} bước` : bat ? "Đủ bước — bot trả lời được khách" : "Đủ bước — bật công tắc là bot trả lời")),
      sua ? null : h("p", { class: "small muted" }, "Chỉ người có quyền sửa Cài đặt mới bật / tắt được."));
  }
  // Số liệu 24 giờ / 7 ngày
  function theSoLieu() {
    const s = tt.so_lieu?.[kySl] || {};
    const o = (nhan, gt, lop = "", phu = "") => h("div", { class: `bt-kpi ${lop}` }, h("div", { class: "small muted" }, nhan), h("div", { class: "bt-kpi-so" }, gt), phu ? h("div", { class: "bt-kpi-phu" }, phu) : null);
    const tyLe = Math.round(Number(s.ty_le_co_so || 0) * 10) / 10;
    return h("section", { class: "card bt-the" },
      h("div", { class: "bt-the-dau" },
        h("div", {}, h("h3", {}, "Số liệu bot"), h("p", { class: "small muted" }, `Tự cập nhật mỗi 15 giây · lúc ${fmtDateTime(Date.now()).slice(6)}`)),
        h("div", { class: "bt-seg", role: "radiogroup", "aria-label": "Khoảng thời gian" },
          ...[["h24", "24 giờ qua"], ["d7", "7 ngày qua"]].map(([v, t]) => h("button", { type: "button", role: "radio", "aria-checked": String(kySl === v), onclick: () => { kySl = v; capNhatChay(); } }, t)))),
      h("div", { class: "bt-kpis bt-kpis-5" },
        o("Cuộc chat bot nhận", fmtSo(s.hoi_thoai)),
        o("Khách cho số", fmtSo(s.co_so), s.co_so ? "ok" : ""),
        o("Tỷ lệ có số", s.hoi_thoai ? `${tyLe.toLocaleString("vi-VN")}%` : "—", tyLe > 0 ? "ok" : ""),
        o("Sale vào", fmtSo(s.sale_vao), "", "bot dừng nhường sale"),
        o("Cần người", fmtSo(s.can_nguoi), s.can_nguoi ? "warn" : "", "khách khó / khiếu nại"),
        o("Chi phí AI", fmtUsd(s.usd), "", `${fmtSo(s.ai_tra_loi)} lượt AI trả lời`),
        o("Trả lời mẫu", fmtSo(s.mau_tra_loi), s.mau_tra_loi ? "ok" : "", "0đ — không tốn AI"),
        o("Trả lời sau", s.ms_trung_vi ? giayMs(s.ms_trung_vi) : "—", "", "nửa số lượt nhanh hơn"),
        o("Bị chặn", fmtSo(s.kiem_chan), s.kiem_chan ? "warn" : "", "AI viết sai, không gửi"),
        o("Lỗi", fmtSo(s.loi), s.loi ? "do" : "")));
  }
  // Bảng page: chế độ, sản phẩm, sẵn sàng / lý do chưa chạy
  function thePage() {
    const pgs = [...(tt.pages || [])].map((p, i) => ({ p, i, hang: p.che_do === "tat_ca" ? 0 : p.che_do === "thu" ? 1 : p.kich_ban_id ? 2 : 3 }))
      .sort((a, b) => a.hang - b.hang || a.i - b.i).map((x) => x.p);
    const lopCd = { tat_ca: "xanh", thu: "warn", tat: "" };
    // page chưa gán sản phẩm + bot tắt: gom thành 1 dòng (bấm để hiện) cho bảng khỏi dài
    const an = pgs.filter((p) => !p.kich_ban_id && (p.che_do || "tat") === "tat");
    const hien = hetPage || an.length < 2 ? pgs : pgs.filter((p) => !an.includes(p));
    return h("section", { class: "card bt-the" },
      h("div", { class: "bt-the-dau" },
        h("div", {}, h("h3", {}, "Page"), h("p", { class: "small muted" }, "Gán sản phẩm và chọn bot chạy thế nào ở màn Page. Page chưa chạy được có ghi lý do (màu cam).")),
        canOpen("pages") ? h("div", { class: "bt-the-nut" }, h("a", { class: "btn", href: "#/pages" }, "Mở màn Page", ic("right", 14))) : null),
      pgs.length ? h("div", { class: "bt-pg", role: "table", "aria-label": "Page và trạng thái bot" },
        h("div", { class: "bt-pg-dong dau", role: "row" }, ...["Page", "Bot", "Sản phẩm", "Trạng thái"].map((t) => h("span", { role: "columnheader" }, t))),
        ...hien.map((p) => {
          const cd = p.che_do || "tat";
          const tat = cd === "tat";
          return h("div", { class: `bt-pg-dong ${tat ? "tat" : ""}`, role: "row" },
            h("span", { class: "bt-pg-ten", role: "cell" }, p.name || tenPageBot(p.id)),
            h("span", { role: "cell" }, chip(lopCd[cd] ?? "", CHE_DO_BOT[cd] || cd)),
            h("span", { class: "bt-pg-sp", role: "cell" }, p.kich_ban_ten || h("span", { class: "muted" }, "Chưa gán sản phẩm")),
            h("span", { role: "cell" }, tat ? h("span", { class: "small muted" }, "Bot tắt ở page này")
              : p.san_sang ? chip("ok", ic("check", 12), "Sẵn sàng") : chip("warn bt-chip-dai", ic("alert", 12), p.ly_do || "Chưa chạy được")));
        }),
        an.length >= 2 ? h("button", { type: "button", class: "link bt-pg-them", onclick: () => { hetPage = !hetPage; capNhatChay(); } },
          hetPage ? "Ẩn page chưa gán sản phẩm" : `+ ${an.length} page chưa gán sản phẩm (bot tắt) — bấm để xem`) : null)
        : h("div", { class: "bt-trong nho" }, h("p", { class: "muted" }, "Chưa có page nào."),
          canOpen("pages") ? h("a", { class: "btn primary", href: "#/pages" }, "Chọn page và gán sản phẩm") : null));
  }
  // Việc bot làm gần đây (60 sự kiện mới nhất) — lọc theo nhóm, bấm 1 dòng → mở cuộc chat đó
  function theSuKien() {
    const ds = tt.nhat_ky || [];
    const nhom = (x) => LOAI_SK[x.loai] || "khac";
    const dem = (n) => ds.filter((x) => nhom(x) === n).length;
    if (locSk !== "tat_ca" && !dem(locSk)) locSk = "tat_ca";
    const loc = ds.filter((x) => locSk === "tat_ca" || nhom(x) === locSk);
    return h("section", { class: "card bt-the" },
      h("div", { class: "bt-the-dau" }, h("div", {}, h("h3", {}, "Việc bot làm gần đây"), h("p", { class: "small muted" }, "Bấm một dòng để xem cả cuộc chat."))),
      ds.length ? h("div", { class: "bt-loc", role: "group", "aria-label": "Lọc việc bot làm" },
        h("button", { type: "button", "aria-pressed": String(locSk === "tat_ca"), onclick: () => { locSk = "tat_ca"; capNhatChay(); } }, "Tất cả", h("span", { class: "dem" }, ds.length)),
        ...Object.entries(NHOM_SK).filter(([v]) => dem(v)).map(([v, t]) => h("button", { type: "button", "aria-pressed": String(locSk === v), onclick: () => { locSk = v; capNhatChay(); } },
          h("span", { class: `bt-sk-cham ${v}`, "aria-hidden": "true" }), t, h("span", { class: "dem" }, dem(v))))) : null,
      ds.length ? h("ul", { class: "bt-sk-ds" }, ...loc.map((x) => {
        const phu = [x.khach_ten, tenPageBot(x.page_id)].filter(Boolean).join(" · ");
        const than = [h("span", { class: "bt-sk-gio", title: fmtDateTime(x.luc) }, gioNgan(x.luc)), h("span", { class: `bt-sk-cham ${nhom(x)}`, "aria-hidden": "true" }),
          h("span", { class: "bt-sk-giua" }, h("span", { class: "bt-sk-chu" }, moTaSk(x)), phu ? h("span", { class: "bt-sk-phu" }, phu) : null)];
        return h("li", {}, x.conv_id ? h("button", { type: "button", class: "bt-sk", onclick: () => moHoiThoai(x.conv_id) }, ...than, ic("right", 14))
          : h("div", { class: "bt-sk" }, ...than));
      })) : h("div", { class: "bt-trong nho" }, h("div", { class: "bt-trong-ic" }, ic("chart", 24)), h("b", {}, "Bot chưa làm việc gì"),
        h("p", { class: "small muted" }, tt.nhan_tin_cuoi ? "Bot đang đọc tin Pancake, nhưng chưa có khách nhắn tới page đang bật bot."
          : "Bot tự đọc tin Pancake mỗi 3 giây khi đã nhập khoá AI và có page bật bot (màn Page).")));
  }
  // Khoá AI (API key Anthropic): chỉ biết có chưa + 4 ký tự cuối; ô nhập kiểu mật khẩu, không in khoá ra đâu cả
  function theKhoa() {
    let doi = false;
    const box = h("div", { class: "bt-khoa" });
    const veK = () => {
      const o = h("input", { type: "password", placeholder: "sk-ant-…", autocomplete: "new-password", spellcheck: "false", "aria-label": "API key Anthropic", disabled: !sua });
      const luu = h("button", { type: "button", class: "primary", disabled: !sua, onclick: async () => {
        const v = o.value.trim();
        if (!v) { o.focus(); return toast("Dán khoá vào ô trước."); }
        if (!v.startsWith("sk-ant-") && !confirm("Khoá Anthropic thường bắt đầu bằng “sk-ant-”. Vẫn lưu khoá này?")) return;
        luu.disabled = true;
        o.value = "";   // xoá ô trước khi vẽ lại; lỗi thì trả chữ lại cho khỏi dán lần nữa
        if (!(await guiBot({ api_key: v }, "Đã lưu khoá AI.")) && o.isConnected) { o.value = v; luu.disabled = false; }
      } }, "Lưu khoá");
      o.addEventListener("keydown", (e) => { if (e.key === "Enter") luu.click(); });
      const xoa = h("button", { type: "button", class: "nguy", disabled: !sua, onclick: async () => {
        if (!confirm("Xoá khoá AI?\n\nBot sẽ không trả lời được khách cho tới khi nhập khoá mới.")) return;
        await guiBot({ xoa_khoa: true }, "Đã xoá khoá AI.");
      } }, ic("trash", 14), "Xoá khoá");
      datCon(box,
        tt.co_khoa && !doi ? h("div", { class: "bt-khoa-co" },
          chip("ok", ic("check", 12), "Đã nhập"), h("code", {}, `••••••••${tt.khoa_cuoi || ""}`),
          sua ? h("span", { class: "bt-khoa-nut" }, h("button", { type: "button", onclick: () => { doi = true; veK(); box.querySelector("input")?.focus(); } }, "Đổi khoá"), xoa) : null)
          : h("div", { class: "bt-khoa-nhap" }, o, luu, tt.co_khoa ? h("button", { type: "button", onclick: () => { doi = false; veK(); } }, "Huỷ") : null),
        tt.co_khoa ? null : tt.khong_ai ? h("p", { class: "small muted" }, "Đang chạy chế độ Không dùng AI (Cài đặt bot › Chung): bot chỉ gửi tin soạn sẵn + trả lời mẫu, không cần khoá.")
          : tt.thu_bang_goi ? h("p", { class: "bt-canh-bao" }, "Chưa có API key: page để “Chỉ người thử” đang trả lời người thử bằng GÓI Claude (thử nội bộ, 0đ). Bật “Mọi khách” cho khách thật thì bắt buộc nhập API key.")
          : h("p", { class: "bt-canh-bao" }, "Chưa có khoá AI — bot chưa trả lời được khách (hoặc chọn chế độ Không dùng AI ở mục Chung)."));
    };
    veK();
    return h("section", { class: "card bt-the" },
      h("div", { class: "bt-the-dau" }, h("div", {}, h("h3", {}, ic("key", 15), " Khoá AI (Anthropic)"),
        h("p", { class: "small muted" }, "API key bắt đầu bằng sk-ant-api… lấy ở console.anthropic.com › API Keys — KHÁC \u201cToken gói Claude\u201d (sk-ant-oat…) ở Cài đặt chung. Nhập 1 chỗ là đủ: ở đây hoặc APP TỔNG › Cài đặt › Kết nối › Claude (tự đồng bộ). Bot trả lời khách dùng khoá này (tính tiền theo lượt, xem ở Số liệu); chat thử vẫn dùng gói Claude."))),
      box,
      sua ? null : h("p", { class: "small muted" }, "Chỉ người có quyền sửa Cài đặt mới nhập / đổi khoá."));
  }
  // Nhận tin từ Pancake: bot TỰ ĐỌC mỗi 3 giây bằng token API của page (không cần webhook — webhook Pancake tính thêm 2 suất / page).
  // Webhook để trong mục "không bắt buộc" cho khi anh mua thêm suất (nhanh hơn 1–3 giây).
  function theWebhook() {
    const coPageBat = (tt.pages || []).some((p) => p.che_do && p.che_do !== "tat");
    const ht = tt.hoi_tin || {};
    const cuoi = tt.nhan_tin_cuoi;
    const lau = !cuoi || Date.now() - cuoi > 5 * 60000;
    const trangThai = !tt.co_khoa ? ["cho", "Chưa đọc — nhập khoá AI trước"]
      : !coPageBat || !ht.so_page ? ["cho", "Chưa đọc — chưa có page nào bật bot (màn Page)"]
      : ht.loi && lau ? ["do", `Không đọc được Pancake: ${ht.loi}`]
      : cuoi ? ["", `Đọc tin lần cuối: ${truocDay(cuoi)} · ${ht.so_page} page`] : ["cho", "Đang bắt đầu đọc…"];
    const sao = h("button", { type: "button", onclick: async () => { toast((await copyText(tt.webhook_url)) ? "Đã sao chép địa chỉ — dán vào Pancake." : "Không sao chép được, hãy bôi đen để chép."); } }, ic("copy", 14), "Sao chép");
    const doiMa = h("button", { type: "button", class: "nguy", onclick: async () => {
      if (!confirm("Đổi mã webhook?\n\nĐịa chỉ cũ ngừng chạy ngay — page nào đã gắn webhook phải dán lại địa chỉ mới (bot vẫn tự đọc tin nên không mất tin).")) return;
      await guiBot({ doi_webhook: true }, "Đã đổi mã webhook.");
    } }, ic("refresh", 14), "Đổi mã");
    return h("section", { class: "card bt-the" },
      h("div", { class: "bt-the-dau" }, h("div", {}, h("h3", {}, ic("link", 15), " Nhận tin từ Pancake"),
        h("p", { class: "small muted" }, `Bot tự đọc tin khách mới mỗi ${ht.nhip_giay || 3} giây bằng token API của page — không cần webhook, không tốn thêm suất gói Pancake.`))),
      h("div", { class: `bt-wh-cuoi ${trangThai[0]}`, role: "status" }, h("span", { class: "bt-sk-cham", "aria-hidden": "true" }), trangThai[1]),
      tt.webhook_url ? h("details", { class: "bt-wh-them" },
        h("summary", {}, "Gắn webhook (không bắt buộc — nhanh hơn 1–3 giây, Pancake tính thêm 2 suất / page)"),
        h("div", { class: "bt-wh-url" }, h("input", { type: "text", readonly: true, value: tt.webhook_url, "aria-label": "Địa chỉ webhook", onfocus: (e) => e.target.select() }), sao, sua ? doiMa : null),
        h("ol", { class: "bt-wh-buoc" },
          h("li", {}, "Mở Pancake › chọn page › ", h("b", {}, "Cài đặt page › Công cụ › Webhook"), "."),
          h("li", {}, "Bật Webhook, dán địa chỉ ở trên vào ô ", h("b", {}, "Callback URL"), " rồi bấm Lưu."),
          h("li", {}, tt.webhook_cuoi ? `Nhận webhook lần cuối: ${truocDay(tt.webhook_cuoi)}.` : "Chưa nhận webhook nào (không sao — bot vẫn tự đọc tin)."))) : null);
  }

  // ---------- Mục Hội thoại: trái = danh sách cuộc chat (tìm, lọc), phải = tin nhắn kiểu Messenger + việc bot làm ----------
  const laThe = (t, ten) => !!ten && String(t).trim().toLowerCase() === String(ten).trim().toLowerCase();
  const laCanNguoi = (x) => theHt(x).some((t) => laThe(t, c.the?.can_nguoi || "CẦN NGƯỜI"));
  const LOC_HT = { tat_ca: ["Tất cả", () => true], bot: ["Bot giữ", (x) => !botDangDung(x)], nguoi: ["Sale giữ", botDangDung],
    co_so: ["Có số", (x) => !!x.co_so], can_nguoi: ["Cần người", laCanNguoi] };
  const lopThe = (t) => (laThe(t, c.the?.can_nguoi) ? "warn" : laThe(t, c.the?.co_so) ? "ok" : laThe(t, c.the?.bot_loi) ? "do" : "");
  // Chip trạng thái + thẻ Pancake bot đã gắn (the_da_gan); trong danh sách bỏ chip "Bot giữ" (thường gặp — chỉ nêu khi sale giữ)
  const chipsHt = (x, ds = false) => [botDangDung(x) ? chip("tim", "Sale giữ") : ds ? null : chip("xanh", "Bot giữ"),
    x.co_so && !theHt(x).some((t) => laThe(t, c.the?.co_so)) ? chip("ok", "Có số") : null,
    ...theHt(x).map((t) => chip(lopThe(t), ic("tag", 11), t))];
  const chuDau = (s) => (String(s || "").trim().charAt(0) || "K").toUpperCase();
  const timHt = h("input", { type: "search", placeholder: "Tìm theo tên khách…", "aria-label": "Tìm cuộc chat theo tên khách" });
  timHt.addEventListener("input", () => { ht.tim = timHt.value; veDsHt(); });
  let H = null;   // các khối của mục Hội thoại
  function mucHoiThoai() {
    if (!tt) return chuaCo();
    H = { loc: h("div", { class: "bt-loc", role: "group", "aria-label": "Lọc cuộc chat" }), ds: h("div", { class: "bt-ds-list" }), dem: h("span", { class: "count" }),
      ct: h("section", { class: "card bt-ht-ct", "aria-label": "Cuộc chat đang mở" }), ctKy: null };
    H.wrap = h("div", { class: "bt-ht" },
      h("aside", { class: "card bt-ds bt-ht-ds" },
        h("div", { class: "bt-ds-dau" }, h("div", { class: "bt-ds-tieu" }, h("h2", {}, "Hội thoại"), H.dem), h("div", { class: "bt-tim" }, ic("search", 15), timHt), H.loc),
        H.ds,
        h("div", { class: "bt-ds-chan small muted" }, "100 cuộc chat gần nhất · tự cập nhật mỗi 15 giây")),
      H.ct);
    veDsHt(); veCtHt();
    if (ht.chon && !ht.ct) taiCt(ht.chon).then(capNhatHt);
    return H.wrap;
  }
  function capNhatHt() { if (!H || !H.wrap.isConnected || !tt) return; veDsHt(); veCtHt(); }
  async function taiCt(conv, im = false) {
    try {
      const r = await api(`/api/bot/hoi-thoai?conv_id=${encodeURIComponent(conv)}`);
      if (ht.chon === conv) { ht.ct = r; ht.ctLoi = ""; }
    } catch (e) {
      if (e instanceof AuthError) return showLogin();
      if (ht.chon === conv && !im) { ht.ct = null; ht.ctLoi = e.message; }
    }
  }
  function chonHt(conv) {
    if (conv !== ht.chon) { ht.chon = conv; ht.ct = null; ht.ctLoi = ""; H.ctKy = null; taiCt(conv).then(capNhatHt); }
    veDsHt(); veCtHt();
    if (window.innerWidth < 861) H.wrap.scrollIntoView({ block: "start" });
  }
  function veDsHt() {
    const ds = tt.hoi_thoai || [];
    H.dem.textContent = `(${ds.length})`;
    datCon(H.loc, ...Object.entries(LOC_HT).map(([v, [t, f]]) => h("button", { type: "button", "aria-pressed": String(ht.loc === v), onclick: () => { ht.loc = v; veDsHt(); } },
      t, h("span", { class: "dem" }, ds.filter(f).length))));
    const tim = ht.tim.trim().toLowerCase();
    const loc = ds.filter((x) => LOC_HT[ht.loc][1](x) && (!tim || String(x.khach_ten || "").toLowerCase().includes(tim)));
    datCon(H.ds, ...(loc.length ? loc.map((x) => h("button", { type: "button", class: "bt-ht-dong", "aria-current": x.conv_id === ht.chon ? "true" : null, onclick: () => chonHt(x.conv_id) },
      h("span", { class: `bt-ht-av ${botDangDung(x) ? "sale" : ""}`, "aria-hidden": "true" }, chuDau(x.khach_ten)),
      h("span", { class: "bt-ht-giua" },
        h("span", { class: "bt-ht-hang" }, h("span", { class: "bt-ht-ten" }, x.khach_ten || "Khách"), h("span", { class: "bt-ht-gio" }, gioNgan(x.cap_nhat || x.tin_cuoi_khach))),
        h("span", { class: "bt-sp-phu" }, [tenPageBot(x.page_id), tenSpBot(x.sp_id)].filter(Boolean).join(" · ")),
        ((ch) => (ch.length ? h("span", { class: "bt-ht-chips" }, ...ch) : null))(chipsHt(x, true).filter(Boolean)))))
      : [h("div", { class: "bt-ds-trong" }, ds.length ? "Không có cuộc chat nào khớp." : "Chưa có cuộc chat nào. Khi khách nhắn tới page đang bật bot, cuộc chat hiện ở đây.")]));
  }
  // Khung phải: chỉ vẽ lại khi dữ liệu đổi (giữ chỗ đang đọc); đang ở cuối thì theo tin mới
  function veCtHt() {
    H.wrap.classList.toggle("co-chon", !!ht.chon);
    const x = { ...((tt.hoi_thoai || []).find((y) => y.conv_id === ht.chon) || {}), ...(ht.ct?.hoi_thoai || {}) };
    const ky = JSON.stringify([ht.chon, ht.ct, ht.ctLoi, ht.suKien, x]);
    if (ky === H.ctKy) return;
    const cuCuon = H.ct.querySelector(".bt-ht-tin");
    const oCuoi = !cuCuon || cuCuon.scrollHeight - cuCuon.scrollTop - cuCuon.clientHeight < 60;
    const cuConv = H.ctConv;
    H.ctKy = ky; H.ctConv = ht.chon;
    if (!ht.chon) {
      return datCon(H.ct, h("div", { class: "bt-trong bt-ht-trong" }, h("div", { class: "bt-trong-ic" }, ic("msg", 28)),
        h("h3", {}, (tt.hoi_thoai || []).length ? "Chọn một cuộc chat" : "Chưa có cuộc chat nào"),
        h("p", { class: "muted" }, (tt.hoi_thoai || []).length ? "Bấm một cuộc chat bên trái để xem bot đã nói gì với khách, việc bot đã làm, và tạm dừng bot nếu cần."
          : "Bot chưa nhận khách nào. Nhập khoá AI ở mục Chạy bot và bật bot cho page ở màn Page — khách nhắn tới là cuộc chat hiện ở đây.")));
    }
    const lui = h("button", { type: "button", class: "bt-ht-lui", onclick: () => { ht.chon = null; ht.ct = null; veDsHt(); veCtHt(); } }, ic("left", 15), "Danh sách");
    const dung = botDangDung(x);
    const nutGiu = canEdit("page") && x.conv_id ? h("button", { type: "button", class: dung ? "primary" : "", onclick: (e) => doiGiu(x, dung ? "bat_lai" : "tam_dung", e.currentTarget) },
      ic(dung ? "play" : "pause", 14), dung ? "Bật lại bot" : "Tạm dừng bot") : null;
    const dau = h("div", { class: "bt-ht-dau" }, lui,
      h("span", { class: `bt-ht-av lon ${dung ? "sale" : ""}`, "aria-hidden": "true" }, chuDau(x.khach_ten)),
      h("div", { class: "bt-ht-dau-chu" },
        h("div", { class: "bt-ht-dau-ten" }, x.khach_ten || "Khách"),
        h("div", { class: "small muted" }, [tenPageBot(x.page_id), tenSpBot(x.sp_id), x.ad_id ? `từ quảng cáo …${String(x.ad_id).slice(-6)}` : ""].filter(Boolean).join(" · "))),
      h("div", { class: "bt-ht-dau-nut" }, nutGiu,
        x.page_id ? h("a", { class: "btn", href: pancakeLink(x.page_id, x.conv_id || ht.chon), target: "_blank", rel: "noopener", title: "Mở cuộc chat này trên Pancake" }, ic("ext", 14), "Pancake") : null));
    const giu = h("div", { class: `bt-ht-giu ${dung ? "sale" : ""}` },
      h("span", { class: "bt-ht-chips" }, ...chipsHt(x)),
      h("span", { class: "small" }, dung ? `Bot dừng ${x.tam_dung_den ? `— tự bật lại ${gioNgan(x.tam_dung_den)}` : "tới khi bật lại bằng tay"}`
        : x.buoc === "moi" ? "Bot sẽ gửi tin mở đầu khi khách nhắn" : "Bot đang trả lời khách này"),
      h("button", { type: "button", class: "bt-ht-skn", "aria-pressed": String(ht.suKien), onclick: () => { ht.suKien = !ht.suKien; veCtHt(); } }, ic("clock", 13), "Việc bot làm"));
    const cuon = h("div", { class: "bt-ht-tin" });
    if (!ht.ct) {
      datCon(cuon, ht.ctLoi ? h("div", { class: "bt-trong" }, h("p", { class: "muted" }, `Không tải được cuộc chat: ${ht.ctLoi}`),
        h("button", { type: "button", onclick: () => { ht.ctLoi = ""; veCtHt(); taiCt(ht.chon).then(capNhatHt); } }, ic("refresh", 14), "Thử lại"))
        : h("div", { class: "bt-dang-tai bt-ht-cho" }, h("div", { class: "bt-quay" }), "Đang tải tin nhắn…"));
    } else datCon(cuon, ...tinHt(ht.ct));
    datCon(H.ct, dau, giu, cuon);
    if (ht.ct) cuon.scrollTop = oCuoi || cuConv !== ht.chon ? cuon.scrollHeight : cuCuon?.scrollTop || 0;
  }
  // Tin khách (trái, xám) · bot (phải, xanh) · sale (phải, tím, nhãn "Sale") + việc bot làm xen giữa theo giờ
  function tinHt(ct) {
    const tin = (ct.tin || []).map((t, i) => ({ ...t, k: 0, i }));
    const sk = ht.suKien ? (ct.nhat_ky || []).filter((s) => s.loai !== "khach_nhan").map((s, i) => ({ ...s, k: 1, i })) : [];
    const ds = [...tin, ...sk].sort((a, b) => (a.luc || 0) - (b.luc || 0) || a.k - b.k || a.i - b.i);
    if (!ds.length) return [h("div", { class: "bt-trong" }, h("p", { class: "muted" }, "Chưa có tin nhắn nào được lưu cho cuộc chat này."))];
    const out = [];
    let truoc = null, gioTruoc = 0;
    for (const m of ds) {
      if (!gioTruoc || (m.luc || 0) - gioTruoc > 30 * 60000) out.push(h("div", { class: "bt-ht-moc" }, fmtDateTime(m.luc)));
      gioTruoc = m.luc || gioTruoc;
      if (m.k === 1) {
        out.push(h("div", { class: "bt-ht-sk", title: fmtDateTime(m.luc) }, h("span", { class: `bt-sk-cham ${LOAI_SK[m.loai] || ""}`, "aria-hidden": "true" }), moTaSk(m)));
        truoc = null;
        continue;
      }
      const ai = m.ai === "sale" ? "sale" : m.ai === "bot" ? "bot" : "khach";
      if (ai !== "khach" && truoc !== ai) out.push(h("div", { class: `bt-ht-nhan ${ai}` }, ai === "sale" ? "Sale" : "Bot"));
      out.push(h("div", { class: `bt-ht-tn ${ai} ${truoc === ai ? "noi" : ""}`, title: fmtDateTime(m.luc) }, m.chu || "(ảnh / tệp)"));
      truoc = ai;
    }
    return out;
  }
  async function doiGiu(x, hanhDong, nut) {
    if (nut) nut.disabled = true;
    try {
      const r = await api("/api/bot/hoi-thoai", { conv_id: x.conv_id, hanh_dong: hanhDong });
      const i = (tt.hoi_thoai || []).findIndex((y) => y.conv_id === x.conv_id);
      if (i >= 0 && r.hoi_thoai) tt.hoi_thoai[i] = { ...tt.hoi_thoai[i], ...r.hoi_thoai };
      if (ht.ct && r.hoi_thoai) ht.ct.hoi_thoai = { ...ht.ct.hoi_thoai, ...r.hoi_thoai };
      toast(hanhDong === "tam_dung" ? "Đã tạm dừng bot ở cuộc chat này." : "Đã bật lại bot ở cuộc chat này.", "ok");
      await taiCt(x.conv_id, true);
    } catch (e) { baoLoiBot(e); }
    H.ctKy = null;
    capNhatHt();
  }
  function ve() {
    // Điện thoại: cột mục thành 1 hàng vuốt ngang dính trên cùng (style.css) → vẽ lại vẫn giữ chỗ đang vuốt,
    // mục đang mở luôn nằm trong tầm nhìn. Máy tính: hàng không tràn ngang, không làm gì.
    const vuot = navEl.scrollLeft;
    datCon(navEl, h("div", { class: "bt-cd-nav-tieu" }, "Cài đặt bot"),
      ...MUC.map(([v, t, icon, mo]) => h("button", { type: "button", class: "bt-cd-nut", "aria-current": muc === v ? "true" : null, onclick: () => doiMuc(v) },
        h("span", { class: "bt-cd-nut-ic" }, ic(icon, 16)), h("span", {}, h("b", {}, t), h("span", { class: "small muted" }, mo)))));
    navEl.scrollLeft = vuot;
    requestAnimationFrame(() => {
      const a = navEl.querySelector('[aria-current="true"]');
      if (!a || navEl.scrollWidth <= navEl.clientWidth) return;
      const r = a.getBoundingClientRect(), n = navEl.getBoundingClientRect();
      if (r.left < n.left) navEl.scrollLeft += r.left - n.left - 8;
      else if (r.right > n.right) navEl.scrollLeft += r.right - n.right + 8;
    });
    thanEl.classList.toggle("ht", muc === "hoi_thoai");
    if (muc === "chay" || muc === "hoi_thoai") {
      datCon(thanEl, muc === "chay" ? mucChay() : mucHoiThoai());
      henTai();
      return;
    }
    const thu = tuCao(h("textarea", { rows: 3, disabled: !sua, placeholder: "Mỗi dòng 1 người: tên Facebook hoặc ID khách trong Pancake" }), 70);
    thu.value = (c.chung.nguoi_thu || []).join("\n");
    thu.addEventListener("input", () => { c.chung.nguoi_thu = thu.value.split("\n").map((x) => x.trim()).filter(Boolean); kiem(); });
    const the = (tieuDe, mo, ...con) => h("section", { class: "card bt-the" }, h("div", { class: "bt-the-dau" }, h("div", {}, h("h3", {}, tieuDe), mo ? h("p", { class: "small muted" }, mo) : null)), ...con);
    let noiDung;
    if (muc === "chung") noiDung = the("Chung", "Chế độ chạy từng page (Tắt / Chỉ người thử / Mọi khách) chọn ở mục Page, cạnh sản phẩm gán cho page.",
      tieuMuc("Bot bắt đầu khi"), chon(c.chung, "kich_hoat", [["quang_cao", "Khách nhắn từ quảng cáo", "Như Botcake đang chạy (nguồn = Ad ID)"], ["khach_moi", "Mọi khách nhắn lần đầu", "Kể cả khách tự tìm page"]]),
      tieuMuc("AI"), chon(c.chung, "model", [
        ["tiet_kiem", ["Tiết kiệm ", chip("ok bt-chip-nho", "Khuyên dùng")], "Haiku trả lời, câu bị máy kiểm chặn thì Sonnet viết lại — rẻ gần bằng Haiku"],
        ["sonnet", "Sonnet — chuẩn", "Hiểu ý khách tốt, tiếng Mông Cổ tự nhiên — đắt nhất"],
        ["haiku", "Haiku — rẻ, nhanh", "Câu trả lời đơn giản hơn"],
        ["khong_ai", "Không dùng AI — 0đ", "Chỉ tin mở đầu, câu xin số, trả lời mẫu, tin nhắc soạn sẵn; câu khác gắn CẦN NGƯỜI cho sale. Không cần API key"]]),
      chon(c.chung, "kieu_tra_loi", [["chi_tiet", "Trả lời đầy đủ"], ["nhanh", "Trả lời nhanh, ngắn"]]),
      dongSw(c.chung, "suy_nghi", "AI suy nghĩ trước khi trả lời", "Bật: trả lời kỹ hơn với câu khó, nhưng chậm hơn vài giây và tốn thêm tiền (token “nghĩ” tính như token trả lời, có thể gấp 1,5–3 lần). Tắt (khuyên dùng): chat bán hàng ngắn thường không cần."),
      tieuMuc("Trần chi phí AI mỗi ngày", "Chạm trần thì bot ngừng gọi AI tới hết ngày (giờ VN): tin mở đầu + câu xin số vẫn gửi, khách cần AI thì gắn CẦN NGƯỜI cho sale. 0 = không giới hạn. Chi phí đã dùng xem ở mục Chạy bot."),
      oSo(c.chung, "tran_usd_ngay", 0, 1000, "USD / ngày"),
      tieuMuc("Gửi nhiều ảnh"), chon(c.chung, "gui_anh", [["album", "Gom thành album"], ["tung_anh", "Gửi từng ảnh"]]),
      tieuMuc("Chờ gom tin khách nhắn liên tiếp", "Khách hay nhắn 2–3 tin liền nhau — bot đợi rồi trả lời 1 lần."), oSo(c.chung, "gom_giay", 0, 60, "giây"),
      tieuMuc("Người thử", "Page để chế độ “Chỉ người thử” thì bot chỉ trả lời những người này — HOẶC bất kỳ ai nhắn mã thử bên dưới vào page (khỏi phải thêm tên)."), thu,
      tieuMuc("Mã thử", "Ai nhắn mã này vào page (vd “#thu”) thì cuộc chat đó thành cuộc thử: bot trả lời như khách thật. Để trống = tắt."), oChu(c.chung, "ma_thu", "#thu"),
      tieuMuc("Bật dần cho khách mới", "Page để “Mọi khách” thì bot chỉ nhận chừng này % khách MỚI (chia ngẫu nhiên theo cuộc chat) — số còn lại sale trả lời như cũ. Nên bật dần 20% → 50% → 100% khi thấy bot trả lời ổn."),
      oTyLe(),
      tieuMuc("Chữ cấm", "Câu AI viết mà có chữ nào dưới đây thì bị chặn, không gửi khách (như máy kiểm). Mỗi dòng 1 chữ hoặc 1 cụm chữ, tối đa 50 dòng."), oTuCam());
    else if (muc === "sale_vao") noiDung = the("Khi sale vào trả lời", "Bot CHỈ DỪNG khi sale nhắn vào cuộc chat — dừng ở đúng khách đó, khách khác vẫn chạy.",
      tieuMuc("Tự bật lại bot sau", "Tính từ tin cuối của sale. 0 = không tự bật lại (sale tự bật trên Pancake). Botcake đang để 30 phút."), oSo(c.sale_vao, "bat_lai_sau_phut", 0, 1440, "phút"));
    else if (muc === "pancake") noiDung = the("Trên Pancake", null,
      tieuMuc("Sau khi bot trả lời, cuộc chat trên Pancake"), chon(c.pancake, "sau_tra_loi", [["giu_nguyen", "Giữ nguyên", "Như Botcake"], ["da_doc", "Đánh dấu đã đọc", "Sale đỡ bị rối"], ["chua_doc", "Đánh dấu chưa đọc", "Sale luôn thấy"]]),
      dongSw(c.pancake, "loi_chua_doc", "Bot lỗi → để chưa đọc + gắn thẻ “BOT LỖI”", "Để sale thấy và trả lời thay."),
      dongSw(c.pancake, "co_so_phan_cong", "Khách cho số → phân công cuộc chat cho sale", "Bot vẫn tư vấn tiếp tới khi chốt đơn; sale nhắn vào thì bot dừng."));
    else if (muc === "the") noiDung = the("Thẻ Pancake", "Ghi đúng tên thẻ trên Pancake (chưa có thì bot tạo). Để trống = không gắn.",
      h("div", { class: "bt-luoi-2" },
        h("label", { class: "f" }, h("span", { class: "bt-nhan-the" }, chip("ok", ic("tag", 12), "Khách đã cho số")), oChu(c.the, "co_so", "ĐÃ CÓ SỐ")),
        h("label", { class: "f" }, h("span", { class: "bt-nhan-the" }, chip("warn", ic("tag", 12), "Cần người (nặng / khiếu nại)")), oChu(c.the, "can_nguoi", "CẦN NGƯỜI")),
        h("label", { class: "f" }, h("span", { class: "bt-nhan-the" }, chip("do", ic("tag", 12), "Bot lỗi")), oChu(c.the, "bot_loi", "BOT LỖI")),
        h("label", { class: "f" }, h("span", { class: "bt-nhan-the" }, chip("", ic("tag", 12), "Khách mới nhắn lần đầu")), oChu(c.the, "khach_moi", "(không gắn)"))));
    else if (muc === "binh_luan") {
      const b = c.binh_luan;
      noiDung = h("div", { class: "bt-cd-2cot" },
        the("Bình luận", "Botcake đang tự trả lời bình luận + nhắn inbox khi khách bình luận — bật phần này trước khi tắt Botcake. Viết {ten_khach} để gọi đúng tên Facebook của khách.",
          dongSw(b, "tra_loi", "Tự trả lời bình luận của khách"),
          b.tra_loi ? h("div", { class: "bt-con" },
            dongSw(b, "ai", "AI viết câu trả lời theo bình luận", "Tắt = dùng 2 câu cố định bên dưới (như Botcake đang dùng)."),
            b.ai ? null : h("div", {},
              h("label", { class: "f" }, "Bình luận thường", oVanBan(b, "noi_dung", "Сайн байна уу, {ten_khach}! … Та мессежээ шалгаад үзээрэй!", 1000)),
              h("label", { class: "f" }, "Bình luận CÓ số điện thoại", oVanBan(b, "noi_dung_co_so", "Баярлалаа, {ten_khach} … зөвлөх 2–3 минутын дотор холбогдоно", 1000)))) : null,
          dongSw(b, "inbox", "Tự nhắn inbox cho khách vừa bình luận"),
          b.inbox ? h("div", { class: "bt-con" },
            h("p", { class: "small muted", style: { margin: "0 0 6px" } }, "Facebook chỉ cho gửi 1 tin trả lời riêng cho mỗi bình luận (trong 7 ngày) — viết 1 tin ngắn mời khách nhắn lại. Khách trả lời thì bot gửi tin mở đầu rồi AI tư vấn."),
            h("label", { class: "f" }, "Khi bình luận KHÔNG có số", oVanBan(b, "noi_dung_inbox", "1 tin ngắn, vd: Сайн байна уу {ten_khach}! Дэлгэрэнгүй мэдээллийг энд бичье, та хариу бичээрэй 😊", 2000)),
            h("label", { class: "f" }, "Khi bình luận CÓ số", oVanBan(b, "inbox_co_so", "Để trống = không nhắn (sale gọi theo số khách để lại)", 2000))) : null,
          tieuMuc("Tuỳ chọn"),
          dongSw(b, "chi_lan_dau", "Chỉ trả lời khi khách bình luận lần đầu trên bài viết"),
          dongSw(b, "bo_qua_co_so", "Bỏ qua khách đã có số điện thoại"),
          dongSw(b, "chi_cap_1", "Chỉ trả lời bình luận cấp 1", "Không trả lời bình luận con."),
          dongSw(b, "bo_seeding", "Bỏ qua bình luận từ tài khoản seeding / nhân viên"),
          dongSw(b, "thich", "Tự thích bình luận sau khi trả lời"),
          dongSw(b, "an_sdt", "Ẩn bình luận có số điện thoại", "Tránh đối thủ thấy số khách.")),
        xtBl);
      veXtBl();
    } else noiDung = the("Giờ chạy", null,
      chon(c.gio_chay, "kieu", [["ca_ngay", "Cả ngày", "Như Botcake đang chạy"], ["lich", "Theo giờ", "Ngoài giờ bot không trả lời"]]),
      c.gio_chay.kieu === "lich" ? h("div", { class: "bt-dk-o", style: { marginTop: "10px" } },
        h("span", { class: "small" }, "Từ"), oGio(c.gio_chay, "tu"), h("span", { class: "small" }, "đến"), oGio(c.gio_chay, "den"), h("span", { class: "small muted" }, "(giờ Mông Cổ)")) : null);
    datCon(thanEl, noiDung,
      h("div", { class: "bt-luu" }, h("div", { class: "bt-luu-trai" }, ttLuu),
        sua ? h("div", { class: "bt-luu-nut" }, nutLuu) : h("span", { class: "small muted" }, "Chỉ người có quyền sửa Cài đặt mới đổi được.")));
  }
  ve();
  veBao();
  document.body.classList.add("bt-full");
  render(topbar("caidatbot"), baoEl, h("div", { class: "bt-cd" }, navEl, thanEl));
}

// ── Ảnh của sản phẩm: tải lên (ảnh lớn thu nhỏ còn cạnh dài 1600px), đặt tên + lúc gửi, xoá. Ảnh hiện qua /api/kich-ban/anh (cùng nguồn).
const DUNG_KHI = { gioi_thieu: "Giới thiệu sản phẩm", size: "Bảng size / chọn size", gia: "Giá / combo", feedback: "Feedback / khách dùng thật", cach_dung: "Cách dùng", nha_may: "Nhà máy / sản xuất", chung_nhan: "Chứng nhận / giấy phép", khac: "Khác" };
const urlAnh = (sp, id) => `/api/kich-ban/anh?sp=${encodeURIComponent(sp)}&id=${encodeURIComponent(id)}`;
// Đọc ảnh thành data: (CSP chỉ cho img 'self' + data:), ảnh > 1,5 MB hoặc cạnh > 1600px → vẽ lại JPEG 85% cho nhẹ
function thuNhoAnh(file) {
  return new Promise((ok, loi) => {
    const fr = new FileReader();
    fr.onerror = () => loi(new Error("Không đọc được ảnh"));
    fr.onload = () => {
      if (file.type === "image/gif" || file.size < 1.5 * 1024 * 1024) return ok({ blob: file, type: file.type });
      const img = new Image();
      img.onerror = () => ok({ blob: file, type: file.type });
      img.onload = () => {
        const tl = Math.min(1, 1600 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * tl); c.height = Math.round(img.height * tl);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((b) => ok(b ? { blob: b, type: "image/jpeg" } : { blob: file, type: file.type }), "image/jpeg", 0.85);
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
// Khối nội dung của 1 bước (chữ / ảnh theo thứ tự, kiểu Botcake). Bản học từ hội thoại chưa có khối → suy từ câu mẫu + ảnh gửi kèm.
const khoiCua = (b) => (Array.isArray(b?.noi_dung) ? b.noi_dung
  : [...(b?.cau_mau || []).map((c) => ({ loai: "chu", mn: c.mn || "", vi: c.vi || "" })), ...[...new Set(b?.gui_anh || [])].map((id) => ({ loai: "anh", id }))]);
// Luật bot mặc định (giống Bộ não chuanNoiDung) + tóm tắt 1 dòng
// Nhắc lại theo nấc — mặc định 3 nấc trúng nhất theo số liệu Botcake (giống NHAC_MAC_DINH của Bộ não)
const NHAC_MAC_DINH = [
  { sau: 45, cho: "tat_ca", cach: "ai", goi_y: "Nhắc nhẹ theo đúng điều khách đang hỏi dở, hỏi lại nhu cầu", giam: 0, noi_dung: [] },
  { sau: 600, cho: "tat_ca", cach: "ai", goi_y: "Gửi 1–2 ảnh feedback khách dùng thật, hỏi khách còn băn khoăn gì", giam: 0, noi_dung: [] },
  { sau: 1380, cho: "tat_ca", cach: "ai", goi_y: "Cơ hội cuối trước khi hết ưu đãi — ngắn gọn, khẩn cấp vừa phải, mời để lại số / chốt đơn", giam: 0, noi_dung: [] },
];
const MAC_LUAT = { can_nguoi: true, tu_khoa_can_nguoi: "", nhac_lai: true, nhac: NHAC_MAC_DINH };
const fmtSau = (m) => (m < 60 ? `${m} phút` : m % 60 === 0 ? `${m / 60} giờ` : `${Math.floor(m / 60)} giờ ${m % 60} phút`);
function tomTatLuat(l) {
  const L = { ...MAC_LUAT, ...(l || {}) };
  return [
    "có số → thẻ ĐÃ CÓ SỐ, tư vấn tiếp tới khi chốt đơn",
    L.can_nguoi ? "thẻ CẦN NGƯỜI báo sale" : "",
    L.nhac_lai && (L.nhac || []).length ? `nhắc lại ${L.nhac.map((x) => fmtSau(x.sau)).join(" · ")}` : "không nhắc lại",
    "chỉ dừng khi sale vào 🔒", "24 giờ 🔒",
  ].filter(Boolean).join(" · ");
}

// Khung mẫu "Hướng dẫn cho AI" (bản trống: chỉ các mục, tự điền nội dung) — điền tên + giá sản phẩm sẵn
function khungHuongDan(k) {
  return [
    "1. БҮТЭЭГДЭХҮҮНИЙ МЭДЭЭЛЭЛ (ЗААВАЛ САНАЖ ХАДГАЛНА)", "",
    "Бүтээгдэхүүний нэр:", k?.ten || "", "",
    "Хэлбэр:", "", "Найрлага:", "", "Үндсэн үр дүн:", "", "Гарал үүсэл:", "",
    "Үнийн мэдээлэл:", k?.gia || "", "",
    "Хэрэглэх заавар:", "", "Чанарын баталгаа:", "", "",
    "2. AI БОТЫН ДҮРЭМ БА ХЯЗГААРЛАЛТУУД", "",
    "-Ботын ажиллах дараалал: [алхмууд]",
    "-Хэлний шаардлага: заавал монгол хэлээр хариулах",
    "-Хэлний өнгө аяс: [өнгө аяс]",
    "-Хандлага: Би - Та",
    "-Үнэ, хямдрал, найрлагыг бүү зохио. Зөвхөн дээрх мэдээлэл дээр үндэслэн хариулах.", "", "",
    "3. ҮНИЙН МЭДЭЭЛЭЛ ӨГӨХ ТУСГАЙ ДҮРЭМ", "",
    "- [үнэ хэзээ, яаж хэлэх дүрэм]", "", "",
    "АЛХАМ 1 - АСУУДЛЫГ ОЙЛГОЖ, ҮНЭ ЦЭНЭ БИЙ БОЛГОХ", "", "",
    "АЛХАМ 2 - УРАМШУУЛАЛ БА ЗАХИАЛГА ХААХ", "", "",
    "АЛХАМ 3 - ЗАХИАЛГА БАТАЛГААЖУУЛАХ", "", "",
    "(*) FAQ:", "-", "", "(*) ТАТГАЛЗЛЫН ХАРИУ:", "-",
  ].join("\n");
}

// Đổi phần Bộ não học kiểu cũ (từng bước / hỏi đáp / từ chối / xin số / cần tránh) thành 1 văn bản để sửa tiếp — không tốn Claude
function huongDanTuPhanHoc(g) {
  const L = [];
  if (g.tom_tat) L.push(g.tom_tat, "");
  (g.buoc || []).forEach((b, i) => {
    L.push(`АЛХАМ ${i + 1} - ${b.ten || ""}`);
    if (b.khi_nao) L.push(`(Khi nào: ${b.khi_nao})`);
    if (b.cach_lam) L.push(b.cach_lam);
    for (const x of khoiCua(b)) if (x.loai === "chu" && x.mn) L.push(`"${x.mn}"`);
    L.push("");
  });
  if ((g.cach_xin_so || []).length) L.push("УТАСНЫ ДУГААР АСУУХ:", ...g.cach_xin_so.map((c) => `"${c.mn || c.vi}"`), "");
  if ((g.hoi_dap || []).length) L.push("(*) FAQ:", ...g.hoi_dap.map((x) => `-${x.hoi?.mn || x.hoi?.vi || ""} ${x.tra_loi?.mn || x.tra_loi?.vi || ""}`), "");
  if ((g.tu_choi || []).length) L.push("(*) ТАТГАЛЗЛЫН ХАРИУ:", ...g.tu_choi.map((x) => `-${x.tu_choi?.mn || x.tu_choi?.vi || ""}: ${x.xu_ly?.mn || x.xu_ly?.vi || ""}`), "");
  if ((g.tranh || []).length) L.push("БҮҮ ХИЙХ:", ...g.tranh.map((t) => `-${t}`));
  return L.join("\n").trim();
}

// Ô gán sản phẩm + công tắc bot của 1 page (dùng ở màn Page). kbData = GET /api/kich-ban; onDoi(chữ báo) tải lại rồi vẽ lại.
// "📌 Kịch bản chung" dùng cho mọi page nên không có trong danh sách chọn. Bot bật được khi sản phẩm đã duyệt.
function oSanPhamPage(p, kbData, onDoi) {
  const g = kbData.page[p.id] || {};
  const kb = kbData.kich_ban.find((k) => k.id === g.kich_ban_id);
  const gan = async (body, el) => {
    try { await api("/api/kich-ban/gan-page", { page_id: p.id, ...body }); await onDoi("Đã lưu."); }
    catch (e) { if (e instanceof AuthError) return showLogin(); if (el) el.checked = !el.checked; await onDoi(`Không lưu được: ${e.message}`); }
  };
  const chon = h("select", { disabled: !kbData.sua, "aria-label": `Sản phẩm của page ${p.name}`, style: { width: "100%" }, onchange: (e) => gan({ kich_ban_id: e.target.value || null }) },
    h("option", { value: "" }, "— Chưa gán sản phẩm —"),
    ...kbData.kich_ban.filter((k) => !k.ten.startsWith("📌")).map((k) => h("option", { value: k.id, selected: g.kich_ban_id === k.id }, `${k.ten}${k.trang_thai === "da_duyet" ? "" : " (nháp)"}`)));
  // Chế độ chạy bot (⚙️ Cài đặt bot): Tắt / Chỉ trả lời người thử (kịch bản nháp cũng được) / Trả lời mọi khách (cần đã duyệt)
  const cheDo = g.che_do || (g.bot ? "tat_ca" : "tat");
  const chonCheDo = h("select", { disabled: !kbData.sua || !kb, "aria-label": `Bot của page ${p.name}`, class: `che-do che-do-${cheDo}`,
    title: !kb ? "Gán sản phẩm trước" : kb.trang_thai !== "da_duyet" ? "Sản phẩm còn nháp: chỉ chạy chế độ thử được" : "Chế độ chạy bot ở page này",
    onchange: async (e) => {
      const v = e.target.value;
      try { await api("/api/kich-ban/gan-page", { page_id: p.id, che_do: v }); await onDoi("Đã lưu."); }
      catch (er) { if (er instanceof AuthError) return showLogin(); e.target.value = cheDo; await onDoi(`Không lưu được: ${er.message}`); }
    } },
    h("option", { value: "tat", selected: cheDo === "tat" }, "Bot: Tắt"),
    h("option", { value: "thu", selected: cheDo === "thu" }, "Bot: Chỉ người thử"),
    h("option", { value: "tat_ca", selected: cheDo === "tat_ca", disabled: kb?.trang_thai !== "da_duyet" }, "Bot: Mọi khách"));
  return h("div", { class: "row", style: { gap: "8px", alignItems: "center", flex: "1 1 340px", minWidth: 0, flexWrap: "nowrap" } },
    h("div", { style: { flex: "1 1 auto", minWidth: 0 } }, chon), chonCheDo);
}

async function pagesView() {
  let s = await api("/api/settings");
  // Chatbot: sản phẩm gán cho từng page + công tắc bot (cùng quyền mục Page); lỗi tải thì vẫn hiện danh sách page như cũ
  let kbData = await api("/api/kich-ban").catch(() => null);
  const taiKb = async (text) => { kbData = await api("/api/kich-ban").catch(() => kbData); savedMsg.textContent = text; draw(); };
  // Bộ não đề xuất gán sản phẩm cho page theo đơn POS chốt 14 ngày (anh chỉ bấm Gán) — tải ngầm, lỗi thì thôi
  let goiY = null;
  if (kbData && canEdit("page")) api("/api/kich-ban/goi-y-page").then((x) => { goiY = x; draw(); }).catch(() => {});
  // Bot chạy thật: quảng cáo đã gán (pages[].quang_cao) + quảng cáo mới chưa gán (ad_moi) — tải ngầm, máy chủ chưa có thì thôi
  let botTt = null;
  if (kbData) api("/api/bot/trang-thai").then((x) => { botTt = x; botTt.ad_moi = [...(x.ad_moi || [])]; veQc(); }).catch(() => {});
  const adBox = h("div", {});
  let locQc = "tat_ca";
  const metaQc = new Map();   // "page|ad" → { ten_ad, so_hoi_thoai, lan_cuoi } — giữ lại khi quảng cáo mới được gán (quang_cao chỉ có ad → sản phẩm)
  const thuTuQc = [];         // thứ tự dòng đã hiện — gán / bỏ gán không làm dòng nhảy chỗ
  // Chỉ xem mục Page: thấy danh sách page đang chọn, không bật/tắt được
  const edit = canEdit("page");
  const enabled = new Map(s.pages.map((p) => [p.id, p.enabled]));
  const savedMsg = h("span", { class: "small muted", role: "status" }, "");
  const box = h("div", {});
  let undo = null; // lựa chọn trước lần chọn/bỏ chọn tất cả gần nhất
  let undoTimer = null;

  // Bấm chọn/bỏ chọn là lưu luôn, không cần nút Lưu.
  async function save() {
    savedMsg.textContent = "Đang lưu...";
    try {
      s = await api("/api/settings", { pages: [...enabled].map(([id, on]) => ({ id, enabled: on })) });
      savedMsg.textContent = "Đã lưu.";
    } catch (e) {
      if (e instanceof AuthError) return showLogin();
      savedMsg.textContent = `Không lưu được: ${e.message}`;
    }
  }
  function change(fn) {
    fn();
    draw();
    save();
  }
  function bulk(on) {
    const before = new Map(enabled);
    clearTimeout(undoTimer);
    undo = before;
    undoTimer = setTimeout(() => {
      undo = null;
      draw();
    }, 15000);
    change(() => s.pages.forEach((p) => enabled.set(p.id, on)));
  }
  function draw() {
    const chosen = s.pages.filter((p) => enabled.get(p.id)).length;
    box.replaceChildren(
      // Hàng nút + số page đang chọn dính trên cùng khi cuộn danh sách page (style.css .dinh-the)
      h(
        "div",
        { class: "row dinh-the" },
        edit ? h("button", { onclick: () => bulk(true) }, "Chọn tất cả") : null,
        edit ? h("button", { onclick: () => bulk(false) }, "Bỏ chọn tất cả") : null,
        undo
          ? h(
              "button",
              {
                class: "primary",
                onclick: () => {
                  const back = undo;
                  undo = null;
                  clearTimeout(undoTimer);
                  change(() => back.forEach((on, id) => enabled.set(id, on)));
                },
              },
              "Hoàn tác",
            )
          : null,
        h("span", { class: "small muted" }, `Đang chọn ${chosen}/${s.pages.length} page để tổng hợp.`),
        edit ? savedMsg : null,
      ),
      oGoiY() || "",
      kbData ? h("p", { class: "small muted", style: { margin: "0 0 6px" } },
        "Cột sản phẩm + Bot: gán sản phẩm cho page và chọn bot chạy thế nào (Tắt / Chỉ người thử / Mọi khách — cần sản phẩm đã duyệt). Theo dõi bot ở Cài đặt bot › Chạy bot.") : "",
      ...s.pages.map((p) =>
        h(
          "div",
          { class: "page-row", style: { display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" } },
          h(
            "label",
            { class: "row", style: { cursor: edit ? "pointer" : "default", marginBottom: 0, fontWeight: 400, gap: "10px", alignItems: "center", flex: "0 1 440px", minWidth: 0, flexWrap: "nowrap" } },
            h("input", { type: "checkbox", checked: enabled.get(p.id), disabled: !edit, "aria-label": `Đọc page ${p.name}`, onchange: (e) => change(() => enabled.set(p.id, e.target.checked)) }),
            h("div", { style: { minWidth: 0 } }, h("div", { style: { fontWeight: 600 } }, p.name), h("div", { class: "small muted" }, [p.platform, p.id].filter(Boolean).join(" · "))),
            p.hasToken ? h("span", { class: "badge ok", style: { flex: "0 0 auto" } }, "Đọc được") : h("span", { class: "badge warn", style: { flex: "0 0 auto" }, title: p.tokenError || "" }, "Thiếu token"),
          ),
          kbData ? oSanPhamPage(p, kbData, taiKb) : null,
        ),
      ),
    );
    veQc();
  }

  // Quảng cáo → sản phẩm: khách bấm quảng cáo nào thì bot tư vấn sản phẩm của quảng cáo đó; quảng cáo chưa gán dùng sản phẩm của page
  function veQc() {
    if (!kbData) return datCon(adBox);
    const sps = kbData.kich_ban.filter((k) => !k.ten.startsWith("📌"));
    const tenSp = (id) => sps.find((k) => k.id === id)?.ten || "";
    const tenPg = (pid) => s.pages.find((p) => String(p.id) === String(pid))?.name || `Page ${String(pid).slice(-4)}`;
    const ttPage = new Map((botTt?.pages || []).map((p) => [String(p.id), p]));
    const dong = [];
    const da = new Set();
    for (const pid of new Set([...s.pages.map((p) => String(p.id)), ...ttPage.keys()])) {
      const qc = kbData.page[pid]?.quang_cao || ttPage.get(pid)?.quang_cao || {};
      for (const [ad, sp] of Object.entries(qc)) if (sp) { dong.push({ page_id: pid, ad_id: ad, kich_ban_id: sp }); da.add(`${pid}|${ad}`); }
    }
    for (const a of botTt?.ad_moi || []) {
      const ky = `${a.page_id}|${a.ad_id}`;
      metaQc.set(ky, { ...(metaQc.get(ky) || {}), ...a, page_id: String(a.page_id) });
      if (!da.has(ky)) dong.push({ ...a, page_id: String(a.page_id), kich_ban_id: null, moi: true });
    }
    for (const x of dong) { const ky = `${x.page_id}|${x.ad_id}`; Object.assign(x, { ...(metaQc.get(ky) || {}), ...x }); if (!thuTuQc.includes(ky)) thuTuQc.push(ky); }
    dong.sort((a, b) => thuTuQc.indexOf(`${a.page_id}|${a.ad_id}`) - thuTuQc.indexOf(`${b.page_id}|${b.ad_id}`));
    const soMoi = dong.filter((x) => x.moi).length;
    if (locQc === "moi" && !soMoi) locQc = "tat_ca";
    const hien = dong.filter((x) => locQc === "tat_ca" || x.moi);
    const nhom = new Map();
    for (const x of hien) { if (!nhom.has(x.page_id)) nhom.set(x.page_id, []); nhom.get(x.page_id).push(x); }
    const gan = async (x, el) => {
      const v = el.value || null;
      el.disabled = true;
      try {
        const r = await api("/api/kich-ban/gan-ad", { page_id: x.page_id, ad_id: x.ad_id, kich_ban_id: v });
        kbData.page[x.page_id] = { ...(kbData.page[x.page_id] || {}), ...(r.page || {}) };
        const tp = ttPage.get(x.page_id);
        if (tp) tp.quang_cao = kbData.page[x.page_id].quang_cao || {};
        // bỏ gán → giữ dòng ở danh sách "chưa gán" (khỏi biến mất ngay trước mắt); gán → bỏ khỏi danh sách đó
        if (botTt) {
          botTt.ad_moi = botTt.ad_moi.filter((a) => !(String(a.page_id) === x.page_id && a.ad_id === x.ad_id));
          if (!v) botTt.ad_moi.push({ page_id: x.page_id, ad_id: x.ad_id, so_hoi_thoai: x.so_hoi_thoai, lan_cuoi: x.lan_cuoi, ten_ad: x.ten_ad });
        }
        toast(v ? `Đã gán quảng cáo cho “${tenSp(v)}”.` : "Đã bỏ gán — quảng cáo này dùng sản phẩm của page.", "ok");
      } catch (e) { if (e instanceof AuthError) return showLogin(); toast(`Không lưu được: ${e.message}`, "loi"); }
      veQc();
    };
    datCon(adBox, h("section", { class: "card qc-the" },
      h("div", { class: "qc-dau dinh-the" },
        h("div", {}, h("h2", {}, "Quảng cáo → sản phẩm", h("span", { class: "count" }, `(${dong.length})`)),
          h("p", { class: "small muted" }, "Khách bấm quảng cáo nào thì bot tư vấn sản phẩm của quảng cáo đó. Quảng cáo chưa gán thì bot dùng sản phẩm của page.")),
        dong.length ? h("div", { class: "bt-loc", role: "group", "aria-label": "Lọc quảng cáo" },
          h("button", { type: "button", "aria-pressed": String(locQc === "tat_ca"), onclick: () => { locQc = "tat_ca"; veQc(); } }, "Tất cả", h("span", { class: "dem" }, dong.length)),
          soMoi ? h("button", { type: "button", "aria-pressed": String(locQc === "moi"), onclick: () => { locQc = "moi"; veQc(); } }, "Chưa gán", h("span", { class: "dem" }, soMoi)) : null) : null),
      dong.length ? [...nhom].map(([pid, ds]) => {
        const spPage = kbData.page[pid]?.kich_ban_id;
        return h("div", { class: "qc-nhom" },
          h("div", { class: "qc-nhom-dau" }, h("b", {}, tenPg(pid)), h("span", { class: "small muted" }, spPage ? `Sản phẩm của page: ${tenSp(spPage) || "?"}` : "Page chưa gán sản phẩm")),
          ...ds.map((x) => {
            const chon = h("select", { disabled: !kbData.sua, "aria-label": `Sản phẩm cho quảng cáo ${x.ad_id}`, onchange: (e) => gan(x, e.target) },
              h("option", { value: "" }, spPage ? `Như page: ${tenSp(spPage) || "?"}` : "— Chưa gán sản phẩm —"),
              ...sps.map((k) => h("option", { value: k.id, selected: k.id === x.kich_ban_id }, `${k.ten}${k.trang_thai === "da_duyet" ? "" : " (nháp)"}`)));
            return h("div", { class: "qc-dong" },
              h("div", { class: "qc-ten" },
                h("div", { class: "qc-ten-hang" }, h("span", { class: "qc-ad" }, x.ten_ad || `Quảng cáo ${x.ad_id}`), x.moi ? chip("warn", "Chưa gán") : chip("ok", ic("check", 11), "Đã gán")),
                ((m) => (m ? h("div", { class: "small muted" }, m) : null))([x.ten_ad ? `Mã ${x.ad_id}` : "", x.so_hoi_thoai ? `${fmtSo(x.so_hoi_thoai)} cuộc chat` : "", x.lan_cuoi ? `lần cuối ${truocDay(x.lan_cuoi)}` : ""].filter(Boolean).join(" · "))),
              chon);
          }));
      }) : h("div", { class: "bt-trong nho" }, h("div", { class: "bt-trong-ic" }, ic("tag", 24)), h("b", {}, "Chưa thấy quảng cáo nào"),
        h("p", { class: "small muted" }, "Khi khách bấm quảng cáo rồi nhắn tới page đang bật bot, mã quảng cáo hiện ở đây để anh chọn sản phẩm. Chưa gán thì bot dùng sản phẩm của page."))));
  }

  // Khung đề xuất: chỉ page có trong SALE, chưa gán hoặc đang gán khác đề xuất. "Gán tất cả" = các đề xuất chắc chắn cho page chưa gán.
  function oGoiY() {
    if (!goiY?.ds?.length || !kbData || !edit) return null;
    const tenPage = new Map(s.pages.map((p) => [String(p.id), p.name]));
    const sps = kbData.kich_ban.filter((k) => !k.ten.startsWith("📌"));
    const tenSp = (id) => sps.find((k) => k.id === id)?.ten || "";
    const dangGan = (pid) => kbData.page[pid]?.kich_ban_id || null;
    const dong = goiY.ds.filter((x) => tenPage.has(x.page_id) && x.top.length && (!dangGan(x.page_id) || (x.goi_y && x.goi_y !== dangGan(x.page_id))));
    if (!dong.length) return null;
    const gan = async (pid, spId) => { await api("/api/kich-ban/gan-page", { page_id: pid, kich_ban_id: spId }); };
    const chacChan = dong.filter((x) => x.chac && x.goi_y && !dangGan(x.page_id));
    return h("details", { class: "card gy-the", open: true },
      h("summary", {}, h("b", {}, `🧠 Bộ não đề xuất gán sản phẩm cho ${dong.length} page`), h("span", { class: "small muted" }, ` · theo đơn POS chốt ${goiY.so_ngay} ngày`)),
      h("p", { class: "small muted", style: { margin: "6px 0" } }, "Page nào đang bán sản phẩm nào (theo đơn chốt) → sản phẩm SALE khớp nhất đã chọn sẵn. Kiểm lại rồi bấm Gán; ô trống là Bộ não chưa chắc, anh chọn giúp. Gán xong thì bot của sản phẩm đó học được hội thoại page này."),
      chacChan.length ? h("button", { class: "primary", style: { marginBottom: "8px" }, onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { for (const x of chacChan) await gan(x.page_id, x.goi_y); await taiKb(`Đã gán ${chacChan.length} page theo đề xuất.`); }
        catch (er) { if (er instanceof AuthError) return showLogin(); await taiKb(`Không gán được: ${er.message}`); }
      } }, `Gán tất cả ${chacChan.length} đề xuất chắc chắn`) : null,
      ...dong.map((x) => {
        const chon = h("select", { "aria-label": `Sản phẩm cho page ${tenPage.get(x.page_id)}` },
          h("option", { value: "" }, "— chọn sản phẩm —"),
          ...sps.map((k) => h("option", { value: k.id, selected: k.id === x.goi_y }, k.ten)));
        const nut = h("button", { onclick: async () => {
          if (!chon.value) { chon.focus(); return; }
          nut.disabled = true;
          try { await gan(x.page_id, chon.value); await taiKb(`Đã gán "${tenSp(chon.value)}" cho ${tenPage.get(x.page_id)}.`); }
          catch (er) { if (er instanceof AuthError) return showLogin(); nut.disabled = false; savedMsg.textContent = `Không gán được: ${er.message}`; }
        } }, "Gán");
        return h("div", { class: "gy-dong" },
          h("div", { style: { minWidth: 0 } },
            h("div", { style: { fontWeight: 600 } }, tenPage.get(x.page_id), x.chac ? h("span", { class: "badge ok", style: { marginLeft: "6px" } }, "chắc chắn") : null),
            h("div", { class: "small muted" }, `Đơn POS ${goiY.so_ngay} ngày: ${x.top.map((t) => `${t.ten} ${t.don} đơn (${t.ty_le}%)`).join(" · ")}`),
            dangGan(x.page_id) ? h("div", { class: "small", style: { color: "var(--warn)" } }, `Đang gán: ${tenSp(dangGan(x.page_id))}`) : null),
          h("div", { class: "gy-chon" }, chon, nut));
      }));
  }

  draw();
  // Token page: ở màn Cài đặt; người sửa được Page mà không mở được Cài đặt → khối tải page / dán token ngay dưới đây
  const settingsLink = canOpen("settings");
  const here = edit && !settingsLink;
  const tokenHint = settingsLink ? ["Xử lý token ở trang ", h("a", { href: "#/settings" }, "Cài đặt"), "."] : here ? "Xử lý token ở khối bên dưới." : "";
  render(
    topbar("pages"),
    s.pages.length
      ? section(
          "Chọn page cần tổng hợp",
          null,
          s.pages.some((p) => !p.hasToken) ? h("p", { class: "small muted", style: { marginBottom: "8px" } }, "Page \"Thiếu token\" sẽ được bỏ qua khi tổng hợp. ", tokenHint) : null,
          box,
        )
      : null,
    kbData && s.pages.length ? adBox : null,
    s.pages.length ? null
      : h("div", { class: "card" }, h("p", {}, settingsLink
          ? ["Chưa có page nào. Vào ", h("a", { href: "#/settings" }, "Cài đặt"), ", dán API Access Token của Pancake rồi bấm Tải danh sách page."]
          : here ? "Chưa có page nào. Bấm Tải danh sách page ở khối bên dưới." : "Chưa có page nào.")),
    here ? pancakeCard(s, { title: s.portalManaged ? "Page Pancake" : "Kết nối Pancake (token)", summary: false, onChange: (ns) => {
      if (!s.pages.length) return route(); // chưa có danh sách → vẽ lại cả màn
      s = ns;
      enabled.clear();
      for (const p of ns.pages) enabled.set(p.id, p.enabled);
      draw();
    } }) : null,
  );
}

// ---------- Trang cài đặt ----------

// Khối "Page Pancake" (mục 1 màn Cài đặt): tải danh sách page, dán token page thiếu — theo quyền mục Page
// (chỉ xem: thấy số page / page thiếu token, không có ô nhập, nút). Màn Page cũng hiện khối này cho người
// sửa được Page mà không mở được Cài đặt (summary = false: bỏ dòng "chọn page ở tab Page"; onChange: vẽ lại màn).
function pancakeCard(s, { title, summary = true, onChange = () => {} }) {
  const edit = canEdit("page");
  const showMsg = showNotice;
  const pagesMsg = h("p", { class: "small notice", hidden: true });
  const missingBox = h("div", {});
  function renderMissing() {
    const missing = s.pages.filter((p) => !p.hasToken);
    const rows = missing.map((p) => {
        // Hết gói cước thì dán token cũng không đọc được: chỉ cần gia hạn gói trên Pancake.
        if (/gói cước/i.test(p.tokenError || "")) {
          return h(
            "div",
            { class: "page-row" },
            h("span", {}),
            h("div", {}, h("div", { style: { fontWeight: 600 } }, p.name), h("div", { class: "small muted" }, [p.platform, p.id].filter(Boolean).join(" · ")), h("div", { class: "small", style: { color: "var(--warn)" } }, `${p.tokenError}. Gia hạn gói Pancake cho page này rồi bấm Tải danh sách page.`)),
            h("span", { class: "badge warn" }, "Hết gói"),
          );
        }
        const tokenInput = h("input", { type: "password", autocomplete: "off", placeholder: "Dán Page Access Token (Pancake → Cài đặt page → Công cụ)", "aria-label": `Token page ${p.name}` });
        return h(
          "div",
          { class: "page-row" },
          h("span", {}),
          h(
            "div",
            {},
            h("div", { style: { fontWeight: 600 } }, p.name),
            h("div", { class: "small muted" }, [p.platform, p.id].filter(Boolean).join(" · ")),
            p.tokenError ? h("div", { class: "small", style: { color: "var(--warn)" } }, p.tokenError) : null,
          ),
          h("span", { class: "badge warn" }, "Thiếu token"),
          edit ? h(
            "div",
            { class: "token-fix" },
            tokenInput,
            h(
              "button",
              {
                onclick: async () => {
                  if (!tokenInput.value.trim()) return;
                  s = await api("/api/pages/token", { pageId: p.id, token: tokenInput.value });
                  renderMissing();
                  onChange(s);
                },
              },
              "Lưu",
            ),
          ) : null,
        );
      });
    missingBox.replaceChildren(
      ...[
      summary && s.pages.length ? h("p", { class: "small", style: { margin: "10px 0 4px" } }, `${s.pages.length} page, ${s.pages.length - missing.length} page có token. `, canOpen("pages") ? h("a", { href: "#/pages" }, "Chọn page cần tổng hợp ở tab Page") : null) : null,
      missing.length ? h("details", {}, h("summary", { class: "small", style: { cursor: "pointer" } }, `${missing.length} page chưa đọc được (bấm để xem lý do)`), ...rows) : null,
      ].filter(Boolean),
    );
  }
  const userToken = h("input", { type: "password", autocomplete: "off", "aria-label": "API Access Token của Pancake", placeholder: s.hasPancakeToken ? "Đã lưu token (dán token mới nếu muốn đổi)" : "Dán API Access Token của Pancake" });
  const loadBtn = h(
    "button",
    {
      class: "primary",
      onclick: async () => {
        loadBtn.disabled = true;
        showMsg(pagesMsg, "Đang tải danh sách page và tạo token cho page còn thiếu (có thể mất vài chục giây)...", "info");
        try {
          const res = await api("/api/pages/load", { userToken: userToken.value });
          s = res.settings;
          userToken.value = "";
          userToken.placeholder = "Đã lưu token (dán token mới nếu muốn đổi)";
          renderMissing();
          onChange(s);
          const noPlan = res.failed.filter((f) => /gói cước/i.test(f.error));
          const other = res.failed.filter((f) => !noPlan.includes(f));
          const parts = [`Tìm thấy ${s.pages.length} page, ${s.pages.filter((p) => p.hasToken).length} page có token.`];
          if (noPlan.length) parts.push(`${noPlan.length} page chưa có hoặc hết hạn gói cước Pancake: cần gia hạn gói thì mới đọc được, app sẽ bỏ qua các page này.`);
          if (other.length) parts.push(`${other.length} page không tạo được token: dán Page Token vào ô của page bên dưới.`);
          showMsg(pagesMsg, parts.join(" "), res.failed.length ? "warn" : "ok");
        } catch (e) {
          if (e instanceof AuthError) return showLogin();
          showMsg(pagesMsg, `Không tải được: ${e.message}`, "error");
        }
        loadBtn.disabled = false;
      },
    },
    "Tải danh sách page",
  );
  renderMissing();
  return section(
    title,
    null,
    s.portalManaged
      ? h("div", { class: "small muted" }, "Token Pancake (API Access Token) đặt ở APP TỔNG › Cài đặt › Kết nối › Pancake. Bấm Tải danh sách page để lấy lại page sau khi đổi token.")
      : h(
      "div",
      { class: "small muted" },
      "Lấy API Access Token: đăng nhập pancake.vn → ảnh đại diện → Cài đặt cá nhân → sao chép ô API Access Token. App tự tạo token cho từng page (tài khoản cần là quản trị viên page).",
    ),
    // Ô dán token Pancake: chỉ khi chạy riêng (không qua APP TỔNG) và sửa được Cài đặt (máy chủ cũng chặn)
    edit ? h("div", { class: "row", style: { marginTop: "10px" } }, s.portalManaged || !canEdit("cai_dat") ? null : h("div", { style: { flex: 1, minWidth: "220px" } }, userToken), loadBtn) : null,
    pagesMsg,
    missingBox,
  );
}

async function settingsView() {
  let s = await api("/api/settings");
  const showMsg = showNotice;
  // Chỉ xem mục Cài đặt: mở xem được, ô bị khoá, không có nút (máy chủ cũng chặn lưu)
  const edit = canEdit("cai_dat");

  const claudeToken = h("input", { type: "password", autocomplete: "off", "aria-label": "Mã kết nối Claude (sk-ant-oat01)", placeholder: s.hasClaudeToken ? "Đã lưu mã (dán mã mới nếu muốn đổi)" : "sk-ant-oat01-..." });
  const model = h(
    "select",
    { "aria-label": "Model Claude", style: { width: "auto" } },
    ...[
      ["", "Mặc định của gói"],
      ["opus", "Opus (phân tích kỹ nhất, nên dùng)"],
      ["sonnet", "Sonnet (nhanh hơn)"],
      ["haiku", "Haiku (nhanh nhất, phân tích đơn giản)"],
    ].map(([v, label]) => h("option", { value: v, selected: s.claudeModel === v }, label)),
  );
  const claudeMsg = h("p", { class: "small notice", hidden: true });
  const testBtn = h(
    "button",
    {
      onclick: async () => {
        testBtn.disabled = true;
        await saveAll();
        showMsg(claudeMsg, "Đang thử kết nối Claude...", "info");
        const res = await api("/api/claude/test", {});
        showMsg(claudeMsg, res.ok ? "Kết nối Claude thành công." : res.error, res.ok ? "ok" : "error");
        testBtn.disabled = false;
      },
    },
    "Lưu và thử kết nối",
  );

  // Đăng nhập Claude ngay trong app: app chạy lệnh của Claude ở phía sau, người dùng chỉ mở link và dán mã.
  const claudeStatus = h("span", {});
  const drawClaudeStatus = () =>
    claudeStatus.replaceChildren(s.hasClaudeToken ? h("span", { class: "badge ok" }, "Đã kết nối") : h("span", { class: "badge warn" }, "Chưa kết nối"));
  drawClaudeStatus();
  const loginLink = h("a", { class: "btn primary", target: "_blank", rel: "noopener noreferrer", href: "#" }, "Mở trang đăng nhập Claude ↗");
  const codeInput = h("input", { type: "text", autocomplete: "off", placeholder: "Dán mã Claude hiện ra sau khi đăng nhập", "aria-label": "Mã từ trang Claude" });
  const finishBtn = h(
    "button",
    {
      class: "primary",
      onclick: async () => {
        finishBtn.disabled = true;
        showMsg(claudeMsg, "Đang xác nhận với Claude...", "info");
        const res = await api("/api/claude/login/finish", { code: codeInput.value });
        finishBtn.disabled = false;
        if (!res.ok) return showMsg(claudeMsg, res.error, "error");
        loginBox.hidden = true;
        codeInput.value = "";
        s.hasClaudeToken = true;
        drawClaudeStatus();
        loginBtn.textContent = "Đăng nhập lại";
        showMsg(claudeMsg, "Đã kết nối Claude thành công. App sẽ dùng gói Claude của anh để tổng hợp.", "ok");
      },
    },
    "Xác nhận",
  );
  const loginBox = h(
    "div",
    { class: "stack", hidden: true, style: { borderLeft: "3px solid var(--accent)", paddingLeft: "12px" } },
    h("div", {}, h("b", {}, "Bước 1: "), "Bấm nút dưới, đăng nhập đúng tài khoản Claude anh đang trả phí, rồi bấm ", h("b", {}, "Authorize"), " (Cho phép)."),
    h("div", {}, loginLink),
    h("div", {}, h("b", {}, "Bước 2: "), "Trang Claude hiện một mã. Bấm ", h("b", {}, "Copy"), " rồi dán vào đây và bấm Xác nhận:"),
    h("div", { class: "row" }, h("div", { style: { flex: 1, minWidth: "220px" } }, codeInput), finishBtn),
  );
  const loginBtn = h(
    "button",
    {
      class: s.hasClaudeToken ? "" : "primary",
      onclick: async () => {
        loginBtn.disabled = true;
        showMsg(claudeMsg, "Đang chuẩn bị trang đăng nhập Claude...", "info");
        const res = await api("/api/claude/login/start", {});
        loginBtn.disabled = false;
        if (!res.ok) return showMsg(claudeMsg, res.error, "error");
        loginLink.href = res.url;
        loginBox.hidden = false;
        showMsg(claudeMsg, "", "info");
      },
    },
    s.hasClaudeToken ? "Đăng nhập lại" : "Đăng nhập Claude",
  );

  let schedules = (s.schedules || []).map((e) => ({ ...e }));
  const autoToggle = h("input", { type: "checkbox", checked: s.autoEnabled, "aria-label": "Bật tự động gửi báo cáo", onchange: () => renderSchedules() });
  const schedBox = h("div", { class: "stack" });
  function renderSchedules() {
    schedBox.replaceChildren(
      ...[autoToggle.checked ? null : h("p", { class: "small notice warn" }, "Đang tắt: các giờ dưới đây sẽ không tự chạy cho đến khi bật lại.")].filter(Boolean),
      ...schedules.map((e, i) =>
        h(
          "div",
          { class: "sched-row" },
          h("span", { class: "muted" }, "Lúc"),
          h("input", { type: "time", value: e.time, "aria-label": "Giờ gửi", onchange: (ev) => (e.time = ev.target.value) }),
          h("span", { class: "muted" }, "gửi số"),
          h(
            "select",
            { "aria-label": "Số liệu gửi", onchange: (ev) => (e.range = ev.target.value) },
            ...Object.entries(RANGE_LABEL).map(([v, label]) => h("option", { value: v, selected: e.range === v }, label)),
          ),
          h(
            "button",
            {
              class: "icon-btn",
              title: "Xoá giờ gửi này",
              "aria-label": `Xoá giờ gửi ${e.time}`,
              onclick: () => {
                schedules.splice(i, 1);
                renderSchedules();
              },
            },
            trashIcon(),
          ),
        ),
      ),
      h(
        "button",
        {
          class: "link",
          style: { alignSelf: "flex-start" },
          onclick: () => {
            schedules.push({ time: "12:00", range: "today" });
            renderSchedules();
          },
        },
        "+ Thêm giờ gửi",
      ),
    );
  }
  renderSchedules();
  const comments = h("input", { type: "checkbox", checked: s.includeComments });
  const maxConv = h("input", { type: "number", min: 10, max: 1000, step: 10, value: s.maxConversationsPerPage, style: { width: "90px" }, "aria-label": "Số hội thoại tối đa mỗi page" });
  const doneTag = h("input", { type: "text", id: "done-tag", value: s.doneTag ?? "", maxlength: 60, placeholder: "Để trống nếu không dùng", style: { maxWidth: "260px" } });
  const business = h("textarea", { id: "business", placeholder: "Ví dụ: Bán thực phẩm chức năng và thiết bị sức khoẻ cho thị trường Mông Cổ, giao COD." }, s.businessContext);
  const saveMsg = h("span", { class: "small muted" }, "");

  const tgToken = h("input", { type: "password", autocomplete: "off", placeholder: s.hasTelegramToken ? "Đã lưu mã bot (dán mã mới nếu muốn đổi)" : "Mã bot dạng 123456789:AA...", "aria-label": "Mã bot Telegram" });
  const tgChat = h("input", { type: "text", id: "tg-chat", value: s.telegramChatId, placeholder: "Chat ID nơi nhận (bấm Tìm nơi nhận để tự điền)", "aria-label": "Chat ID nơi nhận Telegram" });
  const tgChats = h("div", { class: "stack" });
  const tgEnabled = h("input", { type: "checkbox", checked: s.telegramEnabled });
  const tgManual = h("input", { type: "checkbox", checked: s.telegramOnManual });
  const tgMsg = h("p", { class: "small notice", hidden: true });
  const findBtn = h(
    "button",
    {
      onclick: async () => {
        findBtn.disabled = true;
        showMsg(tgMsg, "Đang tìm những người/nhóm đã nhắn cho bot...", "info");
        const res = await api("/api/telegram/chats", { token: tgToken.value });
        findBtn.disabled = false;
        if (!res.ok) return showMsg(tgMsg, res.error, "error");
        tgToken.value = "";
        tgToken.placeholder = "Đã lưu mã bot (dán mã mới nếu muốn đổi)";
        if (!res.chats.length) {
          return showMsg(tgMsg, "Chưa thấy ai. Mở bot trên Telegram, bấm Start (hoặc gửi /start), đợi vài giây rồi bấm Tìm nơi nhận lại.", "warn");
        }
        showMsg(tgMsg, `Tìm thấy ${res.chats.length} nơi. Bấm chọn nơi nhận báo cáo.`, "ok");
        const chats = [...res.chats].sort((a, b) => (a.type === "private" ? 0 : 1) - (b.type === "private" ? 0 : 1));
        tgChats.replaceChildren(
          ...chats.map((c) =>
            h(
              "button",
              {
                style: { justifyContent: "flex-start" },
                onclick: () => {
                  tgChat.value = c.id;
                  tgEnabled.checked = true;
                  showMsg(tgMsg, `Đã chọn ${c.type === "private" ? "gửi riêng cho" : "nhóm"} "${c.title}". Bấm "Lưu và gửi thử" để kiểm tra.`, "ok");
                },
              },
              `${c.type === "private" ? "👤 Cá nhân:" : "👥 Nhóm:"} ${c.title}`,
              h("span", { class: "small muted" }, ` (${c.id})`),
            ),
          ),
        );
      },
    },
    "Tìm nơi nhận",
  );
  const tgTestBtn = h(
    "button",
    {
      onclick: async () => {
        tgTestBtn.disabled = true;
        await saveAll();
        showMsg(tgMsg, "Đang gửi tin thử...", "info");
        const res = await api("/api/telegram/test", {});
        showMsg(tgMsg, res.ok ? "Đã gửi tin thử. Anh mở Telegram xem nhé." : res.error, res.ok ? "ok" : "error");
        tgTestBtn.disabled = false;
      },
    },
    "Lưu và gửi thử",
  );

  async function saveAll() {
    s = await api("/api/settings", {
      claudeToken: claudeToken.value,
      claudeModel: model.value,
      ...(s.portalManaged ? {} : { autoEnabled: autoToggle.checked, schedules }), // APP TỔNG: giờ gửi đặt ở Cài đặt › Hệ thống
      includeComments: comments.checked,
      maxConversationsPerPage: Number(maxConv.value),
      businessContext: business.value,
      doneTag: doneTag.value,
      telegramToken: tgToken.value,
      telegramChatId: tgChat.value,
      telegramEnabled: tgEnabled.checked,
      telegramOnManual: tgManual.checked,
    });
    schedules = (s.schedules || []).map((e) => ({ ...e }));
    renderSchedules();
    tgToken.value = "";
    if (s.hasTelegramToken) tgToken.placeholder = "Đã lưu mã bot (dán mã mới nếu muốn đổi)";
    claudeToken.value = "";
    claudeToken.placeholder = s.hasClaudeToken ? "Đã lưu mã (dán mã mới nếu muốn đổi)" : "sk-ant-oat01-...";
    saveMsg.textContent = "Đã lưu.";
  }

  // Mục 2–5 thuộc quyền mục Cài đặt (mục 1 "Page Pancake" theo quyền mục Page)
  const caiDat = [
    s.portalManaged ? section(
      "2. Claude",
      null,
      h("p", { class: "small muted" }, "Kết nối Claude dùng chung, đặt ở APP TỔNG › Cài đặt › Kết nối › Claude."),
      h("div", { class: "row" }, h("span", { class: "small" }, "Mức phân tích:"), model, h("span", { class: "spacer" }), testBtn),
      claudeMsg,
    ) : section(
      "2. Kết nối Claude (dùng gói Claude của anh, không tốn credit)",
      null,
      h("div", { class: "row" }, h("span", {}, "Trạng thái:"), claudeStatus, h("span", { class: "spacer" }), loginBtn),
      loginBox,
      h("div", { class: "row" }, h("span", { class: "small" }, "Mức phân tích:"), model, h("span", { class: "spacer" }), testBtn),
      claudeMsg,
      h(
        "details",
        {},
        h("summary", { class: "small", style: { cursor: "pointer" } }, "Cách khác: dán mã sk-ant-oat01 lấy bằng Terminal"),
        h(
          "ol",
          { class: "steps small" },
          h("li", {}, "Mở ứng dụng Terminal, dán lệnh dưới đây rồi Enter:", h("div", { style: { marginTop: "4px" } }, h("code", {}, "npx -y @anthropic-ai/claude-code setup-token"))),
          h("li", {}, "Đăng nhập tài khoản Claude, bấm cho phép. Terminal hiện mã sk-ant-oat01-… Sao chép và dán vào ô dưới, bấm Lưu và thử kết nối."),
        ),
        claudeToken,
      ),
    ),
    // APP TỔNG: giờ gửi + công tắc đặt ở Cài đặt › Hệ thống → không hiện mục này
    s.portalManaged ? null : h(
      "section",
      { class: "card stack" },
      h(
        "div",
        { class: "row" },
        h("h2", {}, "3. Tự động gửi báo cáo"),
        h("span", { class: "spacer" }),
        h("label", { class: "switch", title: "Bật/tắt tự động gửi" }, autoToggle, h("span", { class: "slider" })),
      ),
      schedBox,
      h(
        "p",
        { class: "small muted" },
        "Giờ Việt Nam. \"Hôm nay\": tin nhắn từ 0h hôm nay đến giờ gửi. \"Hôm qua (chốt)\": trọn ngày hôm qua. Báo cáo được gửi qua Telegram nếu đã bật ở mục 5. Nhớ bấm Lưu cài đặt.",
      ),
    ),
    section(
      s.portalManaged ? "3. Tuỳ chọn" : "4. Tuỳ chọn",
      null,
      h("div", { class: "stack" }, h("label", { class: "check" }, comments, "Đọc cả bình luận dưới bài viết (mặc định chỉ đọc tin nhắn inbox)"), h("div", { class: "row" }, "Đọc tối đa", maxConv, "hội thoại mỗi page mỗi lần"),
        h(
          "div",
          {},
          h("label", { for: "done-tag" }, "Thẻ Pancake coi là đã xử lý"),
          doneTag,
          h("p", { class: "small muted", style: { marginTop: "4px" } }, "Hội thoại gắn thẻ này sau tin cuối của khách thì không báo gọi nữa (khách nhắn tiếp thì báo lại). Không phân biệt hoa thường, dấu. Để trống để tắt."),
        ),
        h("div", {}, h("label", { for: "business" }, "Giới thiệu ngắn về shop (giúp Claude phân loại đúng hơn)"), business)),
    ),
    s.portalManaged ? section(
      "4. Gửi báo cáo qua Telegram",
      null,
      h("p", { class: "small muted" }, "Bot Telegram, nơi nhận, giờ gửi và nút gửi thử của SALE đặt ở APP TỔNG › Cài đặt › Thông báo Telegram › Báo cáo SALE."),
      h("label", { class: "check" }, tgEnabled, "Tự gửi báo cáo qua Telegram khi đến giờ chạy tự động"),
      h("label", { class: "check" }, tgManual, "Gửi cả khi bấm \"Tổng hợp ngay\""),
      tgMsg,
    ) : section(
      "5. Gửi báo cáo qua Telegram (cá nhân hoặc nhóm)",
      null,
      h(
        "ol",
        { class: "steps small" },
        h("li", {}, "Trên Telegram, nhắn cho ", h("b", {}, "@BotFather"), ", gõ /newbot, đặt tên cho bot. BotFather gửi lại mã bot dạng 123456789:AA... Dán mã đó vào ô dưới."),
        h("li", {}, h("b", {}, "Gửi cho riêng anh: "), "bấm vào link bot BotFather gửi (t.me/ten_bot), bấm ", h("b", {}, "Start"), ". ", h("b", {}, "Gửi vào nhóm: "), "thêm bot vào nhóm rồi gửi /start trong nhóm."),
        h("li", {}, "Bấm ", h("b", {}, "Tìm nơi nhận"), ", chọn mình hoặc nhóm, rồi bấm ", h("b", {}, "Lưu và gửi thử"), "."),
      ),
      h("div", { class: "row" }, h("div", { style: { flex: 1, minWidth: "220px" } }, tgToken), findBtn),
      tgChats,
      h("div", {}, h("label", { for: "tg-chat" }, "Chat ID nơi nhận (tự điền khi bấm Tìm nơi nhận)"), tgChat),
      h("label", { class: "check" }, tgEnabled, "Tự gửi báo cáo qua Telegram khi đến giờ chạy tự động"),
      h("label", { class: "check" }, tgManual, "Gửi cả khi bấm \"Tổng hợp ngay\""),
      h("div", { class: "row" }, tgTestBtn),
      tgMsg,
    ),
  ];
  // Chỉ xem: khoá mọi ô, bỏ mọi nút (thử kết nối, tìm nơi nhận, thêm / xoá giờ gửi…) và nút Lưu
  if (!edit) {
    for (const part of caiDat) {
      for (const el of part.querySelectorAll("input, select, textarea")) el.disabled = true;
      for (const el of part.querySelectorAll("button")) el.remove();
    }
  }

  render(
    topbar("settings"),
    edit ? null : notice("Bạn chỉ có quyền xem Cài đặt SALE: không lưu được thay đổi ở đây."),
    canSee("page") ? pancakeCard(s, { title: s.portalManaged ? "1. Page Pancake" : "1. Kết nối Pancake (token)" }) : null,
    ...caiDat,
    edit ? h(
      "div",
      { class: "row" },
      h(
        "button",
        {
          class: "primary",
          onclick: async () => {
            try {
              await saveAll();
            } catch (e) {
              if (e instanceof AuthError) return showLogin();
              saveMsg.textContent = `Không lưu được: ${e.message}`;
            }
          },
        },
        "Lưu cài đặt",
      ),
      saveMsg,
    ) : null,
  );
}

// ---------- Điều hướng ----------

// Chuyển trang thì cuộn về đầu; quay lại trang cũ thì về đúng chỗ đang xem.
const scrollMemory = new Map();
let previousHash = "";
let currentHash = location.hash;

async function route() {
  // Màn đang sửa dở (Kịch bản bot / Cài đặt bot) → hỏi trước khi rời / tải lại, không mất chữ đang gõ
  if (chuaLuu?.() && !confirm("Có thay đổi chưa lưu — bỏ đi?")) {
    if (location.hash !== currentHash) history.replaceState(history.state, "", currentHash);
    return;
  }
  chuaLuu = null;
  window.onbeforeunload = null;
  document.body.classList.remove("bt-full");
  clearTimeout(pollTimer);
  const hash = location.hash;
  const navigated = hash !== currentHash;
  if (navigated) {
    scrollMemory.set(currentHash, window.scrollY);
    previousHash = currentHash;
    currentHash = hash;
  }
  let [pathPart, query = ""] = hash.replace(/^#/, "").split("?");
  let params = new URLSearchParams(query);
  try {
    if (PERMS === null) {
      const status = await api("/api/status");
      // Máy chủ cũ chưa trả perms → mọi mục theo quyền cả mảng
      PERMS = status.perms || Object.fromEntries(SECTIONS.map((s) => [s, status.role === "view" ? "view" : "edit"]));
      EMBEDDED = IN_PORTAL && Boolean(status.portal);
      document.body.classList.toggle("trong-khung", EMBEDDED);
    }
    const pageMatch = pathPart.match(/^\/page\/(.+)$/);
    const screen = pathPart === "/settings" && canOpen("settings") ? "settings"
      : pathPart === "/pages" && canOpen("pages") ? "pages"
      : pathPart === "/kich-ban" && canOpen("kichban") ? "kichban"
      : pathPart === "/cai-dat-bot" && canOpen("caidatbot") ? "caidatbot"
      : pageMatch && canSee("bao_cao") ? "page" : "home";
    // Mở thẳng màn không được xem (#/settings, #/pages, chi tiết page) → về Báo cáo (địa chỉ cũng về #/)
    if (screen === "home" && pathPart && pathPart !== "/") {
      history.replaceState(history.state, "", "#/");
      currentHash = "#/";
      pathPart = "/";
      params = new URLSearchParams();
    }
    // Cài đặt / Kịch bản: không kéo-tải-lại (mất chỗ đang sửa / đang dán kịch bản)
    document.body.toggleAttribute("data-no-ptr", screen === "settings" || screen === "kichban" || screen === "caidatbot");
    // Báo cáo + chi tiết page: giao diện kiểu bảng điều khiển APP TỔNG (style.css .bdk)
    app.classList.toggle("bdk", screen === "home" || screen === "page");
    if (screen === "settings") await settingsView();
    else if (screen === "pages") await pagesView();
    else if (screen === "kichban") await kichBanView();
    else if (screen === "caidatbot") await caiDatBotView();
    else if (screen === "page") await pageView(decodeURIComponent(pageMatch[1]), params);
    else await homeView(params);
  } catch (e) {
    if (e instanceof AuthError) return showLogin();
    document.body.removeAttribute("data-no-ptr");
    render(topbar(""), notice(`Có lỗi: ${e.message}`, "error"));
  }
  baoKhung(viewOf(pathPart), navigated);   // tự làm mới (đang chạy báo cáo) thì không báo lại
  if (navigated) window.scrollTo(0, scrollMemory.get(hash) || 0);
}

window.addEventListener("hashchange", route);
// Điện thoại: kéo xuống ở đầu trang → tải lại màn đang xem (keo-tai-lai.js; vòng xoay chờ đến khi xong)
window.keoTaiLai = () => route();
route();
