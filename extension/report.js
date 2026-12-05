import { h, fmtDateTime, fmtWaiting, pancakeLink } from "./ui.js";

const app = document.getElementById("app");
const LEVEL_LABEL = { cao: "Mức độ cao", trung_binh: "Trung bình", thap: "Thấp" };
const TYPE_LABEL = { INBOX: "Inbox", COMMENT: "Bình luận", LIVESTREAM: "Livestream" };
const USD_TO_VND = 26000;

function refLink(report, ref) {
  const t = report.threads.find((x) => x.ref === ref);
  if (!t) return h("a", { href: "#", title: "Không tìm thấy hội thoại" }, ref);
  return h("a", { href: pancakeLink(t.pageId, t.conversationId), target: "_blank", rel: "noopener", title: `${t.customer} · ${t.pageName}` }, `${ref} · ${t.customer}`);
}

function kpi(label, value, cls = "") {
  return h("div", { class: `card kpi ${cls}` }, h("div", { class: "num" }, value), h("div", { class: "muted small" }, label));
}

function section(title, count, ...body) {
  return h("section", { class: "card" }, h("h2", {}, title, count !== null ? h("span", { class: "count" }, `(${count})`) : null), ...body);
}

function renderUrgent(report) {
  const items = report.ai?.can_xu_ly_gap || [];
  if (!items.length) return null;
  return section(
    "Cần xử lý gấp",
    items.length,
    ...items.map((u) =>
      h(
        "div",
        { class: "list-item" },
        h("div", { class: "row" }, h("span", { class: "badge danger" }, "Gấp"), h("h3", {}, u.van_de)),
        h("p", { class: "small muted", style: { marginTop: "4px" } }, `Khách: ${u.khach} — ${u.ly_do}`),
        h("div", { class: "refs" }, refLink(report, u.ref)),
      ),
    ),
  );
}

function renderIssues(report) {
  const issues = report.ai?.nhom_van_de || [];
  if (!issues.length) return null;
  const max = Math.max(...issues.map((i) => i.so_hoi_thoai || 0), 1);
  return section(
    "Nhóm vấn đề khách hỏi",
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
        h("div", { class: "refs" }, ...(i.hoi_thoai || []).slice(0, 12).map((r) => refLink(report, r)), (i.hoi_thoai || []).length > 12 ? h("span", { class: "small muted" }, `+${i.hoi_thoai.length - 12}`) : null),
      ),
    ),
  );
}

