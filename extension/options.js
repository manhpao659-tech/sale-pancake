import { h } from "./ui.js";

const $ = (id) => document.getElementById(id);

const DEFAULTS = {
  pancakeUserToken: "",
  claudeApiKey: "",
  pages: [],
  scheduleMode: "daily",
  dailyHour: 8,
  intervalHours: 3,
  includeComments: false,
  maxConversationsPerPage: 150,
  businessContext: "",
  notify: true,
};

let pages = [];

function renderPages() {
  const box = $("pages");
  box.replaceChildren();
  box.hidden = pages.length === 0;
  for (const page of pages) {
    const item = h(
      "div",
      { class: "page-item" },
      h("input", {
        type: "checkbox",
        checked: page.enabled,
        "aria-label": `Đọc page ${page.name}`,
        onchange: (e) => {
          page.enabled = e.target.checked;
        },
      }),
      h("div", {}, h("div", { style: { fontWeight: 600 } }, page.name), h("div", { class: "muted small" }, [page.platform, page.id].filter(Boolean).join(" · "))),
      page.pageAccessToken
        ? h("span", { class: "badge ok" }, "Có token")
        : h("span", { class: "badge warn" }, "Thiếu token"),
    );
    if (!page.pageAccessToken || page.manual) {
      item.append(
        h("input", {
          class: "manual-token",
          type: "password",
          autocomplete: "off",
          placeholder: "Dán Page Access Token (Cài đặt → Công cụ)",
          value: page.pageAccessToken || "",
          oninput: (e) => {
            page.pageAccessToken = e.target.value.trim();
            page.manual = true;
          },
        }),
      );
    }
    box.append(item);
  }
}

function showPagesMsg(text, kind) {
  const el = $("pagesMsg");
  el.hidden = !text;
  el.className = `small notice ${kind}`;
  el.textContent = text;
}

$("loadPagesBtn").addEventListener("click", async () => {
  const token = $("userToken").value.trim();
  if (!token) return showPagesMsg("Hãy dán API Access Token trước.", "error");
  $("loadPagesBtn").disabled = true;
  showPagesMsg("Đang tải danh sách page...", "info");
  const res = await chrome.runtime.sendMessage({ type: "load-pages", userToken: token });
  if (!res?.ok) {
    $("loadPagesBtn").disabled = false;
    return showPagesMsg(`Không tải được: ${res?.error || "lỗi không rõ"}`, "error");
  }

  // Giữ lựa chọn và token dán tay của các page đã có.
  const old = new Map(pages.map((p) => [p.id, p]));
  const loaded = res.pages.map((p) => {
    const prev = old.get(p.id);
    return {
      ...p,
      enabled: prev ? prev.enabled : true,
      pageAccessToken: p.pageAccessToken || prev?.pageAccessToken || "",
      manual: !p.pageAccessToken && Boolean(prev?.pageAccessToken),
    };
  });
  const manualOnly = pages.filter((p) => p.manual && !loaded.some((l) => l.id === p.id));
  pages = [...loaded, ...manualOnly];
  renderPages();

  // Page chưa có token: tự tạo bằng API Access Token (cần quyền quản trị viên page).
  const missing = loaded.filter((p) => !p.pageAccessToken);
  if (missing.length === 0) {
    $("loadPagesBtn").disabled = false;
    return showPagesMsg(`Tìm thấy ${res.pages.length} page, tất cả đã có token. Bấm "Lưu cài đặt" để lưu.`, "ok");
  }
  showPagesMsg(`Tìm thấy ${res.pages.length} page. Đang tự tạo token cho ${missing.length} page (khoảng ${Math.ceil(missing.length / 3)} giây)...`, "info");
  const gen = await chrome.runtime.sendMessage({ type: "generate-page-tokens", userToken: token, pageIds: missing.map((p) => p.id) });
  $("loadPagesBtn").disabled = false;
  if (!gen?.ok) return showPagesMsg(`Không tạo được token: ${gen?.error || "lỗi không rõ"}. Hãy dán Page Token thủ công.`, "error");

  const byId = new Map(pages.map((p) => [p.id, p]));
  const failed = [];
  for (const r of gen.results) {
    const page = byId.get(r.id);
    if (!page) continue;
    if (r.token) {
      page.pageAccessToken = r.token;
      page.manual = false;
    } else {
      failed.push({ name: page.name, error: r.error });
    }
  }
  renderPages();
  await saveSettings();

  const created = gen.results.length - failed.length;
  if (failed.length === 0) {
    return showPagesMsg(`Đã tạo token cho ${created} page và lưu cài đặt.`, "ok");
  }
  // Pancake từ chối tạo token khi page chưa có hoặc đã hết hạn gói cước -> cần gia hạn, dán token cũng không giúp được.
  const noPlan = failed.filter((f) => /gói cước/i.test(f.error));
  const other = failed.filter((f) => !noPlan.includes(f));
  const names = (list) => list.map((f) => f.name).join(", ");
  const parts = [`Đã tạo token cho ${created} page.`];
  if (noPlan.length) {
    parts.push(
      `${noPlan.length} page chưa có hoặc đã hết hạn gói cước Pancake (${names(noPlan)}): cần gia hạn gói trên Pancake thì mới đọc được, tạm thời extension sẽ bỏ qua các page này.`,
    );
  }
  if (other.length) {
    parts.push(
      `${other.length} page không tạo được (${other.map((f) => `${f.name}: ${f.error}`).join("; ")}): vào page đó trên Pancake → Cài đặt → Công cụ, sao chép Page Access Token dán vào ô của page.`,
    );
  }
  showPagesMsg(parts.join(" "), created ? "warn" : "error");
});

