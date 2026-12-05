import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

const SIZE = 48;
const OUT_DIR = path.resolve('public', 'assets', 'player-icons');
fs.mkdirSync(OUT_DIR, { recursive: true });

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(rgba, width, height) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function renderIcon(filename, pixelFn) {
  const buf = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const [r, g, b, a] = pixelFn(x + 0.5, y + 0.5);
      const idx = (y * SIZE + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = a;
    }
  }
  fs.writeFileSync(path.join(OUT_DIR, filename), encodePng(buf, SIZE, SIZE));
}

function dist(x1, y1, x2, y2) {
  return Math.hypot(x1 - x2, y1 - y2);
}

// 1. Seta Tática Ciano (arrow-cyan.png)
renderIcon('arrow-cyan.png', (x, y) => {
  const cx = 24;
  const cy = 24;
  const d = dist(x, y, cx, cy);
  if (d > 21) return [0, 0, 0, 0];
  if (d > 17.5) return [255, 255, 255, 255];
  // Seta apontando para cima dentro do círculo
  const inArrow = y >= 11 && y <= 33 && Math.abs(x - cx) <= (y < 26 ? (y - 10) * 0.75 : 4.5);
  if (inArrow && !(y > 26 && Math.abs(x - cx) > 4.5)) {
    return [255, 255, 255, 255];
  }
  return [14, 165, 233, 255];
});

// 2. Pino Clássico Vermelho (pin-red.png)
renderIcon('pin-red.png', (x, y) => {
  const cx = 24;
  const headCy = 18;
  const dHead = dist(x, y, cx, headCy);
  const inTip = y >= 22 && y <= 44 && Math.abs(x - cx) <= ((44 - y) / 22) * 12;
  if (dHead <= 14 || inTip) {
    if (dHead <= 5.5) return [255, 255, 255, 255];
    if (dHead > 11.8 && y <= 23) return [255, 255, 255, 255];
    return [239, 68, 68, 255];
  }
  return [0, 0, 0, 0];
});

// 3. Mira Dourada (crosshair-gold.png)
renderIcon('crosshair-gold.png', (x, y) => {
  const cx = 24;
  const cy = 24;
  const d = dist(x, y, cx, cy);
  const onRing = d >= 13 && d <= 17;
  const onCenter = d <= 4;
  const onCrossH = Math.abs(y - cy) <= 2 && Math.abs(x - cx) >= 7 && Math.abs(x - cx) <= 22;
  const onCrossV = Math.abs(x - cx) <= 2 && Math.abs(y - cy) >= 7 && Math.abs(y - cy) <= 22;
  if (onRing || onCenter || onCrossH || onCrossV) {
    return [250, 204, 21, 255];
  }
  if (d <= 21) return [15, 23, 42, 160];
  return [0, 0, 0, 0];
});

// 4. Radar Verde Neon (radar-green.png)
renderIcon('radar-green.png', (x, y) => {
  const cx = 24;
  const cy = 24;
  const d = dist(x, y, cx, cy);
  if (d <= 8) return [34, 197, 94, 255];
  if (d <= 11) return [255, 255, 255, 255];
  if (d >= 15 && d <= 18) return [74, 222, 128, 220];
  if (d <= 22) return [34, 197, 94, 65];
  return [0, 0, 0, 0];
});

// 5. Estrela Violeta (star-violet.png)
renderIcon('star-violet.png', (x, y) => {
  const cx = 24;
  const cy = 24;
  const dx = x - cx;
  const dy = y - cy;
  const angle = Math.atan2(dy, dx) + Math.PI / 2;
  const r = Math.hypot(dx, dy);
  const sector = ((angle % ((2 * Math.PI) / 5)) + (2 * Math.PI) / 5) % ((2 * Math.PI) / 5);
  const half = Math.PI / 5;
  const starRadius = (10 * Math.cos(half)) / Math.cos(Math.abs(sector - half) - half * 0.55);
  if (r <= starRadius * 1.15) {
    if (r > starRadius * 0.92) return [255, 255, 255, 255];
    return [168, 85, 247, 255];
  }
  return [0, 0, 0, 0];
});

console.log('Generated 5 PNG player icons in', OUT_DIR);