function renderUnanswered(report) {
  const rows = report.unanswered || [];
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
              h("td", {}, h("div", { style: { fontWeight: 600 } }, u.customer), h("div", { class: "small muted" }, u.pageName)),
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

function renderFaq(report) {
  const items = report.ai?.cau_hoi_lap_lai || [];
  if (!items.length) return null;
  return section(
    "Câu hỏi lặp lại — gợi ý kịch bản trả lời",
    items.length,
    ...items.map((f) =>
      h(
        "div",
        { class: "list-item" },
        h("div", { class: "row" }, h("h3", {}, f.cau_hoi), h("span", { class: "badge" }, `${f.so_lan} lần`)),
        h("div", { class: "suggest" }, f.goi_y_tra_loi),
        h(
          "button",
          {
            class: "link small no-print",
            style: { marginTop: "6px" },
            onclick: async (e) => {
              await navigator.clipboard.writeText(f.goi_y_tra_loi);
              e.target.textContent = "Đã sao chép";
              setTimeout(() => (e.target.textContent = "Sao chép câu trả lời"), 1500);
            },
          },
          "Sao chép câu trả lời",
        ),
      ),
    ),
  );
}

function renderSideInfo(report) {
  const products = report.ai?.san_pham_quan_tam || [];
  const blocks = [];
  if (products.length) {
    blocks.push(
      section(
        "Sản phẩm được quan tâm",
        products.length,
        h(
          "table",
          {},
          h("tbody", {}, ...products.map((p) => h("tr", {}, h("td", {}, h("div", { style: { fontWeight: 600 } }, p.ten), p.ghi_chu ? h("div", { class: "small muted" }, p.ghi_chu) : null), h("td", { class: "num" }, `${p.so_lan} lần`)))),
        ),
      ),
    );
  }
  if (report.ai?.nhan_xet_cham_soc) blocks.push(section("Nhận xét cách chăm sóc khách", null, h("p", {}, report.ai.nhan_xet_cham_soc)));
  return blocks;
}

function renderFooter(report) {
  const lines = [];
  lines.push(`Đã đọc ${report.stats.conversations} hội thoại có tin nhắn của khách từ ${report.pages.length} page: ${report.pages.map((p) => `${p.name} (${p.error ? "lỗi" : p.conversations})`).join(", ")}.`);
  if (report.stats.skipped) lines.push(`${report.stats.skipped} hội thoại cũ hơn không được đưa vào phân tích vì vượt giới hạn dữ liệu một lần gửi Claude (vẫn được tính trong mục chưa trả lời).`);
  for (const e of report.errors || []) lines.push(`Lỗi page ${e.pageName}: ${e.error}`);
  if (report.usage) {
    const vnd = Math.round((report.usage.estimatedUsd * USD_TO_VND) / 100) * 100;
    lines.push(`Model ${report.model}. ${report.usage.inputTokens.toLocaleString("vi-VN")} token vào, ${report.usage.outputTokens.toLocaleString("vi-VN")} token ra. Chi phí ước tính ~${report.usage.estimatedUsd.toFixed(2)} USD (~${vnd.toLocaleString("vi-VN")}đ).`);
  }
  return h("footer", { class: "stack" }, ...lines.map((l) => h("p", {}, l)));
}

function toMarkdown(report) {
  const ai = report.ai || {};
  const ref = (r) => {
    const t = report.threads.find((x) => x.ref === r);
    return t ? `[${r} · ${t.customer}](${pancakeLink(t.pageId, t.conversationId)})` : r;
  };
  const out = [`# Báo cáo hội thoại Pancake`, `Kỳ: ${report.periodLabel}`, ""];
  if (ai.tong_quan) out.push("## Tổng quan", ai.tong_quan, "");
  if (ai.can_xu_ly_gap?.length) {
    out.push("## Cần xử lý gấp");
    for (const u of ai.can_xu_ly_gap) out.push(`- **${u.van_de}** — ${u.khach}: ${u.ly_do} (${ref(u.ref)})`);
    out.push("");
  }
  if (ai.nhom_van_de?.length) {
    out.push("## Nhóm vấn đề");
    for (const i of ai.nhom_van_de) {
      out.push(`### ${i.ten} — ${i.so_hoi_thoai} hội thoại (${LEVEL_LABEL[i.muc_do] || i.muc_do})`, i.mo_ta);
      for (const q of i.trich_dan || []) out.push(`> ${q}`);
      if (i.de_xuat) out.push(`**Đề xuất:** ${i.de_xuat}`);
      out.push("");
    }
  }
  if (report.unanswered?.length) {
    out.push("## Chưa trả lời");
    for (const u of report.unanswered) out.push(`- ${u.customer} (${u.pageName}) — chờ ${fmtWaiting(u.waitingMinutes)}: ${u.lastText}`);
    out.push("");
  }
  if (ai.cau_hoi_lap_lai?.length) {
    out.push("## Câu hỏi lặp lại");
    for (const f of ai.cau_hoi_lap_lai) out.push(`- **${f.cau_hoi}** (${f.so_lan} lần)\n  Gợi ý: ${f.goi_y_tra_loi}`);
    out.push("");
  }
  if (ai.san_pham_quan_tam?.length) {
    out.push("## Sản phẩm được quan tâm");
    for (const p of ai.san_pham_quan_tam) out.push(`- ${p.ten}: ${p.so_lan} lần${p.ghi_chu ? ` — ${p.ghi_chu}` : ""}`);
    out.push("");
  }
  if (ai.nhan_xet_cham_soc) out.push("## Nhận xét chăm sóc khách", ai.nhan_xet_cham_soc, "");
  return out.join("\n");
}

function download(report) {
  const blob = new Blob([toMarkdown(report)], { type: "text/markdown;charset=utf-8" });
  const a = h("a", { href: URL.createObjectURL(blob), download: `bao-cao-pancake-${report.id}.md` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function render(reports, id) {
  app.replaceChildren();
  if (!reports.length) {
    app.append(h("div", { class: "card empty stack" }, h("h2", {}, "Chưa có báo cáo nào"), h("p", { class: "muted" }, 'Bấm biểu tượng Trợ lý Pancake trên thanh Chrome → "Tổng hợp ngay".')));
    return;
  }
  const report = reports.find((r) => r.id === id) || reports[0];
  const select = h(
    "select",
    {
      "aria-label": "Chọn báo cáo",
      onchange: (e) => {
        history.replaceState(null, "", `?id=${e.target.value}`);
        render(reports, e.target.value);
      },
    },
    ...reports.map((r) => h("option", { value: r.id, selected: r.id === report.id }, `${fmtDateTime(r.createdAt)} · ${r.trigger === "schedule" ? "tự động" : "thủ công"}`)),
  );

  app.append(
    h(
      "header",
      { class: "top" },
      h("div", { class: "brand" }, h("img", { src: "icons/icon48.png", alt: "" }), h("div", {}, h("h1", {}, "Báo cáo hội thoại khách hàng"), h("p", { class: "muted" }, `Kỳ tổng hợp: ${report.periodLabel}`))),
      h("span", { class: "spacer" }),
      select,
      h("button", { onclick: () => download(report) }, "Tải .md"),
      h("button", { onclick: () => window.print() }, "In"),
    ),
  );

  const urgentCount = report.ai?.can_xu_ly_gap?.length || 0;
  app.append(
    h(
      "div",
      { class: "kpis" },
      kpi("Hội thoại có khách nhắn", report.stats.conversations),
      kpi("Tin nhắn của khách", report.stats.customerMessages),
      kpi("Cần xử lý gấp", urgentCount, urgentCount ? "alert" : ""),
      kpi("Chưa trả lời", report.unanswered.length, report.unanswered.length ? "warn" : ""),
    ),
  );

  if (!report.ai && report.exportedFiles?.length) {
    app.append(
      section(
        "Chờ Claude tổng hợp",
        null,
        h("p", {}, "Hội thoại đã được lưu vào thư mục Tải về (Downloads):"),
        h("ul", {}, ...report.exportedFiles.map((f) => h("li", {}, h("code", {}, f)))),
        h("p", {}, "Mở app Claude, vào thư mục pancake và gõ ", h("b", {}, "/tong-hop-pancake"), " để Claude đọc và viết báo cáo."),
      ),
      ...[renderUnanswered(report)].filter(Boolean),
      renderFooter(report),
    );
    return;
  }
  if (!report.ai) {
    app.append(h("div", { class: "card empty" }, h("p", { class: "muted" }, "Không có hội thoại nào có tin nhắn của khách trong kỳ này.")), renderFooter(report));
    return;
  }

  app.append(section("Tổng quan", null, h("p", {}, report.ai.tong_quan)));
  const urgent = renderUrgent(report);
  if (urgent) {
    urgent.classList.add("urgent");
    app.append(urgent);
  }
  const issues = renderIssues(report);
  const side = renderSideInfo(report);
  if (issues && side.length) app.append(h("div", { class: "two" }, issues, h("div", { class: "stack" }, ...side)));
  else app.append(...[issues, ...side].filter(Boolean));
  app.append(...[renderUnanswered(report), renderFaq(report)].filter(Boolean), renderFooter(report));
}

async function load() {
  const { reports = [] } = await chrome.storage.local.get("reports");
  render(reports, new URLSearchParams(location.search).get("id"));
}

chrome.storage.onChanged.addListener((changes) => {
  if (changes.reports) load();
});
load();
