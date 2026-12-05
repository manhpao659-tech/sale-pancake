/* Kéo xuống để tải lại (điện thoại / máy tính bảng) — dùng chung APP TỔNG.
 *
 * Bản gốc: portal/src/lib/keo-tai-lai.js. Bản chép GIỐNG HỆT (sửa bản gốc thì chép đè sang):
 *   apps/sale/vps-app/public/keo-tai-lai.js · apps/van-don/keo-tai-lai.js
 *   apps/hcns-vn/ChamCong/app/static/keo-tai-lai.js · apps/hcns-mn/src/lib/keo-tai-lai.js
 *
 * Đang ở đầu trang mà kéo xuống → vòng tròn trượt xuống; kéo đủ sâu rồi thả → gọi window.keoTaiLai()
 * (mỗi app tự gán: tải lại dữ liệu mục đang xem, trả về Promise để vòng xoay chờ xong).
 * App chưa gán → tải lại cả trang. Hàm trả về false → coi như không có gì để tải.
 *
 * KHÔNG bật khi: đang cuộn giữa trang; chạm trong hộp thoại / menu nổi / thanh cố định / ô cuộn riêng
 * đang cuộn dở; kéo ngang (bảng vuốt ngang); body hoặc phần tử cha có data-no-ptr (vd màn Cài đặt).
 * Vị trí vòng tròn: CSS var --ktl-top (mặc định 0) và --ktl-z (lớp chồng).
 */
