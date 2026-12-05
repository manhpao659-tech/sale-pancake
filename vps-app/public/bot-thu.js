// Màn Quy trình bot: BỘ THỬ (chạy cả loạt câu khách, chấm điểm) + ĐỀ XUẤT SỬA HƯỚNG DẪN từ Bộ não.
// app.js gọi taoBoThu(...) trong màn sửa quy trình, gắn 2 nút trả về vào thanh Lưu (cạnh nút kiểm tra).
// Bấm nút → mở NGĂN bên phải thay chỗ khung chat thử (màn rộng) — không che ô đang soạn; màn hẹp mở dạng tấm phủ có nút đóng.
// Mọi chữ (câu khách, câu bot, nhận xét, hướng dẫn) chèn bằng textContent qua h() — không dùng innerHTML.

import { h, fmtDateTime } from "./ui.js";

const NHOM = {
  chao: "Chào hỏi", gia: "Hỏi giá", ship: "Ship / giao hàng", tac_dung: "Tác dụng", doi_tuong: "Trẻ em / bà bầu", xuat_xu: "Xuất xứ",
  nghi_gia: "Nghi hàng giả", dat: "Chê đắt", suy_nghi: "Để suy nghĩ", mo_ho: "Tin mơ hồ", so_sai: "Số sai", cho_so: "Cho số",
  nang: "Triệu chứng nặng", khieu_nai: "Khiếu nại", lac_de: "Không liên quan", cach_dung: "Cách dùng", combo: "Combo",
  mua: "Muốn mua", thanh_toan: "Thanh toán", kho_hoc: "Từ kho học", khac: "Khác",
};
const MAX_CAU = 60;
const HOI_LAI_MS = 3000;
const NGUON = { bo_thu: "Từ bộ thử", bot_that: "Từ bot chạy thật" };
const TT_DX = { moi: ["xanh", "Mới"], da_ap_dung: ["ok", "Đã áp dụng"], bo: ["", "Đã bỏ"] };

// Biểu tượng riêng của màn này (bảng hình cố định, dựng bằng createElementNS)
const HINH = {
  thu: ["M9 3h6", "M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3", "M7.5 14h9"],
  chay: ["M7 4.5v15l12-7.5z"],
  dong: ["M18 6 6 18", "M6 6l12 12"],
  loc: ["M3 5h18l-7 8v6l-4 2v-8z"],
  so: ["M5 3h14v18H5z", "M9 7h6", "M9 11h6", "M9 15h3"],
  kho: ["M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z", "M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"],
  lai: ["M21 12a9 9 0 1 1-2.6-6.4L21 8", "M21 3v5h-5"],
  nao: ["M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z", "M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z"],
  them: ["M12 5v14", "M5 12h14"],
  xoa: ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6"],
  len: ["M12 19V5", "m5 12 7-7 7 7"],
  xuong: ["M12 5v14", "m19 12-7 7-7-7"],
};
function hinh(ten, co = 15) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [a, v] of Object.entries({ viewBox: "0 0 24 24", width: co, height: co, fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "ic" })) svg.setAttribute(a, v);
  for (const d of HINH[ten] || []) { const p = document.createElementNS(ns, "path"); p.setAttribute("d", d); svg.append(p); }
  return svg;
}

const datCon = (el, ...con) => el.replaceChildren(...con.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
const soVi = (x, le = 1) => Number(x).toLocaleString("vi-VN", { maximumFractionDigits: le, minimumFractionDigits: le && x % 1 ? 1 : 0 });
const khoa = (chu) => String(chu || "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").replace(/[\s?.!,…]+$/u, "").trim() || String(chu || "");
const cungCau = (a, b) => khoa(a.chu) === khoa(b.chu) && !!a.co_so === !!b.co_so;
const mauDiem = (d) => (typeof d !== "number" ? "rong" : d >= 4 ? "tot" : d === 3 ? "vua" : "kem");

// Mã ngắn của hướng dẫn (giống maHd ở máy chủ: sha1, 12 ký tự) — để biết kết quả còn đúng bản đang soạn không
async function maHd(s) {
  try {
    const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(String(s || "")));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 12);
  } catch { return null; }   // trang không phải https → bỏ qua dấu "bản cũ"
}

// So khác biệt theo dòng (bảng LCS) giữa hướng dẫn hiện tại và hướng dẫn mới → [{ loai: "giu" | "them" | "bot", chu }]
export function soKhac(cu, moi) {
  const a = String(cu || "").replace(/\r\n?/g, "\n").split("\n");
  const b = String(moi || "").replace(/\r\n?/g, "\n").split("\n");
  // bỏ phần đầu / cuối giống nhau cho bảng nhỏ lại
  let dau = 0;
  while (dau < a.length && dau < b.length && a[dau] === b[dau]) dau++;
  let cuoi = 0;
  while (cuoi < a.length - dau && cuoi < b.length - dau && a[a.length - 1 - cuoi] === b[b.length - 1 - cuoi]) cuoi++;
  const A = a.slice(dau, a.length - cuoi), B = b.slice(dau, b.length - cuoi);
  const giua = [];
  if (A.length * B.length > 2_500_000) {
    // quá dài để so từng dòng → coi như thay cả đoạn giữa
    giua.push(...A.map((chu) => ({ loai: "bot", chu })), ...B.map((chu) => ({ loai: "them", chu })));
  } else {
    const n = A.length, m = B.length;
    const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { giua.push({ loai: "giu", chu: A[i] }); i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) giua.push({ loai: "bot", chu: A[i++] });
      else giua.push({ loai: "them", chu: B[j++] });
    }
    while (i < n) giua.push({ loai: "bot", chu: A[i++] });
    while (j < m) giua.push({ loai: "them", chu: B[j++] });
  }
  return [...a.slice(0, dau).map((chu) => ({ loai: "giu", chu })), ...giua, ...a.slice(a.length - cuoi).map((chu) => ({ loai: "giu", chu }))];
}

