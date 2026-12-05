// Nối bot chạy thật vào máy chủ SALE: dựng kho + Pancake + AI + bộ máy, nhịp hẹn giờ 30 giây, webhook Pancake (không cần đăng nhập,
// mã bí mật trong URL), API cho màn Cài đặt bot › Chạy bot / Hội thoại (docs/BOT-CHAY-THAT.md mục 3).
// API key Anthropic + mã webhook nằm trong settings.json của SALE (botApiKey, botWebhookKey) — không bao giờ gửi xuống trình duyệt.

import path from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { moKhoBot } from "./kho-bot.js";
import { createPancakeBot } from "./pancake-bot.js";
import { createAiBot } from "./ai-bot.js";
import { createBotMay, trongGio } from "./may-bot.js";
import { soLieuGan } from "./so-lieu-bot.js";
import { createCanhBao } from "./canh-bao.js";
import { apiHocBot } from "./hoc-bot.js";
import { createTelegram } from "../telegram.js";
import { runClaude } from "../claude.js";
import { createHoiTin } from "./hoi-tin.js";
import { goiNao, coNao } from "../goi-nao.js";

const DUONG_WEBHOOK = "/api/bot/webhook/";
const LY_DO = {
  tat: "Bot đang tắt ở page này", sp: "Chưa gán sản phẩm", token: "Page chưa có token Pancake", khoa: "Chưa nhập API key Anthropic",
  khan: "Đang tắt khẩn mọi page", kb: "Kịch bản sản phẩm chưa duyệt", qt: "Sản phẩm chưa có quy trình bot", qtd: "Quy trình bot chưa duyệt",
};

// Chọn đường AI cho từng lượt: có API key → API. Chưa có key → CHỈ page chế độ "Chỉ người thử" (thử nội bộ) được chạy bằng gói Claude
// (claude -p, token gói ở Cài đặt chung — như chat thử). Page "Mọi khách" (khách thật) không bao giờ đi gói: thiếu key → lỗi khoá.
export function taoAiChon({ store, aiApi, chayGoi = runClaude, claudeBin = "claude" }) {
  return {
    async goi({ system, prompt, schema, model, cheDo, suyNghi }) {
      const s = await store.getSettings();
      if (s.botApiKey || cheDo !== "thu") return aiApi.goi({ system, prompt, schema, model, suyNghi });
      if (!s.claudeToken) throw Object.assign(new Error("Chưa có khoá AI: thử nội bộ cần token gói Claude (Cài đặt chung), khách thật cần API key"), { khoa: true });
      const ten = model === "haiku" ? "haiku" : "sonnet";
      const t0 = Date.now();
      const { data } = await chayGoi({ system, prompt, schema, model: ten, token: s.claudeToken, bin: claudeBin, timeoutMs: 120_000 });
      return { data, usage: {}, model: `goi-claude-${ten}`, ms: Date.now() - t0, usd: 0 };
    },
  };
}