(function () {
  if (typeof window === 'undefined' || window.__keoTaiLaiDaGan) return;
  window.__keoTaiLaiDaGan = true;
  if (!('ontouchstart' in window) && !(navigator.maxTouchPoints > 0)) return;   // máy không cảm ứng

  var NGUONG = 70, TOI_DA = 110, CO = 38, MAU = '#4f80ff', XAM = '#9ca3af';
  var CHU_VI = 2 * Math.PI * 9;
  var el = null, cung = null;
  var theoDoi = false, daXet = false, dangKeo = false, dangTai = false, duSau = false;
  var x0 = 0, y0 = 0, keo = 0;

  function taoVong() {
    if (el) return;
    var st = document.createElement('style');
    st.textContent =
      '.ktl{position:fixed;left:50%;top:var(--ktl-top,0px);z-index:var(--ktl-z,2147483000);width:' + CO + 'px;height:' + CO + 'px;' +
      'margin-left:-' + CO / 2 + 'px;border-radius:50%;background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.2);display:flex;' +
      'align-items:center;justify-content:center;pointer-events:none;opacity:0;transform:translate3d(0,-' + (CO + 10) + 'px,0)}' +
      '.ktl.ktl-ve{transition:transform .25s ease,opacity .25s ease}' +
      '.ktl svg{width:22px;height:22px;display:block}' +
      '.ktl.ktl-xoay svg{animation:ktl-xoay .8s linear infinite}' +
      '@keyframes ktl-xoay{to{transform:rotate(360deg)}}';
    document.head.appendChild(st);
    el = document.createElement('div');
    el.className = 'ktl';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke-width="2.6" stroke-linecap="round"' +
      ' stroke-dasharray="' + CHU_VI + '" stroke-dashoffset="' + CHU_VI + '" stroke="' + XAM + '"/></svg>';
    cung = el.querySelector('circle');
    document.body.appendChild(el);
  }

  function oDauTrang() {
    return (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0) <= 0;
  }

  // Chạm vào chỗ không nên kéo-tải-lại?
  function boQua(t) {
    var b = document.body, h = document.documentElement;
    if (!b || b.hasAttribute('data-no-ptr') || h.hasAttribute('data-no-ptr')) return true;
    if (b.style.overflow === 'hidden' || b.hasAttribute('data-scroll-locked')) return true;   // menu trượt / hộp thoại đang mở
    for (var n = t && t.nodeType === 1 ? t : t && t.parentElement; n && n !== b && n !== h; n = n.parentElement) {
      if (n.hasAttribute('data-no-ptr') || n.isContentEditable) return true;
      var tag = n.tagName, vt = n.getAttribute('role');
      if (tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && n.type === 'range')) return true;
      if (vt === 'dialog' || vt === 'alertdialog' || vt === 'menu' || vt === 'listbox') return true;
      var cs = getComputedStyle(n);
      if (cs.position === 'fixed') return true;                                     // thanh trên/dưới, menu, hộp nổi
      if (n.scrollTop > 0 && /(auto|scroll)/.test(cs.overflowY)) return true;       // ô cuộn riêng đang cuộn dở
    }
    return false;
  }

  function ve() {
    var p = Math.min(1, keo / NGUONG);
    el.style.opacity = String(Math.min(1, keo / 35));
    el.style.transform = 'translate3d(0,' + (keo - CO - 6) + 'px,0) rotate(' + Math.round(keo * 3) + 'deg)';
    cung.style.strokeDashoffset = String(CHU_VI * (1 - 0.8 * p));
    cung.style.stroke = duSau ? MAU : XAM;
  }

  function an() {
    if (!el) return;
    el.classList.add('ktl-ve');
    el.style.opacity = '0';
    el.style.transform = 'translate3d(0,-' + (CO + 10) + 'px,0) scale(.5)';
    setTimeout(function () { if (el) el.classList.remove('ktl-xoay'); dangTai = false; }, 260);
  }

  function taiLai() {
    dangTai = true;
    el.classList.add('ktl-ve', 'ktl-xoay');
    el.style.opacity = '1';
    el.style.transform = 'translate3d(0,' + (NGUONG - CO - 6) + 'px,0)';
    cung.style.stroke = MAU;
    cung.style.strokeDashoffset = String(CHU_VI * 0.3);
    var fn = window.keoTaiLai;
    if (typeof fn !== 'function') { location.reload(); return; }   // xoay đến khi trang tải lại
    var kq, t0 = Date.now();
    try { kq = fn(); } catch (e) { kq = null; }
    if (kq === false) { an(); return; }
    Promise.race([Promise.resolve(kq), new Promise(function (r) { setTimeout(r, 20000); })])
      .catch(function () {})
      .then(function () { setTimeout(an, Math.max(0, 600 - (Date.now() - t0))); });   // xoay tối thiểu 0,6s cho thấy là đã tải
  }

  document.addEventListener('touchstart', function (e) {
    theoDoi = false;
    if (dangTai || e.touches.length !== 1 || !oDauTrang() || boQua(e.target)) return;
    theoDoi = true; daXet = false; dangKeo = false; duSau = false; keo = 0;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
  }, { passive: true });

  document.addEventListener('touchmove', function (e) {
    if (!theoDoi) return;
    if (e.touches.length !== 1) { theoDoi = false; if (dangKeo) { dangKeo = false; an(); } return; }
    var dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
    if (!daXet) {
      if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
      daXet = true;
      // Vuốt lên / vuốt ngang / không còn ở đầu trang → để trình duyệt cuộn bình thường
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy) || !oDauTrang()) { theoDoi = false; return; }
      dangKeo = true;
      taoVong();
      el.classList.remove('ktl-ve', 'ktl-xoay');
    }
    if (e.cancelable) e.preventDefault();   // chặn nảy trang / kéo-tải-lại sẵn có của trình duyệt (khỏi tải 2 lần)
    var d = Math.max(0, dy) * 0.6;
    keo = Math.min(TOI_DA, d > NGUONG ? NGUONG + (d - NGUONG) * 0.35 : d);
    var du = keo >= NGUONG;
    if (du && !duSau && navigator.vibrate) { try { navigator.vibrate(8); } catch (x) { /* iPhone không rung */ } }
    duSau = du;
    ve();
  }, { passive: false });

  function tha() {
    if (!theoDoi) return;
    theoDoi = false;
    if (!dangKeo) return;
    dangKeo = false;
    if (duSau) taiLai(); else an();
  }
  document.addEventListener('touchend', tha, { passive: true });
  document.addEventListener('touchcancel', function () {
    if (dangKeo) { dangKeo = false; theoDoi = false; an(); } else theoDoi = false;
  }, { passive: true });
})();