$("addManualBtn").addEventListener("click", () => {
  const id = $("manualId").value.trim();
  const token = $("manualToken").value.trim();
  if (!id || !token) return showPagesMsg("Cần nhập cả Page ID và Page Token.", "error");
  pages = pages.filter((p) => p.id !== id);
  pages.push({ id, name: $("manualName").value.trim() || id, platform: "", pageAccessToken: token, enabled: true, manual: true });
  $("manualId").value = $("manualToken").value = $("manualName").value = "";
  renderPages();
  showPagesMsg("Đã thêm page. Bấm \"Lưu cài đặt\" để lưu.", "ok");
});

async function load() {
  const { settings } = await chrome.storage.local.get("settings");
  const s = { ...DEFAULTS, ...(settings || {}) };
  pages = s.pages.map((p) => ({ ...p }));

  const hourSel = $("dailyHour");
  for (let i = 0; i < 24; i++) hourSel.append(h("option", { value: i }, `${String(i).padStart(2, "0")}:00`));

  $("userToken").value = s.pancakeUserToken;
  $("claudeKey").value = s.claudeApiKey;
  hourSel.value = String(s.dailyHour);
  $("intervalHours").value = s.intervalHours;
  document.querySelector(`input[name="mode"][value="${s.scheduleMode}"]`).checked = true;
  $("includeComments").checked = s.includeComments;
  $("notify").checked = s.notify;
  $("maxConv").value = s.maxConversationsPerPage;
  $("business").value = s.businessContext;
  renderPages();
}

async function saveSettings() {
  const intervalHours = Math.min(24, Math.max(1, Number($("intervalHours").value) || 3));
  const maxConv = Math.min(1000, Math.max(10, Number($("maxConv").value) || 150));
  const settings = {
    pancakeUserToken: $("userToken").value.trim(),
    claudeApiKey: $("claudeKey").value.trim(),
    pages,
    scheduleMode: document.querySelector('input[name="mode"]:checked')?.value || "daily",
    dailyHour: Number($("dailyHour").value),
    intervalHours,
    includeComments: $("includeComments").checked,
    maxConversationsPerPage: maxConv,
    businessContext: $("business").value.trim(),
    notify: $("notify").checked,
  };
  await chrome.storage.local.set({ settings });
  await chrome.runtime.sendMessage({ type: "settings-saved" });
  $("intervalHours").value = intervalHours;
  $("maxConv").value = maxConv;

  const ready = pages.some((p) => p.enabled && p.pageAccessToken);
  $("saveMsg").textContent = ready
    ? "Đã lưu. Bấm biểu tượng extension → \"Tổng hợp ngay\" để chạy thử."
    : "Đã lưu, nhưng chưa chọn page nào có token.";
  $("saveMsg").className = `small ${ready ? "" : "muted"}`;
}

$("saveBtn").addEventListener("click", saveSettings);

load();
