// Vẽ icon extension (bong bóng chat trắng trên nền cam) ra PNG, không cần thư viện ngoài.
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function roundedRect(x, y, x0, y0, x1, y1, r) {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r && x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

// Toạ độ chuẩn hoá 0..1. Trả về màu [r,g,b,a] tại điểm.
function shade(x, y) {
  const bg = [232, 96, 28, 255];
  const white = [255, 255, 255, 255];
  if (!roundedRect(x, y, 0, 0, 1, 1, 0.22)) return [0, 0, 0, 0];
  const inBubble = roundedRect(x, y, 0.17, 0.2, 0.83, 0.68, 0.16);
  // Đuôi bong bóng: tam giác ở góc dưới trái.
  const inTail = y >= 0.6 && y <= 0.84 && x >= 0.26 && x <= 0.46 && x - 0.26 <= (0.84 - y) * 0.9;
  if (inBubble || inTail) {
    for (const dx of [0.33, 0.5, 0.67]) if ((x - dx) ** 2 + (y - 0.44) ** 2 <= 0.055 ** 2) return bg;
    return white;
  }
  return bg;
}

function render(size) {
  const ss = 4;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let acc = [0, 0, 0, 0];
      for (let sy = 0; sy < ss; sy++)
        for (let sx = 0; sx < ss; sx++) {
          const c = shade((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size);
          acc = [acc[0] + c[0] * c[3], acc[1] + c[1] * c[3], acc[2] + c[2] * c[3], acc[3] + c[3]];
        }
      const a = acc[3] / (ss * ss);
      const o = py * (size * 4 + 1) + 1 + px * 4;
      raw[o] = a ? Math.round(acc[0] / acc[3]) : 0;
      raw[o + 1] = a ? Math.round(acc[1] / acc[3]) : 0;
      raw[o + 2] = a ? Math.round(acc[2] / acc[3]) : 0;
      raw[o + 3] = Math.round(a);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const outDir = new URL("../extension/icons/", import.meta.url);
for (const size of [16, 48, 128]) writeFileSync(new URL(`icon${size}.png`, outDir), render(size));
console.log("Đã tạo icon 16/48/128");