export async function taoBot({ dataDir, store, kichBan, fetchImpl = fetch, now = Date.now, log = console, tickMs = 30_000, pancake, ai, chayNgay = true, claudeBin = "claude", chayGoi = runClaude }) {
  const kho = moKhoBot(path.join(dataDir, "bot.db"));
  let s0 = await store.getSettings();
  if (!s0.botWebhookKey) s0 = await store.saveSettings({ botWebhookKey: randomBytes(24).toString("base64url") });
  let maWebhook = s0.botWebhookKey;
  const qtDem = new Map();
  const nguon = {
    async cauHinh() {
      const [kb, s] = await Promise.all([kichBan.xem(), store.getSettings()]);
      // Chế độ "Không dùng AI": chạy được không cần khoá (chỉ tin soạn sẵn + trả lời mẫu)
      // co_khoa: API key (bắt buộc cho "Mọi khách"); co_goi: token gói Claude — CHỈ dùng cho chế độ "Chỉ người thử" (thử nội bộ)
      return { bat: s.botBat !== false, co_khoa: Boolean(s.botApiKey), co_goi: Boolean(s.claudeToken), cai_dat: kb.cai_dat, page: kb.page, kich_ban: kb.kich_ban };
    },
    async trangPage(id) {
      const p = ((await store.getSettings()).pages || []).find((x) => String(x.id) === String(id));
      return p ? { id: String(p.id), name: p.name || String(p.id), token: p.pageAccessToken || "" } : null;
    },
    // Quy trình bot nằm ở Bộ não; giữ 60 giây (sửa / duyệt xong thì bot dùng bản mới sau ≤ 1 phút). Bộ não lỗi → dùng bản đang giữ.
    async quyTrinh(spId) {
      const c = qtDem.get(spId);
      if (c && now() - c.luc < 60_000) return c.v;
      if (!coNao()) return null;
      try {
        const r = await goiNao("GET", `/quy-trinh/${encodeURIComponent(spId)}`, null, 15000);
        const v = r.status === 200 && r.data?.noi_dung ? { trang_thai: r.data.trang_thai, noi_dung: r.data.noi_dung } : null;
        if (r.status === 200 || r.status === 404) { qtDem.set(spId, { luc: now(), v }); return v; }
        if (c) return c.v;   // Bộ não lỗi 5xx → dùng bản đang giữ; chưa có bản nào → báo lỗi (bot ghi lỗi + hẹn lại, không coi là "chưa có quy trình")
        throw new Error(`Bộ não trả lỗi ${r.status}`);
      } catch (e) {
        if (c) return c.v;
        throw e;
      }
    },
    async mau(spId, cau) {
      if (!coNao()) return [];
      const r = await goiNao("GET", `/kho-hoc/${encodeURIComponent(spId)}/mau?cau=${encodeURIComponent(cau)}`, null, 8000);
      return r.status === 200 && Array.isArray(r.data?.mau) ? r.data.mau : [];
    },
    docAnh: (spId, anhId) => kichBan.docAnh(spId, anhId),
  };
  const pancakeDung = pancake || createPancakeBot({ fetchImpl });   // 1 bộ gửi chung (chung hàng đợi 5 lệnh/giây/page)
  const aiApi = ai || createAiBot({ layKhoa: async () => (await store.getSettings()).botApiKey || "" });
  const may = createBotMay({ kho, nguon, now, log, pancake: pancakeDung, ai: taoAiChon({ store, aiApi, chayGoi, claudeBin }) });
  // Bot tự hỏi Pancake mỗi 3 giây (không cần webhook — webhook Pancake tốn thêm suất gói cước). Chỉ page đang bật, đã có khoá AI.
  const hoiTin = createHoiTin({
    kho, may, now, log,
    pancake: pancakeDung,
    layPageBat: async () => {
      const [kb, s] = await Promise.all([kichBan.xem(), store.getSettings()]);
      if (s.botBat === false) return [];
      const khongAi = kb.cai_dat?.chung?.model === "khong_ai";
      const bl = Boolean(kb.cai_dat?.binh_luan?.tra_loi || kb.cai_dat?.binh_luan?.inbox);
      // page chạy được: có API key / Không dùng AI / chế độ thử + có gói Claude
      return (s.pages || []).filter((p) => { const g = kb.page?.[p.id]; return p.pageAccessToken && g?.kich_ban_id && g.che_do && g.che_do !== "tat"
        && (s.botApiKey || khongAi || (g.che_do === "thu" && s.claudeToken)); })
        .map((p) => ({ id: String(p.id), token: p.pageAccessToken, binh_luan: bl }));
    },
  });
  const webhookHayHoiTin = () => Math.max(may.webhookCuoi || 0, hoiTin.trangThai().lan_cuoi || 0) || null;
  // Báo Telegram (cùng nơi nhận báo cáo SALE) khi bot lỗi / bị chặn nhiều, webhook im lặng, khoá AI hỏng
  const canhBao = createCanhBao({
    kho, now,
    guiTelegram: async (chu) => {
      const s = await store.getSettings();
      if (!s.telegramToken || !s.telegramChatId) throw new Error("Chưa cài Telegram");
      const chatId = await createTelegram({ token: s.telegramToken, fetchImpl }).sendText(s.telegramChatId, chu);
      if (chatId && chatId !== s.telegramChatId) await store.saveSettings({ telegramChatId: chatId });
    },
    layPageDangBat: async () => {
      const [kb, s] = await Promise.all([kichBan.xem(), store.getSettings()]);
      if (s.botBat === false || !s.botApiKey || !trongGio(kb.cai_dat?.gio_chay, now())) return [];
      const ten = new Map((s.pages || []).map((p) => [String(p.id), p.name || String(p.id)]));
      return Object.entries(kb.page || {}).filter(([, g]) => g.kich_ban_id && g.che_do && g.che_do !== "tat").map(([id]) => ({ id, name: ten.get(id) || id }));
    },
    layWebhookCuoi: webhookHayHoiTin,   // "im lặng" = không nhận được tin từ Pancake (webhook hoặc tự hỏi)
  });
  const nhip = [];
  if (chayNgay) {
    nhip.push(setInterval(() => may.tick().catch((e) => log.error?.("[bot] tick:", e.message)), tickMs));
    nhip.push(setInterval(() => canhBao.kiem().catch(() => {}), 5 * 60_000));
    nhip.push(setInterval(() => hoiTin.nhip().catch((e) => log.error?.("[bot] hỏi tin:", e.message)), 3000));
    nhip.push(setTimeout(() => may.tick().catch(() => {}), 3000));   // hẹn còn treo lúc khởi động lại
    for (const h of nhip) h.unref?.();
  }

  // Webhook Pancake: mã sai → 404; đúng → trả 200 NGAY rồi mới xử lý (Pancake treo webhook nếu lỗi / chậm nhiều)
  async function webhook(req, res, url, { json, readBody }) {
    let ma = "";
    try { ma = decodeURIComponent(url.pathname.slice(DUONG_WEBHOOK.length)); } catch { /* mã hỏng */ }
    const a = Buffer.from(ma), b = Buffer.from(maWebhook || "");
    if (!b.length || a.length !== b.length || !timingSafeEqual(a, b)) return json(res, 404, { error: "Không tìm thấy" });
    let body = null;
    try { body = await readBody(req); }
    catch { req.resume(); return json(res, 200, { ok: true }, { connection: "close" }); }   // vẫn 200 (Pancake không treo webhook)
    json(res, 200, { ok: true });
    if (body) may.nhanWebhook(body).catch((e) => log.error?.("[bot] webhook:", e.message));
  }

  async function trangThai({ suaCaiDat, goc }) {
    const [s, kb] = await Promise.all([store.getSettings(), kichBan.xem()]);
    const pages = [];
    for (const p of s.pages || []) {
      const g = kb.page?.[p.id] || {};
      const cheDo = g.che_do || (g.bot ? "tat_ca" : "tat");
      const k = kb.kich_ban.find((x) => x.id === g.kich_ban_id);
      const coAiPage = s.botApiKey || kb.cai_dat?.chung?.model === "khong_ai" || (cheDo === "thu" && s.claudeToken);
      let lyDo = cheDo === "tat" ? LY_DO.tat : !k ? LY_DO.sp : !p.pageAccessToken ? LY_DO.token : !coAiPage ? LY_DO.khoa
        : s.botBat === false ? LY_DO.khan : cheDo === "tat_ca" && k.trang_thai !== "da_duyet" ? LY_DO.kb : "";
      if (!lyDo && k) {
        try {
          const qt = await nguon.quyTrinh(k.id);
          if (!qt) lyDo = LY_DO.qt;
          else if (cheDo === "tat_ca" && qt.trang_thai !== "da_duyet") lyDo = LY_DO.qtd;
        } catch { lyDo = "Không hỏi được Bộ não"; }
      }
      pages.push({ id: String(p.id), name: p.name || String(p.id), che_do: cheDo, kich_ban_id: g.kich_ban_id || null, kich_ban_ten: k?.ten || "",
        san_sang: !lyDo, ly_do: lyDo, quang_cao: g.quang_cao || {} });
    }
    const t = now();
    const gan = new Set(Object.entries(kb.page || {}).flatMap(([pid, g]) => Object.keys(g.quang_cao || {}).map((ad) => `${pid}|${ad}`)));
    const khoa = s.botApiKey || "";
    return {
      bat: s.botBat !== false,
      co_khoa: Boolean(khoa), khoa_cuoi: khoa ? khoa.slice(-4) : "", khong_ai: kb.cai_dat?.chung?.model === "khong_ai",
      thu_bang_goi: !khoa && Boolean(s.claudeToken),   // chưa có API key: page chế độ thử chạy bằng gói Claude (thử nội bộ)
      webhook_url: suaCaiDat && goc ? `${goc}${DUONG_WEBHOOK}${maWebhook}` : null,
      webhook_cuoi: may.webhookCuoi,
      hoi_tin: { ...hoiTin.trangThai(), nhip_giay: 3 },   // bot tự hỏi Pancake (không cần webhook)
      nhan_tin_cuoi: webhookHayHoiTin(),
      pages,
      so_lieu: soLieuGan(kho.db, t),
      nhat_ky: kho.nhatKyGan(60),
      hoi_thoai: kho.dsHoiThoai(100).map((h) => ({ ...h, the_cuoi: h.the_da_gan || [] })),
      ad_moi: kho.dsAd().filter((r) => !gan.has(`${r.page_id}|${r.ad_id}`)).map((r) => ({ page_id: r.page_id, ad_id: r.ad_id, ten_ad: r.ten_ad || "", so_hoi_thoai: r.n, lan_cuoi: r.cuoi })),
    };
  }

  // API cho giao diện. Trả { status, data } hoặc null nếu không phải route của bot. (Quyền mục đã kiểm ở server.js — API_SECTIONS.)
  async function api(route, { url, readBody, who = "", suaCaiDat = false, goc = "" }) {
    if (route === "GET /api/bot/trang-thai") return { status: 200, data: await trangThai({ suaCaiDat, goc }) };
    if (route === "POST /api/bot/cai-dat") {
      const b = await readBody();
      const patch = {};
      if (typeof b.bat === "boolean") patch.botBat = b.bat;
      if (typeof b.api_key === "string" && b.api_key.trim()) {
        const k = b.api_key.trim();
        if (/^sk-ant-oat/.test(k)) return { status: 400, data: { error: "Đây là token gói Claude (sk-ant-oat…), không phải API key. API key lấy ở console.anthropic.com › API Keys, bắt đầu bằng sk-ant-api…" } };
        if (!/^sk-ant-api\d*-[\w-]{20,300}$/.test(k)) return { status: 400, data: { error: "API key Anthropic phải bắt đầu bằng sk-ant-api… (console.anthropic.com › API Keys)" } };
        patch.botApiKey = k;
      }
      if (b.xoa_khoa === true) patch.botApiKey = "";
      if (b.doi_webhook === true) patch.botWebhookKey = randomBytes(24).toString("base64url");
      if (Object.keys(patch).length) {
        const s = await store.saveSettings(patch);
        maWebhook = s.botWebhookKey;
        may.boDem();
        kho.ghiNhatKy(now(), null, null, "cai_dat", { ai: who, ...("botBat" in patch ? { bat: patch.botBat } : {}), ...("botApiKey" in patch ? { khoa: patch.botApiKey ? "doi" : "xoa" } : {}), ...(patch.botWebhookKey ? { webhook: "doi" } : {}) });
      }
      return { status: 200, data: await trangThai({ suaCaiDat, goc }) };
    }
    if (route === "GET /api/bot/hoi-thoai") {
      const conv = String(url.searchParams.get("conv_id") || "").slice(0, 200);
      const hc = kho.hoiThoai(conv);
      if (!hc) return { status: 404, data: { error: "Không có cuộc chat này" } };
      return { status: 200, data: { hoi_thoai: { ...hc, the_cuoi: hc.the_da_gan || [] }, tin: kho.tinCuaHoiThoai(conv, 200), nhat_ky: kho.nhatKyHoiThoai(conv, 100) } };
    }
    if (route === "POST /api/bot/hoi-thoai") {
      const b = await readBody();
      const conv = String(b.conv_id || "").slice(0, 200);
      try {
        if (b.hanh_dong === "tam_dung") return { status: 200, data: { hoi_thoai: may.tamDung(conv, who) } };
        if (b.hanh_dong === "bat_lai") return { status: 200, data: { hoi_thoai: may.batLai(conv, who) } };
      } catch (e) { return { status: 404, data: { error: e.message } }; }
      return { status: 400, data: { error: "Hành động không hợp lệ" } };
    }
    return null;
  }

  return {
    kho, may, webhook, api, canhBao, hoiTin,
    laWebhook: (req, url) => req.method === "POST" && url.pathname.startsWith(DUONG_WEBHOOK),
    hocBot: (url) => apiHocBot({ url, db: kho.db, nowMs: now() }),   // Bộ não đọc hội thoại bot để đề xuất sửa Hướng dẫn
    dung() { for (const h of nhip) clearInterval(h); may.dung(); },
  };
}
