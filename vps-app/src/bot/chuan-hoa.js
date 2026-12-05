// Chuẩn hoá chữ Mông Cổ để so câu khách (chép từ Bộ não — portal/server/src/boNaoKhoHoc.js, đã có test ở đó; sửa thì sửa cả 2 chỗ):
// chữ Latin gõ kiểu Mông Cổ → Kirin, gộp chữ dễ nhầm (ү→у, ө→о…), cắt đuôi biến cách để so theo gốc từ, chịu gõ sai 1 chữ.
const boNhan = (s) => String(s || "").replace(/\[[^\]]{1,40}\]/gu, " ");
const LATIN_DOI = [['shch', 'щ'], ['sh', 'ш'], ['ch', 'ч'], ['ts', 'ц'], ['kh', 'х'], ['zh', 'ж'], ['ya', 'я'], ['yu', 'ю'], ['ye', 'е'], ['yo', 'ё'],
  ['ö', 'ө'], ['ü', 'ү']];
const LATIN_DON = { a: 'а', b: 'б', c: 'ц', d: 'д', e: 'э', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'ж', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о', p: 'п',
  q: 'ө', r: 'р', s: 'с', t: 'т', u: 'у', x: 'х', y: 'и', z: 'з' };
const NGUYEN_AM_LATIN = /[aeiouy]/;
function latinSangKirin(w) {
  let out = '';
  for (let i = 0; i < w.length;) {
    const d = LATIN_DOI.find(([l]) => w.startsWith(l, i));
    if (d) { out += d[1]; i += d[0].length; continue; }
    const c = w[i];
    if (c === 'v' || c === 'w') {
      // vv/ww = үү; v đầu từ / sau phụ âm mà sau nó là phụ âm = ү ("vne" үнэ, "hvrgelt" хүргэлт); còn lại = в ("avna" авна, "ve" вэ)
      if (w[i + 1] === c) { out += 'үү'; i += 2; continue; }
      out += (i === 0 || !NGUYEN_AM_LATIN.test(w[i - 1])) && !NGUYEN_AM_LATIN.test(w[i + 1] || '') ? 'ү' : 'в';
      i++; continue;
    }
    out += LATIN_DON[c] ?? c;
    i++;
  }
  return out;
}
const GOP = { 'ү': 'у', 'ө': 'о', 'е': 'э', 'й': 'и', 'ы': 'и', 'ь': '', 'ъ': '', 'щ': 'ш' };
// 1 từ (chữ thường) → dạng so: Latin → Kirin, gộp chữ mơ hồ, nguyên âm dài яа/ёо/юу → я/ё/ю ("yaj" = яаж), bỏ chữ lặp
function chuanTu(w) {
  const k = /[a-zöü]/.test(w) ? latinSangKirin(w) : w;
  return [...k].map((c) => GOP[c] ?? c).join('').replace(/яа/gu, 'я').replace(/ёо/gu, 'ё').replace(/юу/gu, 'ю').replace(/(.)\1+/gu, '$1');
}
// Câu → các từ đã chuẩn (bỏ nhãn [Ảnh]…, dấu câu, emoji, số)
export const dsTu = (s) => (boNhan(s).toLowerCase().normalize('NFC').match(/\p{L}+/gu) || []).map(chuanTu).filter(Boolean);
// Đuôi tiếng Mông Cổ ở dạng đã gộp (dài trước): -тай/тэй/той, -аас, -аар, -ийн/ын, -ийг/ыг, -руу, -ууд, -на, -сан, -лаа, -даг, -аарай, -д/т, -х, -ж…
const DUOI = ['араи', 'эрэи', 'орои', 'гаар', 'гээр', 'таи', 'тэи', 'тои', 'гас', 'гэс', 'гос', 'нас', 'нэс', 'гин', 'нуд', 'даг', 'дэг', 'дог', 'вал',
  'вэл', 'бал', 'бэл', 'сан', 'сэн', 'сон', 'ас', 'эс', 'ос', 'ар', 'эр', 'ор', 'ин', 'ни', 'иг', 'ру', 'лу', 'уд', 'нд', 'на', 'нэ', 'но', 'ла', 'лэ',
  'ло', 'д', 'т', 'х', 'ж', 'ч']
  .sort((a, b) => b.length - a.length);
const DUOI_GOC_NGAN = new Set(['иг', 'ин', 'эр', 'ар', 'ор', 'на', 'нэ', 'но', 'ла', 'лэ', 'ло', 'сан', 'сэн', 'сон', 'таи', 'тэи', 'тои']);
const NGUYEN_AM = /[аэоуяюё]$/u;
export function gocTu(w) {
  let g = w;
  for (let lan = 0; lan < 2 && g.length >= 4; lan++) {
    // giữ ≥ 3 chữ (утас không thành "ут"); riêng vài đuôi hay đi sau gốc 2 chữ thì lần đầu giữ ≥ 2 (үнийг / үнээр → ун, авна → ав)
    const d = DUOI.find((x) => g.endsWith(x) && g.length - x.length >= (lan === 0 && DUOI_GOC_NGAN.has(x) ? 2 : 3));
    if (d) g = g.slice(0, -d.length);
    else if (NGUYEN_AM.test(g)) g = g.slice(0, -1);
    else break;
  }
  g = g.slice(0, 5);
  if (g.length >= 3 && NGUYEN_AM.test(g)) g = g.slice(0, -1);
  return g;
}
function lech1(a, b) {   // khoảng cách sửa ≤ 1 (thêm / bớt / thay 1 chữ)
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, sai = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++sai > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return sai + (a.length - i) + (b.length - j) <= 1;
}
// 2 gốc từ coi như cùng từ: trùng / tiền tố (ngắn ≥ 3, lệch ≤ 2 chữ) / gõ sai 1 chữ (ngắn ≥ 4)
export function ganGiong(a, b) {
  if (a === b) return true;
  const [n, d] = a.length <= b.length ? [a, b] : [b, a];
  if (n.length >= 3 && d.length - n.length <= 2 && d.startsWith(n)) return true;
  return n.length >= 4 && lech1(a, b);
}
export const gocCacTu = (s) => dsTu(s).map(gocTu).filter((g) => g.length >= 2);
