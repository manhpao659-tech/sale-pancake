// Bộ chọn ngày dùng chung của APP TỔNG — MẪU CHUNG cho mọi phần không dùng React (bản React cùng giao diện:
// portal/src/components/shared/RangeCalendar.jsx). 4 bản giống hệt nhau, sửa thì chép cả bốn:
// hcns-vn/ChamCong/app/static/datepick.js · hcns-vn/ChamCongOnline/public/js/datepick.js · van-don/datepick.js · sale/vps-app/public/datepick.js
//
// Tự nâng cấp mọi ô ngày trên trang, kể cả ô sinh ra sau (cửa sổ sửa hồ sơ...):
//   <input type="date">                    -> chọn 1 ngày
//   <input type="date" data-den="idDen">   -> chọn KHOẢNG từ–đến, gộp với ô #idDen thành 1 ô
//   <input type="month">                   -> chọn tháng
// Thêm data-lui-toi -> kiểu THANH LỌC giống Marketing: "‹ [📅 Hôm nay · 06/11/2026 → 06/11/2026 ⌄] ›"
//   (‹ › lùi/tới 1 ngày; đang chọn trọn 1 tháng thì lùi/tới 1 tháng; tháng: lùi/tới 1 tháng; theo min/max).
// data-loc -> chỉ kiểu thanh lọc (gọn như Marketing), không có ‹ › (app tự có nút riêng).
// Ô gốc vẫn giữ giá trị 'YYYY-MM-DD' / 'YYYY-MM' và vẫn phát sự kiện input/change,
// nên code cũ đọc/ghi .value như bình thường, không phải sửa.
(() => {
  if (window.DatePick) return;
  const THU = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
  const pad = n => String(n).padStart(2, '0');
  const isoNgay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const docNgay = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  const hienNgay = d => (d ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}` : '');
  const homNay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const cong = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const cung = (a, b) => !!a && !!b && a.getTime() === b.getTime();
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
  const net = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const CARET = net('m6 9 6 6 6-6').replace('<svg', '<svg class="dp-caret"');
  const TRAI = net('m15 18-6-6 6-6'), PHAI = net('m9 18 6-6-6-6');
  const cuoiThang = d => new Date(d.getFullYear(), d.getMonth() + 1, 0);
  // Trọn 1 tháng lịch (1 → cuối tháng), hoặc "tháng này" (1 → hôm nay) → ‹ › đi theo tháng
  const caThang = (a, b) => !!a && !!b && a.getDate() === 1 && a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()
    && (cung(b, cuoiThang(a)) || cung(b, homNay()));

  const MAU_KHOANG = [
    ['Hôm nay', () => [homNay(), homNay()]],
    ['Hôm qua', () => { const y = cong(homNay(), -1); return [y, y]; }],
    ['7 ngày qua', () => [cong(homNay(), -6), homNay()]],
    ['14 ngày qua', () => [cong(homNay(), -13), homNay()]],
    ['30 ngày qua', () => [cong(homNay(), -29), homNay()]],
    ['90 ngày qua', () => [cong(homNay(), -89), homNay()]],
    ['Tháng này', () => { const t = homNay(); return [new Date(t.getFullYear(), t.getMonth(), 1), t]; }],
    ['Tháng trước', () => { const t = homNay(); return [new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0)]; }],
  ];
  const MAU_NGAY = [['Hôm nay', () => homNay()], ['Hôm qua', () => cong(homNay(), -1)]];
  // Tên khoảng đang chọn, như nhãn của Marketing: "7 ngày qua", "Tháng 10/2026", "Tùy chỉnh"
  function tenKhoang(a, b, loc) {
    for (const [ten, f] of MAU_KHOANG) { const [x, y] = f(); if (cung(x, a) && cung(y, b)) return ten; }
    if (caThang(a, b)) return `Tháng ${a.getMonth() + 1}/${a.getFullYear()}`;
    return loc ? 'Tùy chỉnh' : '';
  }
  function tenNgay(a) {
    for (const [ten, f] of MAU_NGAY) if (cung(f(), a)) return ten;
    return '';
  }
  const MAU_THANG = [
    ['Tháng này', () => { const t = homNay(); return [t.getFullYear(), t.getMonth()]; }],
    ['Tháng trước', () => { const t = homNay(); return t.getMonth() ? [t.getFullYear(), t.getMonth() - 1] : [t.getFullYear() - 1, 11]; }],
  ];

  // Ghi đè .value trên chính ô đó để khi code gán giá trị thì ô hiển thị cập nhật theo.
  const MO_TA = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  function theoDoi(inp, veLai) {
    Object.defineProperty(inp, 'value', {
      configurable: true,
      get() { return MO_TA.get.call(this); },
      set(v) { MO_TA.set.call(this, v); veLai(); },
    });
  }
  const phat = inp => {
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  };

  let dangMo = null;                    // bộ chọn đang mở (chỉ 1 cái một lúc)
  function dong() { if (dangMo) { dangMo.pop.remove(); dangMo.o.classList.remove('dp-on'); dangMo = null; } }

  // ---------------------------------------------------------------- ô hiển thị
  function taoO(kieu, tu, den) {
    const o = document.createElement('div');
    const loc = tu.hasAttribute('data-lui-toi') || tu.hasAttribute('data-loc');
    o.className = `dp-field dp-${kieu}${loc ? ' dp-loc' : ''}`;
    o.tabIndex = 0;
    o.setAttribute('role', 'button');
    o.setAttribute('aria-haspopup', 'dialog');
    o.setAttribute('aria-label', tu.getAttribute('aria-label') || (kieu === 'range' ? 'Chọn khoảng ngày' : kieu === 'month' ? 'Chọn tháng' : 'Chọn ngày'));
    o.innerHTML = `${ICON}<span class="dp-text"></span><button type="button" class="dp-clear" aria-label="Xoá" tabindex="-1">×</button>${CARET}`;
    const thangCua = () => { const m = /^(\d{4})-(\d{2})$/.exec(tu.value || ''); return m ? new Date(+m[1], +m[2] - 1, 1) : null; };
    const ngoaiT = v => (tu.min && v < tu.min) || (tu.max && v > tu.max);
    const ngoaiN = d => { const lo = docNgay(tu.min), hi = docNgay((den || tu).max); return (lo && d < lo) || (hi && d > hi); };
    // ‹ › : giá trị mới khi lùi/tới (null = không đi được)
    const dichDi = huong => {
      if (kieu === 'month') {
        const t = thangCua() || homNay(), x = new Date(t.getFullYear(), t.getMonth() + huong, 1);
        const v = `${x.getFullYear()}-${pad(x.getMonth() + 1)}`;
        return ngoaiT(v) ? null : [v];
      }
      const a = docNgay(tu.value) || homNay();
      if (kieu === 'date') { const x = cong(a, huong); return ngoaiN(x) ? null : [isoNgay(x)]; }
      const b = docNgay(den.value) || a;
      let x, y;
      if (caThang(a, b)) { x = new Date(a.getFullYear(), a.getMonth() + huong, 1); y = cuoiThang(x); }
      else { x = cong(a, huong); y = cong(b, huong); }
      return ngoaiN(x) || ngoaiN(y) ? null : [isoNgay(x), isoNgay(y)];
    };
    o._dich = huong => {
      const v = dichDi(huong);
      if (!v) return;
      dong();
      tu.value = v[0];
      if (den) { den.value = v[1]; phat(tu); phat(den); } else phat(tu);
    };
    const capNhatNut = () => {
      const nhom = o.parentElement;
      if (!nhom || !nhom.classList.contains('dp-nhom')) return;
      const [lui, toi] = nhom.querySelectorAll(':scope > .dp-nav');
      lui.disabled = tu.disabled || !dichDi(-1);
      toi.disabled = tu.disabled || !dichDi(1);
    };
    const veLai = () => {
      let chu = '';
      if (kieu === 'month') {
        const m = /^(\d{4})-(\d{2})$/.exec(tu.value || '');
        chu = m ? `Tháng ${+m[2]}/${m[1]}` : '';
      } else if (kieu === 'range') {
        const a = docNgay(tu.value), b = docNgay(den.value) || a;
        const ten = a ? tenKhoang(a, b, loc) : '';
        chu = a ? `${ten ? ten + ' · ' : ''}${hienNgay(a)}<i>→</i>${hienNgay(b)}` : '';
      } else {
        const a = docNgay(tu.value), ten = a ? tenNgay(a) : '';
        chu = a ? `${ten ? ten + ' · ' : ''}${hienNgay(a)}` : '';
      }
      const goiY = kieu === 'range' ? 'Từ ngày<i>→</i>Đến ngày' : kieu === 'month' ? 'Chọn tháng' : 'dd/mm/yyyy';
      o.querySelector('.dp-text').innerHTML = chu || `<span class="dp-ph">${goiY}</span>`;
      o.querySelector('.dp-clear').hidden = !chu || tu.required || loc;
      o.classList.toggle('dp-dis', !!tu.disabled);
      capNhatNut();
    };
    o._veLai = veLai;
    theoDoi(tu, veLai);
    if (den) theoDoi(den, veLai);
    const mo = e => { if (tu.disabled) return; e?.preventDefault(); dangMo?.o === o ? dong() : moBo(o, kieu, tu, den); };
    o.addEventListener('click', e => { if (!e.target.closest('.dp-clear')) mo(e); });
    o.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') mo(e); });
    o.querySelector('.dp-clear').addEventListener('click', e => {
      e.stopPropagation();
      tu.value = ''; phat(tu);
      if (den) { den.value = ''; phat(den); }
      dong();
    });
    veLai();
    return o;
  }

  // ---------------------------------------------------------------- khung chọn
  function moBo(o, kieu, tu, den) {
    dong();
    const pop = document.createElement('div');
    pop.className = `dp-pop dp-pop-${kieu}`;
    pop.setAttribute('role', 'dialog');
    (o.closest('dialog') || document.body).append(pop);
    o.classList.add('dp-on');
    dangMo = { pop, o };
    if (kieu === 'month') veThang(pop, tu); else veNgay(pop, kieu, tu, den, 1);   // mẫu chung: luôn 1 tháng cho gọn
    datCho(pop, o);
  }

  function datCho(pop, o) {
    const r = o.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    const vw = window.innerWidth, vh = window.innerHeight;
    let left = Math.min(Math.max(8, r.left), vw - w - 8);
    let top = r.bottom + 6;
    if (top + h > vh - 8 && r.top - h - 6 > 8) top = r.top - h - 6;      // không đủ chỗ dưới thì mở lên trên
    pop.style.left = `${Math.max(8, left)}px`;
    pop.style.top = `${Math.max(8, Math.min(top, vh - h - 8))}px`;
  }

  function nutMau(ds, lamGi, dangChon) {
    const side = document.createElement('div');
    side.className = 'dp-side';
    for (const [ten, f] of ds) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = ten;
      if (dangChon && dangChon(f)) b.classList.add('on');
      b.onclick = () => lamGi(f);
      side.append(b);
    }
    return side;
  }

  function veNgay(pop, kieu, tu, den, soLich) {
    const khoang = kieu === 'range';
    const st = {
      a: docNgay(tu.value), b: khoang ? docNgay(den.value) : null, re: null,
      xem: null, cheDo: 'ngay',
    };
    if (khoang && st.a && !st.b) st.b = st.a;
    const goc = st.a || homNay();
    st.xem = new Date(goc.getFullYear(), goc.getMonth(), 1);
    const min = docNgay(tu.min), max = docNgay(tu.max);
    const ngoai = d => (min && d < min) || (max && d > max);

    const apDung = () => {
      if (khoang) {
        if (!st.a) { dong(); return; }
        tu.value = isoNgay(st.a); den.value = isoNgay(st.b || st.a);
        phat(tu); phat(den);
      } else if (st.a) {
        tu.value = isoNgay(st.a); phat(tu);
      }
      dong();
    };

    pop.innerHTML = '';
    if (khoang) {
      pop.append(nutMau(MAU_KHOANG, f => { [st.a, st.b] = f(); apDung(); },
        f => { const [x, y] = f(); return cung(x, st.a) && cung(y, st.b); }));
    } else {
      pop.append(nutMau(MAU_NGAY, f => { st.a = f(); apDung(); }, f => cung(f(), st.a)));
    }
    const main = document.createElement('div');
    main.className = 'dp-main';
    pop.append(main);

    const ve = () => {
      const dau = khoang
        ? `<div class="dp-top"><span class="dp-v ${!st.a || st.b ? 'dp-cho' : ''}">${st.a ? hienNgay(st.a) : 'Từ ngày'}</span><i>→</i>`
          + `<span class="dp-v ${st.a && !st.b ? 'dp-cho' : ''}">${st.b ? hienNgay(st.b) : (st.a ? 'Chọn ngày kết thúc' : 'Đến ngày')}</span></div>`
        : '';
      let lich = '';
      if (st.cheDo === 'thang') {
        const nam = st.xem.getFullYear();
        lich = `<div class="dp-cal dp-cal-thang"><div class="dp-hd"><button type="button" data-n="-12" aria-label="Năm trước">‹</button>`
          + `<b>Năm ${nam}</b><button type="button" data-n="12" aria-label="Năm sau">›</button></div><div class="dp-mg">`
          + Array.from({ length: 12 }, (_, i) => `<button type="button" class="dp-m ${i === st.xem.getMonth() ? 'on' : ''}" data-m="${i}">Th ${i + 1}</button>`).join('')
          + '</div></div>';
      } else {
        for (let k = 0; k < soLich; k++) {
          const t = new Date(st.xem.getFullYear(), st.xem.getMonth() + k, 1);
          const trai = k === 0, phai = k === soLich - 1;
          let o = `<div class="dp-cal"><div class="dp-hd">`
            + (trai ? '<button type="button" data-n="-12" aria-label="Năm trước">«</button><button type="button" data-n="-1" aria-label="Tháng trước">‹</button>' : '<span></span><span></span>')
            + `<b class="dp-ti" title="Chọn tháng / năm">Tháng ${t.getMonth() + 1}/${t.getFullYear()}</b>`
            + (phai ? '<button type="button" data-n="1" aria-label="Tháng sau">›</button><button type="button" data-n="12" aria-label="Năm sau">»</button>' : '<span></span><span></span>')
            + `</div><div class="dp-grid">${THU.map(x => `<span class="dp-w">${x}</span>`).join('')}`;
          const batDau = cong(t, -((t.getDay() + 6) % 7));
          const cuoi = st.a && !st.b && khoang && st.re ? st.re : st.b;
          const [lo, hi] = st.a && cuoi ? (cuoi < st.a ? [cuoi, st.a] : [st.a, cuoi]) : [st.a, st.a];
          for (let i = 0; i < 42; i++) {
            const d = cong(batDau, i);
            const cls = ['dp-d'];
            if (d.getMonth() !== t.getMonth()) cls.push('dp-x');
            if (cung(d, homNay())) cls.push('dp-hn');
            if (ngoai(d)) cls.push('dp-dis');
            if (khoang && lo && hi && d > lo && d < hi) cls.push('dp-in');
            if (cung(d, lo) || cung(d, hi)) cls.push('dp-sel');
            if (khoang && lo && hi && !cung(lo, hi)) { if (cung(d, lo)) cls.push('dp-s'); if (cung(d, hi)) cls.push('dp-e'); }
            o += `<button type="button" class="${cls.join(' ')}" data-d="${isoNgay(d)}">${d.getDate()}</button>`;
          }
          lich += o + '</div></div>';
        }
      }
      main.innerHTML = `${dau}<div class="dp-cals">${lich}</div>`
        + `<div class="dp-foot">${khoang || tu.required ? '' : '<button type="button" class="dp-b dp-xoa">Xoá</button>'}<span class="dp-sp"></span>`
        + `<button type="button" class="dp-b dp-dong">Đóng</button>${khoang ? '<button type="button" class="dp-b dp-pri dp-ok">Áp dụng</button>' : ''}</div>`;
    };

    main.addEventListener('click', e => {
      const n = e.target.closest('[data-n]'), dd = e.target.closest('[data-d]'), m = e.target.closest('[data-m]');
      if (n) { st.xem = new Date(st.xem.getFullYear(), st.xem.getMonth() + Number(n.dataset.n), 1); ve(); return; }
      if (e.target.closest('.dp-ti')) { st.cheDo = 'thang'; ve(); return; }
      if (m) { st.xem = new Date(st.xem.getFullYear(), Number(m.dataset.m), 1); st.cheDo = 'ngay'; ve(); return; }
      if (dd && !dd.classList.contains('dp-dis')) {
        const d = docNgay(dd.dataset.d);
        if (!khoang) { st.a = d; apDung(); return; }
        if (!st.a || st.b) { st.a = d; st.b = null; } else if (d < st.a) { st.a = d; } else { st.b = d; }
        ve(); return;
      }
      if (e.target.closest('.dp-ok')) apDung();
      else if (e.target.closest('.dp-dong')) dong();
      else if (e.target.closest('.dp-xoa')) { tu.value = ''; phat(tu); dong(); }
    });
    main.addEventListener('mouseover', e => {
      const dd = e.target.closest('[data-d]');
      if (!khoang || !st.a || st.b || !dd) return;
      const d = docNgay(dd.dataset.d);
      if (!cung(d, st.re)) { st.re = d; ve(); }
    });
    ve();
  }

  function veThang(pop, inp) {
    const m = /^(\d{4})-(\d{2})$/.exec(inp.value || '');
    const dangChon = m ? [+m[1], +m[2] - 1] : null;
    let nam = dangChon ? dangChon[0] : homNay().getFullYear();
    const ngoaiT = (y, mo) => { const v = `${y}-${pad(mo + 1)}`; return (inp.min && v < inp.min) || (inp.max && v > inp.max); };
    const chon = (y, mo) => { if (ngoaiT(y, mo)) return; inp.value = `${y}-${pad(mo + 1)}`; phat(inp); dong(); };
    pop.innerHTML = '';
    pop.append(nutMau(MAU_THANG, f => chon(...f()),
      f => { const [y, mo] = f(); return dangChon && dangChon[0] === y && dangChon[1] === mo; }));
    const main = document.createElement('div');
    main.className = 'dp-main';
    pop.append(main);
    const ve = () => {
      main.innerHTML = `<div class="dp-cals"><div class="dp-cal dp-cal-thang"><div class="dp-hd">`
        + `<button type="button" data-y="-1" aria-label="Năm trước">‹</button><b>Năm ${nam}</b>`
        + `<button type="button" data-y="1" aria-label="Năm sau">›</button></div><div class="dp-mg">`
        + Array.from({ length: 12 }, (_, i) => {
          const on = dangChon && dangChon[0] === nam && dangChon[1] === i;
          const hn = homNay().getFullYear() === nam && homNay().getMonth() === i;
          return `<button type="button" class="dp-m ${on ? 'on' : ''} ${hn ? 'dp-hn' : ''} ${ngoaiT(nam, i) ? 'dp-dis' : ''}" data-m="${i}">Tháng ${i + 1}</button>`;
        }).join('')
        + '</div></div></div><div class="dp-foot"><span class="dp-sp"></span><button type="button" class="dp-b dp-dong">Đóng</button></div>';
    };
    main.addEventListener('click', e => {
      const y = e.target.closest('[data-y]'), mm = e.target.closest('[data-m]');
      if (y) { nam += Number(y.dataset.y); ve(); } else if (mm) chon(nam, Number(mm.dataset.m));
      else if (e.target.closest('.dp-dong')) dong();
    });
    ve();
  }

  // ---------------------------------------------------------------- tự nâng cấp
  // data-lui-toi: bọc ô bằng "‹ ô ›"
  function boc(o, tu) {
    if (!tu.hasAttribute('data-lui-toi')) return o;
    const nhom = document.createElement('div');
    nhom.className = 'dp-nhom';
    const kieu = tu.type === 'month' ? 'Tháng' : tu.dataset.den ? 'Khoảng' : 'Ngày';
    const nut = (huong, svg) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dp-nav';
      b.title = `${kieu} ${huong < 0 ? 'trước' : 'sau'}`;
      b.setAttribute('aria-label', b.title);
      b.innerHTML = svg;
      b.addEventListener('click', () => o._dich(huong));
      return b;
    };
    nhom.append(nut(-1, TRAI), o, nut(1, PHAI));
    o._veLai();
    return nhom;
  }
  function nangCap(goc = document) {
    const dsCap = [...goc.querySelectorAll('input[type=date][data-den]:not([data-dp])')];
    for (const tu of dsCap) {
      const den = document.getElementById(tu.dataset.den);
      if (!den) continue;
      tu.dataset.dp = den.dataset.dp = '1';
      tu.style.display = den.style.display = 'none';
      tu.after(boc(taoO('range', tu, den), tu));
    }
    for (const inp of goc.querySelectorAll('input[type=date]:not([data-dp]), input[type=month]:not([data-dp])')) {
      inp.dataset.dp = '1';
      inp.style.display = 'none';
      inp.after(boc(taoO(inp.type === 'month' ? 'month' : 'date', inp, null), inp));
    }
  }

  document.addEventListener('mousedown', e => {
    if (dangMo && !dangMo.pop.contains(e.target) && !dangMo.o.contains(e.target)) dong();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && dangMo) { dong(); } });
  window.addEventListener('resize', dong);
  document.addEventListener('scroll', e => {
    if (dangMo && !dangMo.pop.contains(e.target)) datCho(dangMo.pop, dangMo.o);
  }, true);

  let cho = false;
  const quanSat = new MutationObserver(() => {
    if (cho) return;
    cho = true;
    requestAnimationFrame(() => { cho = false; nangCap(); });
  });
  const batDau = () => { nangCap(); quanSat.observe(document.body, { childList: true, subtree: true }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', batDau); else batDau();

  window.DatePick = { nangCap, dong };
})();