// Vẽ khác biệt: dòng thêm xanh / bớt đỏ, dòng giống nhau dài thì gập lại (bấm để mở), giữ 2 dòng quanh chỗ đổi
function veKhac(ds) {
  const GIU = 2;
  const doi = ds.map((x) => x.loai !== "giu");
  const gan = ds.map((_, i) => doi.slice(Math.max(0, i - GIU), i + GIU + 1).some(Boolean));
  const dong = (x) => h("div", { class: `bt-dx-dong ${x.loai}` }, h("span", { class: "bt-dx-ky", "aria-hidden": "true" }, x.loai === "them" ? "+" : x.loai === "bot" ? "−" : ""),
    h("span", { class: "bt-dx-chu" }, x.chu || " "));
  const ra = [];
  for (let i = 0; i < ds.length;) {
    if (gan[i]) { ra.push(dong(ds[i])); i++; continue; }
    let j = i;
    while (j < ds.length && !gan[j]) j++;
    const doan = ds.slice(i, j);
    if (doan.length <= 3) ra.push(...doan.map(dong));
    else {
      const nut = h("button", { type: "button", class: "bt-dx-gap" }, `… ${doan.length} dòng giống nhau — bấm để xem`);
      nut.addEventListener("click", () => nut.replaceWith(...doan.map(dong)));
      ra.push(nut);
    }
    i = j;
  }
  return h("div", { class: "bt-dx-khac", role: "group", "aria-label": "So sánh khác biệt" }, ...ra);
}

