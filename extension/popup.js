import { h, fmtDateTime, ALARM_NAME } from "./ui.js";

const $ = (id) => document.getElementById(id);

async function render() {
  const { settings = {}, runState = {}, reports = [] } = await chrome.storage.local.get(["settings", "runState", "reports"]);

  const missing = [];
  if (!(settings.pages || []).some((p) => p.enabled && p.pageAccessToken)) missing.push("page Pancake");
  $("setup").hidden = missing.length === 0;
  $("setup").textContent = missing.length ? `Chưa cài: ${missing.join(", ")}. Bấm "Cài đặt" để hoàn tất.` : "";

  const status = $("status");
  status.replaceChildren();
  if (runState.running) {
    status.append(h("span", { class: "spinner", "aria-hidden": "true" }), h("span", {}, runState.progress || "Đang chạy..."));
  } else if (runState.lastRun) {
    const { ok, at, error } = runState.lastRun;
    status.append(
      h("span", { class: `badge ${ok ? "ok" : "danger"}` }, ok ? "Xong" : "Lỗi"),
      h("span", {}, ok ? `Lần chạy gần nhất: ${fmtDateTime(at)}` : `${fmtDateTime(at)} — ${error}`),
    );
  } else {
    status.append(h("span", { class: "muted" }, "Chưa chạy lần nào."));
  }

  const alarm = await chrome.alarms.get(ALARM_NAME);
  $("next").textContent = alarm ? `Tự động chạy lần tới: ${fmtDateTime(alarm.scheduledTime)}` : "Chưa bật chạy tự động.";

  $("runBtn").disabled = Boolean(runState.running) || missing.length > 0;
  $("reportBtn").disabled = reports.length === 0;
}

$("runBtn").addEventListener("click", async () => {
  $("runBtn").disabled = true;
  const res = await chrome.runtime.sendMessage({ type: "run-now", lookbackHours: Number($("lookback").value) });
  const msg = $("runMsg");
  msg.hidden = false;
  msg.className = `small notice ${res?.started ? "info" : "error"}`;
  msg.textContent = res?.started
    ? "Đã bắt đầu. Có thể đóng cửa sổ này, xong sẽ có thông báo."
    : res?.reason || "Không bắt đầu được.";
  render();
});

$("reportBtn").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("report.html") }));
$("settingsBtn").addEventListener("click", () => chrome.runtime.openOptionsPage());

chrome.storage.onChanged.addListener(render);
render();