// ===================== Bộ điều khiển: 2 nút ở thanh Lưu + ngăn bên phải =====================
// ic / toast / api / baoLoi: công cụ của app.js. layNoiDung() → bản quy trình đang soạn { huong_dan_ai, mo_dau, mo_dau_xin_so, luat }.
// apDungHd(chữ): đưa Hướng dẫn mới vào ô Hướng dẫn cho AI đang soạn (app.js lo phần chuyển bước + đánh dấu chưa lưu).
export function taoBoThu({ ic, toast, api, spId, sua = false, layNoiDung = () => ({}), apDungHd = () => {}, baoLoi }) {
  const loi = baoLoi || ((e) => toast(`Lỗi: ${e.message}`, "loi"));
  const st = {
    tab: "thu", xem: "kq", chiChuaDat: false,
    du: null, loiTai: "",            // GET /bo-thu
    cau: null, cauBan: false,        // danh sách câu đang sửa (bản sao)
    dx: null, dxLoi: "",             // GET /quy-trinh/de-xuat
    chayLai: new Set(), moKhac: new Set(), hdMa: null, vuaApDung: false, dangGui: false,
  };
  let henThu = null, henDx = null;
  const sid = encodeURIComponent(spId);
  const chip = (lop, ...con) => h("span", { class: `bt-chip ${lop}` }, ...con);
  const chepCau = (ds) => (ds || []).map((c) => ({ chu: c.chu, co_so: !!c.co_so, nhom: c.nhom || "khac" }));

  const nutThu = h("button", { type: "button", class: "bt-nut-kiem bt-thu-nut", "aria-expanded": "false", title: "Bộ thử: chạy cả loạt câu khách hay gặp qua bot, chấm điểm từng câu", onclick: () => bam("thu") });
  const nutDx = h("button", { type: "button", class: "bt-nut-kiem bt-thu-nut", "aria-expanded": "false", title: "Đề xuất sửa Hướng dẫn cho AI từ Bộ não", onclick: () => bam("dx") });
  const ngan = h("aside", { class: "bt-ngan", "aria-label": "Bộ thử và đề xuất từ Bộ não" });
  const tabEl = h("div", { class: "bt-ngan-tab", role: "tablist" });
  const thanEl = h("div", { class: "bt-ngan-than" });
  datCon(ngan, h("div", { class: "bt-ngan-dau" }, tabEl,
    h("button", { type: "button", class: "bt-icon-nut bt-ngan-dong", title: "Đóng (Esc)", "aria-label": "Đóng", onclick: () => dong() }, hinh("dong", 16))), thanEl);

  const moi = () => (st.dx?.ds || []).filter((x) => x.trang_thai === "moi").length;
  function vePill() {
    const tt = st.du?.dang_chay, t = st.du?.lan_cuoi?.tong;
    const lop = tt ? "dang" : t?.tong ? (t.dat / t.tong >= 0.8 ? "ok" : t.dat / t.tong >= 0.6 ? "vang" : "do") : "";
    nutThu.className = `bt-nut-kiem bt-thu-nut ${lop}`;
    datCon(nutThu, tt ? h("span", { class: "bt-thu-cham", "aria-hidden": "true" }) : hinh("thu", 13), "Bộ thử",
      tt ? h("span", { class: "bt-thu-dem" }, `${tt.xong}/${tt.tong}`) : t?.tong ? h("span", { class: "bt-thu-dem" }, `${t.dat}/${t.tong} đạt`) : null);
    const m = moi();
    nutDx.className = `bt-nut-kiem bt-thu-nut ${m || st.dx?.dang_tao ? "tim" : ""}`;
    datCon(nutDx, hinh("nao", 13), "Đề xuất từ Bộ não", m ? h("span", { class: "bt-thu-dem" }, m) : st.dx?.dang_tao ? h("span", { class: "bt-thu-cham", "aria-hidden": "true" }) : null);
    nutThu.setAttribute("aria-expanded", String(ngan.isConnected && st.tab === "thu"));
    nutDx.setAttribute("aria-expanded", String(ngan.isConnected && st.tab === "dx"));
  }

  // ---- mở / đóng ngăn: gắn vào lưới .bt-qt (thay chỗ khung chat thử ở màn rộng) ----
  const phim = (e) => { if (!ngan.isConnected) return document.removeEventListener("keydown", phim); if (e.key === "Escape" && !e.defaultPrevented) dong(); };
  function mo(tab) {
    const luoi = nutThu.closest(".bt-qt") || nutDx.closest(".bt-qt");
    if (!luoi) return;
    st.tab = tab;
    if (!ngan.isConnected) { luoi.append(ngan); document.addEventListener("keydown", phim); }
    luoi.classList.add("bt-co-ngan");
    ve();
    if (tab === "thu") taiThu(!st.du?.lan_cuoi?.ket_qua); else taiDx();
  }
  function dong() {
    ngan.parentElement?.classList.remove("bt-co-ngan");
    ngan.remove();
    document.removeEventListener("keydown", phim);
    vePill();
  }
  const bam = (tab) => (ngan.isConnected && st.tab === tab ? dong() : mo(tab));

  function veTab() {
    const m = moi();
    datCon(tabEl, ...[["thu", "Bộ thử", hinh("thu", 14)], ["dx", "Đề xuất từ Bộ não", hinh("nao", 14)]].map(([v, ten, icon]) => h("button", {
      type: "button", role: "tab", "aria-selected": String(st.tab === v), onclick: () => { if (st.tab !== v) mo(v); } },
    icon, ten, v === "dx" && m ? h("span", { class: "bt-thu-dem" }, m) : null)));
    vePill();
  }
  function ve() {
    veTab();
    if (st.tab === "thu") veThu(); else veDx();
    thanEl.scrollTop = 0;
  }

  // ---- tải + hỏi lại tiến độ mỗi 3 giây khi đang chạy ----
  async function taiThu(day, vuaXong = false) {
    try {
      const r = await api(`/api/kich-ban/bo-thu?id=${sid}${day ? "" : "&gon=1"}`);
      const cu = st.du?.lan_cuoi;
      const xongLuot = vuaXong || (!!st.du?.dang_chay && !r.dang_chay);
      // bản gọn: giữ bảng kết quả đang có nếu lần chạy chưa đổi
      if (!day && r.lan_cuoi && cu?.ket_qua && cu.luc === r.lan_cuoi.luc && cu.sua_luc === r.lan_cuoi.sua_luc) r.lan_cuoi = cu;
      st.du = r; st.loiTai = "";
      if (!st.cauBan) st.cau = chepCau(r.cau);
      // ngăn đang mở mà chưa có bảng kết quả (lần đầu / vừa chạy xong) → tải bản đầy đủ, giữ cờ "vừa xong" để báo
      if (r.lan_cuoi && !r.lan_cuoi.ket_qua && ngan.isConnected) return taiThu(true, xongLuot);
      if (xongLuot) {
        st.chayLai.clear();
        const t = r.lan_cuoi?.tong;
        if (t) toast(`Bộ thử chạy xong: ${t.dat}/${t.tong} câu đạt${t.diem_tb != null ? ` · điểm TB ${soVi(t.diem_tb)}` : ""}.`, "ok");
      }
      vePill();
      if (ngan.isConnected && st.tab === "thu") { if (xongLuot || day) veThu(); else veTong(); }
    } catch (e) {
      st.loiTai = e.message;
      vePill();
      if (ngan.isConnected && st.tab === "thu") veThu();
    }
    theoDoi();
  }
  function theoDoi() {
    clearTimeout(henThu);
    if (st.du?.dang_chay) henThu = setTimeout(() => { if (nutThu.isConnected) taiThu(false); }, HOI_LAI_MS);
  }
  async function taiDx() {
    try { st.dx = await api(`/api/kich-ban/quy-trinh/de-xuat?id=${sid}`); st.dxLoi = ""; }
    catch (e) { st.dx = null; st.dxLoi = e.message; }
    if (ngan.isConnected) veTab(); else vePill();
    if (ngan.isConnected && st.tab === "dx") veDx();
    clearTimeout(henDx);
    if (st.dx?.dang_tao) henDx = setTimeout(() => { if (nutDx.isConnected) taiDx(); }, 4000);
  }

  // ---- chạy ----
  async function luuCau(imLang) {
    const ds = st.cau.filter((c) => c.chu.trim());
    if (!ds.length) { toast("Danh sách câu đang trống — thêm ít nhất 1 câu.", "loi"); return false; }
    try {
      const r = await api("/api/kich-ban/bo-thu/cau", { id: spId, cau: ds });
      st.du = { ...(st.du || {}), cau: r.cau };
      st.cau = chepCau(r.cau); st.cauBan = false;
      if (!imLang) toast(`Đã lưu ${r.cau.length} câu.`, "ok");
      return true;
    } catch (e) { loi(e); return false; }
  }
  async function chay(chi) {
    if (st.dangGui || st.du?.dang_chay) return;
    if (!chi && st.cauBan && !(await luuCau(true))) return;
    st.dangGui = true;
    if (chi) chi.forEach((i) => st.chayLai.add(khoa(st.du.cau[i]?.chu) + (st.du.cau[i]?.co_so ? "|1" : "|0")));
    veTong();
    try {
      const r = await api("/api/kich-ban/bo-thu/chay", { id: spId, noi_dung: layNoiDung(), ...(chi ? { chi } : {}) });
      st.du = { ...(st.du || {}), dang_chay: r.dang_chay };
      st.vuaApDung = false;
      if (!chi) toast(`Đang chạy ${r.dang_chay?.tong || ""} câu — chạy ngầm, đóng ngăn này vẫn chạy tiếp.`);
    } catch (e) { st.chayLai.clear(); loi(e); }
    st.dangGui = false;
    vePill();
    if (ngan.isConnected && st.tab === "thu") veThu();
    theoDoi();
  }

  // phần vẽ tab Bộ thử / Đề xuất ở dưới (cùng phạm vi để dùng chung trạng thái)
  // ===== Tab Bộ thử =====
  let tongEl = null;
  function veThu() {
    if (!st.du) {
      datCon(thanEl, st.loiTai
        ? h("div", { class: "bt-thu-trong" }, h("b", {}, "Chưa mở được bộ thử"), h("p", { class: "small muted" }, st.loiTai),
          h("button", { type: "button", onclick: () => taiThu(true) }, hinh("lai", 14), "Thử lại"))
        : h("div", { class: "bt-dang-tai bt-thu-tai" }, h("div", { class: "bt-quay", "aria-hidden": "true" }), "Đang tải bộ thử…"));
      return;
    }
    tongEl = h("section", { class: "bt-thu-tong" });
    const kq = st.du.lan_cuoi?.ket_qua || [];
    const soCau = (st.cauBan ? st.cau : st.du.cau)?.length || 0;
    const nutXem = (v, ten, dem) => h("button", { type: "button", role: "tab", "aria-selected": String(st.xem === v), onclick: () => { if (st.xem !== v) { st.xem = v; veThu(); } } },
      ten, h("span", { class: "bt-thu-seg-dem" }, dem));
    datCon(thanEl, tongEl,
      h("div", { class: "bt-thu-seg", role: "tablist", "aria-label": "Kết quả / danh sách câu" }, nutXem("kq", "Kết quả", kq.length), nutXem("ds", "Danh sách câu", soCau)),
      st.xem === "ds" ? veDsCau() : veKetQua(kq));
    veTong();
  }

  function veTong() {
    if (!tongEl?.isConnected) return;
    const du = st.du || {};
    const tt = du.dang_chay, lc = du.lan_cuoi, lt = du.lan_truoc, t = lc?.tong;
    const soCau = du.cau?.length || 0;
    const nutChay = sua ? h("button", { type: "button", class: "primary bt-thu-chay", title: "Chạy cả bộ câu theo bản quy trình đang soạn (chưa lưu cũng được)", disabled: !!tt || st.dangGui || !soCau, onclick: () => chay() },
      hinh("chay", 14), tt || st.dangGui ? "Đang chạy…" : `${lc ? "Chạy lại" : "Chạy bộ thử"} · ${soCau} câu`) : null;
    const con = [];
    if (st.vuaApDung && !tt) con.push(h("div", { class: "bt-bao bt-thu-bao" }, hinh("nao", 14), h("span", {}, "Bản nháp vừa nhận hướng dẫn mới từ Bộ não. Chạy bộ thử để xem bot tốt lên hay tệ đi so với lần trước, rồi bấm Lưu quy trình.")));
    if (tt) {
      const pt = tt.tong ? Math.round((tt.xong / tt.tong) * 100) : 0;
      const daChay = Date.now() - (tt.luc || Date.now());
      const conLai = tt.xong >= 2 ? Math.round(((daChay / tt.xong) * (tt.tong - tt.xong)) / 60000) : null;
      con.push(h("div", { class: "bt-thu-tien" },
        h("div", { class: "bt-thu-tien-chu" },
          h("b", {}, tt.chi ? `Đang chạy lại ${tt.tong} câu…` : `Đang chạy ${tt.xong}/${tt.tong} câu…`),
          h("span", { class: "small muted" }, tt.chi ? "vài chục giây" : conLai === null ? "thường 3–6 phút" : conLai < 1 ? "sắp xong" : `còn khoảng ${conLai} phút`)),
        h("div", { class: "bt-thu-thanh", role: "progressbar", "aria-label": "Tiến độ bộ thử", "aria-valuemin": "0", "aria-valuemax": String(tt.tong), "aria-valuenow": String(tt.xong) },
          h("span", { style: { width: `${Math.max(3, pt)}%` } })),
        h("p", { class: "small muted" }, "Chạy ngầm — đóng ngăn này hay chuyển màn vẫn chạy tiếp.")));
    }
    if (t?.tong) {
      const ti = t.dat / t.tong;
      const o = (lop, so, ten) => h("div", { class: `bt-thu-so ${lop}` }, h("div", { class: "bt-thu-so-lon" }, so), h("div", { class: "bt-thu-so-ten" }, ten));
      let ss, dDiem = 0;
      if (lt?.tong?.tong) {
        const dDat = t.dat - lt.tong.dat;
        dDiem = t.diem_tb != null && lt.tong.diem_tb != null ? Math.round((t.diem_tb - lt.tong.diem_tb) * 10) / 10 : 0;
        const huong = dDat > 0 || (!dDat && dDiem > 0) ? "len" : dDat < 0 || (!dDat && dDiem < 0) ? "xuong" : "bang";
        ss = o(`ss ${huong}`, h("span", {}, huong === "len" ? hinh("len", 15) : huong === "xuong" ? hinh("xuong", 15) : null, huong === "bang" ? "Như cũ" : `${dDat > 0 ? "+" : ""}${dDat} câu`),
          `so với lần trước (${lt.tong.dat}/${lt.tong.tong})`);
      } else ss = o("ss", h("span", { class: "nhat" }, "—"), "chưa có lần trước để so");
      con.push(h("div", { class: "bt-thu-sos" },
        o(ti >= 0.8 ? "ok" : ti >= 0.6 ? "vang" : "do", h("span", {}, String(t.dat), h("small", {}, `/${t.tong}`)), "câu đạt"),
        o(t.diem_tb == null ? "" : t.diem_tb >= 4 ? "ok" : t.diem_tb >= 3 ? "vang" : "do", h("span", {}, t.diem_tb == null ? "—" : soVi(t.diem_tb), h("small", {}, "/5")),
          `điểm trung bình${dDiem ? ` (${dDiem > 0 ? "+" : ""}${soVi(dDiem)})` : ""}`),
        ss));
      con.push(h("div", { class: "bt-canh-bao bt-thu-cu", hidden: true }, "Kết quả này chạy trên bản Hướng dẫn cho AI khác bản đang soạn — bấm Chạy lại để chấm bản hiện tại."));
    } else if (!tt) {
      con.push(h("div", { class: "bt-thu-gioi" },
        h("span", { class: "bt-thu-gioi-ic" }, hinh("thu", 22)),
        h("div", {}, h("b", {}, "Chưa chạy bộ thử lần nào"),
          h("p", { class: "small muted" }, `Bot trả lời lần lượt ${soCau} câu khách hay gặp theo bản quy trình đang soạn (chưa lưu cũng được). Sau đó AI chấm từng câu theo Hướng dẫn cho AI: làm đúng hướng dẫn chưa, có bịa giá / thông tin không, có tự nhiên như người Mông Cổ không. Mất khoảng 3–6 phút.`))));
    }
    // hàng cuối: lúc chạy + người chạy (bên trái) · nút chạy (bên phải)
    const meta = t?.tong ? h("span", { class: "bt-thu-meta small muted" }, `Chạy lúc ${fmtDateTime(lc.sua_luc || lc.luc)}${lc.ai ? ` · ${lc.ai}` : ""}`, t.loi ? chip("do", `${t.loi} câu lỗi máy`) : null)
      : null;
    if (meta || nutChay) con.push(h("div", { class: "bt-thu-chay-hang" }, meta, nutChay));
    datCon(tongEl, ...con);
    // kết quả còn đúng bản đang soạn không: so mã hướng dẫn đã chạy với bản trong ô
    if (lc?.hd_ma && !tt) maHd(layNoiDung().huong_dan_ai).then((m) => { const el = tongEl?.querySelector(".bt-thu-cu"); if (el) el.hidden = st.vuaApDung || !m || m === lc.hd_ma; });
  }

  function veKetQua(kq) {
    const tt = st.du.dang_chay;
    if (!kq.length) return h("p", { class: "bt-thu-rong small muted" }, tt ? "Kết quả hiện ở đây khi chạy xong." : sua ? "Chưa có kết quả — bấm Chạy bộ thử ở trên." : "Chưa có kết quả.");
    const chuaDat = kq.filter((r) => !r.dat).length;
    const ds = kq.map((r, i) => ({ r, i })).filter(({ r }) => !st.chiChuaDat || !r.dat);
    return h("div", { class: `bt-thu-kq${tt && !tt.chi ? " cu" : ""}` },
      h("div", { class: "bt-thu-loc" },
        h("button", { type: "button", class: "bt-thu-loc-nut", "aria-pressed": String(st.chiChuaDat), disabled: !chuaDat && !st.chiChuaDat,
          onclick: () => { st.chiChuaDat = !st.chiChuaDat; veThu(); } }, hinh("loc", 13), `Chỉ câu chưa đạt (${chuaDat})`),
        tt && !tt.chi ? h("span", { class: "small muted" }, "Đang hiện kết quả lần trước") : null),
      ds.length ? ds.map(({ r, i }) => theKq(r, i)) : h("p", { class: "bt-thu-rong small muted" }, "Tất cả câu đều đạt."));
  }

  function theKq(r, i) {
    const vt = (st.du.cau || []).findIndex((c) => cungCau(c, r));
    const dangLai = st.chayLai.has(khoa(r.chu) + (r.co_so ? "|1" : "|0"));
    const lop = r.loi ? "loi" : r.dat ? "dat" : "truot";
    return h("article", { class: `bt-kq ${lop}${dangLai ? " lai" : ""}` },
      h("div", { class: "bt-kq-dau" },
        h("span", { class: "bt-kq-stt" }, String(i + 1)),
        h("div", { class: "bt-kq-nhan" }, chip("", NHOM[r.nhom] || "Khác"), r.co_so ? chip("ok", "Đã có số") : chip("warn", "Chưa có số")),
        h("span", { class: `bt-kq-kq ${lop}` }, r.loi ? "Lỗi máy" : r.dat ? "Đạt" : "Chưa đạt"),
        h("span", { class: `bt-diem ${mauDiem(r.diem)}`, title: "Điểm chấm 1–5", "aria-label": `Điểm ${r.diem ?? "chưa có"}` }, r.diem == null ? "–" : String(r.diem))),
      h("div", { class: "bt-kq-hang" }, h("span", { class: "bt-kq-ai" }, "Khách"), h("div", { class: "bt-kq-bong khach" }, r.chu)),
      r.tin?.length ? h("div", { class: "bt-kq-hang" }, h("span", { class: "bt-kq-ai" }, "Bot"),
        h("div", { class: "bt-kq-tins" },
          ...r.tin.map((t, j) => h("div", { class: "bt-kq-tin" }, h("div", { class: "bt-kq-bong" }, t), r.dich?.[j] ? h("div", { class: "bt-kq-dich" }, r.dich[j]) : null)),
          r.anh?.length ? h("div", { class: "bt-kq-anh" }, `Gửi kèm ${r.anh.length} ảnh: ${r.anh.map((a) => a.ten).join(", ")}`) : null,
          r.the?.length ? h("div", { class: "bt-kq-the" }, ...r.the.map((x) => chip("", ic("tag", 11), x))) : null)) : null,
      r.loi ? h("div", { class: "bt-kq-loi" }, r.loi) : null,
      r.kiem?.length ? h("div", { class: "bt-kq-kiem" }, h("b", {}, "Máy kiểm chặn — bot thật sẽ không gửi câu này:"), h("ul", {}, ...r.kiem.map((x) => h("li", {}, x)))) : null,
      r.nhan_xet || r.vi_pham?.length ? h("div", { class: "bt-kq-nx" },
        r.nhan_xet ? h("p", {}, h("b", {}, "Nhận xét: "), r.nhan_xet) : null,
        r.vi_pham?.length ? h("ul", {}, ...r.vi_pham.map((x) => h("li", {}, x))) : null) : null,
      sua ? h("div", { class: "bt-kq-chan" }, h("button", { type: "button", class: "bt-kq-lai", disabled: vt < 0 || !!st.du.dang_chay || st.dangGui,
        title: vt < 0 ? "Câu này không còn trong danh sách câu" : "Chạy lại riêng câu này theo bản đang soạn", onclick: () => chay([vt]) },
      hinh("lai", 13), dangLai ? "Đang chạy lại…" : "Chạy lại câu này")) : null);
  }

  function veDsCau() {
    if (!st.cau) st.cau = chepCau(st.du.cau);
    const ds = h("ol", { class: "bt-cau-ds" });
    const ttBan = h("span", { class: "bt-luu-tt" });
    const nutLuu = h("button", { type: "button", class: "primary", onclick: async () => { nutLuu.disabled = true; if (await luuCau()) veThu(); else capBan(); } }, "Lưu danh sách");
    const nutBo = h("button", { type: "button", onclick: () => { st.cau = chepCau(st.du.cau); st.cauBan = false; veThu(); } }, "Bỏ thay đổi");
    const nutThem = h("button", { type: "button", onclick: () => { st.cau.push({ chu: "", co_so: false, nhom: "khac" }); veLai(); ds.lastElementChild?.querySelector("input")?.focus(); } }, hinh("them", 14), "Thêm câu");
    const nutKho = h("button", { type: "button", title: "Thêm các câu khách hỏi nhiều nhất trong hội thoại thật (kho học của Bộ não)", onclick: async () => {
      if (st.cauBan) { if (!confirm("Danh sách có thay đổi chưa lưu — lưu trước rồi lấy câu từ kho học?")) return; if (!(await luuCau(true))) return; }
      nutKho.disabled = true; nutKho.lastChild.textContent = "Đang lấy…";
      try {
        const r = await api("/api/kich-ban/bo-thu/cau", { id: spId, tu_kho_hoc: true });
        st.du = { ...st.du, cau: r.cau }; st.cau = chepCau(r.cau); st.cauBan = false;
        toast(r.them ? `Đã thêm ${r.them} câu hay gặp từ kho học.` : "Không có câu mới — các câu hay gặp đã có trong danh sách, hoặc đã đủ 60 câu.", r.them ? "ok" : "");
        veThu();
      } catch (e) { loi(e); nutKho.disabled = false; nutKho.lastChild.textContent = "Lấy câu hay gặp từ kho học"; }
    } }, hinh("kho", 14), h("span", {}, "Lấy câu hay gặp từ kho học"));
    function capBan() {
      st.cauBan = JSON.stringify(st.cau) !== JSON.stringify(chepCau(st.du.cau));
      nutLuu.disabled = !st.cauBan; nutBo.hidden = !st.cauBan;
      ttBan.textContent = st.cauBan ? "● Có thay đổi chưa lưu" : `${st.cau.length}/${MAX_CAU} câu`;
      ttBan.classList.toggle("ban", st.cauBan);
      nutThem.disabled = st.cau.length >= MAX_CAU;
    }
    const dong = (c, i) => {
      const o = h("input", { type: "text", value: c.chu, maxlength: 500, readonly: !sua, "aria-label": `Câu khách ${i + 1}`, placeholder: "Câu khách (tiếng Mông Cổ)…" });
      o.addEventListener("input", () => { c.chu = o.value; capBan(); });
      return h("li", { class: "bt-cau-dong" },
        h("span", { class: "bt-cau-stt" }, String(i + 1)), o,
        h("div", { class: "bt-cau-phu" },
          h("select", { "aria-label": "Nhóm câu", disabled: !sua, onchange: (e) => { c.nhom = e.target.value; capBan(); } },
            ...Object.entries(NHOM).map(([v, t]) => h("option", { value: v, selected: c.nhom === v }, t))),
          h("label", { class: "bt-cau-so", title: "Khách đã cho số điện thoại ở tin trước (thử nhánh có số)" },
            h("input", { type: "checkbox", checked: c.co_so, disabled: !sua, onchange: (e) => { c.co_so = e.target.checked; capBan(); } }), "Đã có số"),
          sua ? h("button", { type: "button", class: "bt-icon-nut nguy", title: "Xoá câu này", "aria-label": `Xoá câu ${i + 1}`, onclick: () => { st.cau.splice(st.cau.indexOf(c), 1); veLai(); } }, hinh("xoa", 14)) : null));
    };
    const veLai = () => { datCon(ds, ...st.cau.map(dong)); capBan(); };
    veLai();
    return h("div", { class: "bt-cau" },
      h("p", { class: "small muted bt-cau-ghi" }, "Bộ câu riêng của sản phẩm này. “Đã có số” = khách đã cho số điện thoại ở tin trước — để thử cách bot tư vấn khi đã có số."),
      sua ? h("div", { class: "bt-cau-nut" }, nutThem, nutKho) : null,
      ds,
      sua ? h("div", { class: "bt-cau-luu" }, ttBan, h("span", { class: "bt-cau-luu-nut" }, nutBo, nutLuu)) : null);
  }
  // ===== Tab Đề xuất từ Bộ não =====
  async function guiDx(than, thanhCong) {
    try {
      const r = await api("/api/kich-ban/quy-trinh/de-xuat", { id: spId, ...than });
      if (Array.isArray(r?.ds)) st.dx = r;
      thanhCong?.();
    } catch (e) { loi(e); }
    await taiDx();
  }
  async function apDung(x) {
    const hienTai = String(layNoiDung().huong_dan_ai || "");
    if (hienTai.trim() && hienTai !== x.huong_dan_moi
      && !confirm("Thay Hướng dẫn cho AI đang soạn bằng bản Bộ não đề xuất?\nSau đó anh xem lại, chạy bộ thử, rồi bấm Lưu quy trình (vẫn phải duyệt như mọi lần sửa).")) return;
    apDungHd(String(x.huong_dan_moi || ""));
    try {
      const r = await api("/api/kich-ban/quy-trinh/de-xuat", { id: spId, hanh_dong: "ap_dung", de_xuat_id: x.id });
      if (Array.isArray(r?.ds)) st.dx = r; else x.trang_thai = "da_ap_dung";
      toast("Đã đưa hướng dẫn mới vào bản nháp — chạy bộ thử để so, rồi Lưu quy trình.", "ok");
    } catch (e) { toast(`Đã đưa vào bản nháp, nhưng chưa báo được Bộ não: ${e.message}`, "loi"); }
    st.vuaApDung = true;
    mo("thu");
  }

  function veDx() {
    const lc = st.du?.lan_cuoi;
    const dangTao = !!st.dx?.dang_tao;
    const nutTao = sua ? h("button", { type: "button", class: "bt-nut-ai", disabled: dangTao || !!st.dxLoi, onclick: () => guiDx({ hanh_dong: "tao", nguon: "bo_thu" }, () => toast("Bộ não đang viết đề xuất (1–3 phút)…")) },
      hinh("nao", 14), dangTao ? "Bộ não đang viết…" : "Tạo đề xuất mới") : null;
    const dau = h("section", { class: "bt-dx-gioi" },
      h("p", { class: "small muted" }, "Bộ não đọc kết quả bộ thử lần cuối và các hội thoại bot thật không ra số, rồi đề xuất sửa Hướng dẫn cho AI. Áp dụng = đưa vào bản nháp đang soạn: anh xem khác biệt, chạy bộ thử, rồi Lưu và duyệt như mọi lần sửa."),
      h("div", { class: "bt-thu-chay-hang" }, nutTao,
        h("span", { class: "small muted" }, lc?.tong?.tong ? `Dựa trên bộ thử lần cuối: ${lc.tong.dat}/${lc.tong.tong} đạt (${fmtDateTime(lc.sua_luc || lc.luc)})` : "Chưa chạy bộ thử — nên chạy trước để Bộ não có dữ liệu.")),
      dangTao ? h("div", { class: "bt-dang-tai bt-dx-dang" }, h("div", { class: "bt-quay", "aria-hidden": "true" }), "Bộ não đang viết đề xuất — màn này tự cập nhật.") : null);
    if (st.dxLoi) {
      datCon(thanEl, dau, h("div", { class: "bt-thu-trong" },
        h("span", { class: "bt-thu-gioi-ic" }, hinh("nao", 22)),
        h("b", {}, "Chưa có phần đề xuất của Bộ não"),
        h("p", { class: "small muted" }, "Khi Bộ não bật phần này, đề xuất sửa hướng dẫn sẽ hiện ở đây kèm so sánh khác biệt từng dòng."),
        h("p", { class: "small muted bt-dx-loi" }, `Chi tiết: ${st.dxLoi}`),
        h("button", { type: "button", onclick: () => taiDx() }, hinh("lai", 14), "Thử lại")));
      return;
    }
    if (!st.dx) { datCon(thanEl, dau, h("div", { class: "bt-dang-tai bt-thu-tai" }, h("div", { class: "bt-quay", "aria-hidden": "true" }), "Đang tải đề xuất…")); return; }
    const ds = [...(st.dx.ds || [])].sort((a, b) => (a.trang_thai === "moi" ? 0 : 1) - (b.trang_thai === "moi" ? 0 : 1) || String(b.luc).localeCompare(String(a.luc)));
    if (!ds.length) {
      datCon(thanEl, dau, h("div", { class: "bt-thu-trong" },
        h("span", { class: "bt-thu-gioi-ic" }, hinh("nao", 22)),
        h("b", {}, "Chưa có đề xuất nào"),
        h("p", { class: "small muted" }, sua ? "Bấm “Tạo đề xuất mới” để Bộ não đọc kết quả bộ thử và viết bản hướng dẫn tốt hơn." : "Bộ não chưa đề xuất sửa hướng dẫn cho sản phẩm này.")));
      return;
    }
    const hienTai = String(layNoiDung().huong_dan_ai || "");
    if (!st.moKhac.size) { const dau1 = ds.find((x) => x.trang_thai === "moi"); if (dau1) st.moKhac.add(dau1.id); }
    datCon(thanEl, dau, h("div", { class: "bt-dx-ds" }, ...ds.map((x) => theDx(x, hienTai))));
  }

  function theDx(x, hienTai) {
    const khac = soKhac(hienTai, x.huong_dan_moi);
    const them = khac.filter((d) => d.loai === "them").length, bot = khac.filter((d) => d.loai === "bot").length;
    const mo = st.moKhac.has(x.id);
    const [lopTt, chuTt] = TT_DX[x.trang_thai] || ["", x.trang_thai || ""];
    const giong = !them && !bot;
    const luc = Date.parse(x.luc);
    return h("article", { class: `bt-dx ${x.trang_thai || ""}` },
      h("div", { class: "bt-dx-dau" },
        chip(lopTt, chuTt), chip(x.nguon === "bot_that" ? "tim" : "", NGUON[x.nguon] || "Bộ não"),
        h("span", { class: "small muted" }, Number.isFinite(luc) ? fmtDateTime(luc) : "")),
      x.tom_tat ? h("h4", { class: "bt-dx-tom" }, x.tom_tat) : null,
      x.ly_do?.length ? h("ul", { class: "bt-dx-ly" }, ...x.ly_do.map((l) => h("li", {}, l))) : null,
      h("button", { type: "button", class: "bt-dx-mo", "aria-expanded": String(mo), disabled: giong,
        onclick: () => { if (mo) st.moKhac.delete(x.id); else st.moKhac.add(x.id); veDx(); } },
      giong ? "Bản đang soạn đã giống hệt đề xuất này"
        : [h("span", { class: "bt-dx-them" }, `+${them} dòng`), h("span", { class: "bt-dx-bot" }, `−${bot} dòng`), h("span", {}, "so với hướng dẫn đang soạn"), h("span", { class: "bt-dx-mo-chu" }, mo ? "Ẩn" : "Xem khác biệt")]),
      mo && !giong ? veKhac(khac) : null,
      sua ? h("div", { class: "bt-dx-nut" },
        x.trang_thai === "moi" ? h("button", { type: "button", onclick: () => { if (confirm("Bỏ đề xuất này?")) guiDx({ hanh_dong: "bo", de_xuat_id: x.id }); } }, "Bỏ") : null,
        h("button", { type: "button", class: x.trang_thai === "moi" ? "primary" : "", disabled: giong || !x.huong_dan_moi, onclick: () => apDung(x) },
          x.trang_thai === "moi" ? "Áp dụng vào bản nháp" : "Đưa lại vào bản nháp")) : null);
  }

  taiThu(false);
  taiDx();
  return { nutThu, nutDeXuat: nutDx, dong };
}
