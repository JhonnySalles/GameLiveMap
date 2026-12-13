import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const buildDir = path.join(projectRoot, 'build');
const publicDir = path.join(projectRoot, 'public');
const assetsDir = path.join(publicDir, 'assets');
fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(assetsDir, { recursive: true });

const repoSourcePath = path.join(buildDir, 'icon-source.jpg');
const cliInputPath = process.argv[2] ? path.resolve(process.argv[2]) : null;

if (cliInputPath && fs.existsSync(cliInputPath)) {
  fs.copyFileSync(cliInputPath, repoSourcePath);
}

if (!fs.existsSync(repoSourcePath)) {
  throw new Error(`Imagem fonte nao encontrada em: ${repoSourcePath}`);
}

const SIZES = [16, 24, 32, 48, 64, 256, 512];
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glm-icon-'));

try {
  // Usa System.Drawing do Windows para redimensionamento HighQualityBicubic da imagem fonte
  const psScript = `
Add-Type -AssemblyName System.Drawing
$srcPath = ${JSON.stringify(repoSourcePath)}
$outDir = ${JSON.stringify(tmpDir)}
$sizes = @(${SIZES.join(',')})
$srcImg = [System.Drawing.Image]::FromFile($srcPath)
try {
  foreach ($s in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap($s, $s, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.DrawImage($srcImg, 0, 0, $s, $s)
    $g.Dispose()

    $rect = New-Object System.Drawing.Rectangle(0, 0, $s, $s)
    $data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $len = $s * $s * 4
    $bytes = New-Object byte[] $len
    [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bytes, 0, $len)
    $bmp.UnlockBits($data)
    $bmp.Dispose()
    [System.IO.File]::WriteAllBytes((Join-Path $outDir "$s.bgra"), $bytes)
  }
} finally {
  $srcImg.Dispose()
}
`;

  execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], { stdio: 'inherit' });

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

  function makePngChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }

  function encodePngFromRgba(rgba, width, height) {
    const raw = Buffer.alloc(height * (1 + width * 4));
    for (let y = 0; y < height; y++) {
      const rowStart = y * (1 + width * 4);
      raw[rowStart] = 0;
      rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const compressed = zlib.deflateSync(raw, { level: 9 });
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      makePngChunk('IHDR', ihdr),
      makePngChunk('IDAT', compressed),
      makePngChunk('IEND', Buffer.alloc(0))
    ]);
  }

  function roundedRectAlpha(px, py, size, radius) {
    const half = size / 2;
    const dx = Math.max(Math.abs(px - half) - (half - radius), 0);
    const dy = Math.max(Math.abs(py - half) - (half - radius), 0);
    const dist = Math.hypot(dx, dy) - radius;
    // Suavizacao anti-aliasing de 1.1px na borda do squircle
    if (dist <= -0.55) return 1;
    if (dist >= 0.55) return 0;
    return 0.5 - dist / 1.1;
  }

  function loadMaskedRgba(size) {
    const bgra = fs.readFileSync(path.join(tmpDir, `${size}.bgra`));
    const rgba = Buffer.alloc(size * size * 4);
    const radius = Math.max(2.5, size * 0.21);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const b = bgra[idx];
        const g = bgra[idx + 1];
        const r = bgra[idx + 2];
        const a = bgra[idx + 3];
        const mask = roundedRectAlpha(x + 0.5, y + 0.5, size, radius);
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = Math.round(a * mask);
      }
    }
    return rgba;
  }

  function encodeDibFrameFromRgba(rgba, size) {
    const header = Buffer.alloc(40);
    const xorBytes = Buffer.alloc(size * size * 4);
    const andRowStride = Math.ceil(size / 32) * 4;
    const andBytes = Buffer.alloc(andRowStride * size, 0);

    for (let y = 0; y < size; y++) {
      const srcY = size - 1 - y; // Bottom-up no formato DIB do Windows ICO
      for (let x = 0; x < size; x++) {
        const srcIdx = (srcY * size + x) * 4;
        const dstIdx = (y * size + x) * 4;
        const r = rgba[srcIdx];
        const g = rgba[srcIdx + 1];
        const b = rgba[srcIdx + 2];
        const a = rgba[srcIdx + 3];
        xorBytes[dstIdx] = b;
        xorBytes[dstIdx + 1] = g;
        xorBytes[dstIdx + 2] = r;
        xorBytes[dstIdx + 3] = a;

        if (a === 0) {
          const byteIndex = y * andRowStride + (x >> 3);
          const bitMask = 0x80 >> (x & 7);
          andBytes[byteIndex] |= bitMask;
        }
      }
    }

    header.writeUInt32LE(40, 0);
    header.writeInt32LE(size, 4);
    header.writeInt32LE(size * 2, 8);
    header.writeUInt16LE(1, 12);
    header.writeUInt16LE(32, 14);
    header.writeUInt32LE(0, 16);
    header.writeUInt32LE(xorBytes.length + andBytes.length, 20);

    return Buffer.concat([header, xorBytes, andBytes]);
  }

  function buildIcoFile(frameSizes, rgbaBySize, pngBySize) {
    const frames = frameSizes.map((sz) => ({
      size: sz,
      data: sz >= 256 ? pngBySize.get(sz) : encodeDibFrameFromRgba(rgbaBySize.get(sz), sz)
    }));

    const header = Buffer.alloc(6);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(frames.length, 4);

    const dirEntries = Buffer.alloc(16 * frames.length);
    let dataOffset = 6 + dirEntries.length;

    frames.forEach((frame, idx) => {
      const base = idx * 16;
      dirEntries[base] = frame.size >= 256 ? 0 : frame.size;
      dirEntries[base + 1] = frame.size >= 256 ? 0 : frame.size;
      dirEntries[base + 2] = 0;
      dirEntries[base + 3] = 0;
      dirEntries.writeUInt16LE(1, base + 4);
      dirEntries.writeUInt16LE(32, base + 6);
      dirEntries.writeUInt32LE(frame.data.length, base + 8);
      dirEntries.writeUInt32LE(dataOffset, base + 12);
      dataOffset += frame.data.length;
    });

    return Buffer.concat([header, dirEntries, ...frames.map((f) => f.data)]);
  }

  const rgbaBySize = new Map();
  const pngBySize = new Map();
  for (const sz of SIZES) {
    const rgba = loadMaskedRgba(sz);
    rgbaBySize.set(sz, rgba);
    if (sz >= 256) {
      pngBySize.set(sz, encodePngFromRgba(rgba, sz, sz));
    }
  }

  const fullIco = buildIcoFile([16, 24, 32, 48, 64, 256], rgbaBySize, pngBySize);
  const faviconIco = buildIcoFile([16, 32, 48], rgbaBySize, pngBySize);

  fs.writeFileSync(path.join(buildDir, 'icon.ico'), fullIco);
  fs.writeFileSync(path.join(buildDir, 'icon.png'), pngBySize.get(512));
  fs.writeFileSync(path.join(assetsDir, 'app-icon.ico'), fullIco);
  fs.writeFileSync(path.join(assetsDir, 'app-icon.png'), pngBySize.get(256));
  fs.writeFileSync(path.join(publicDir, 'favicon.ico'), faviconIco);

  console.log('[icon:gen] Icones gerados com sucesso:');
  console.log(' - build/icon.ico (' + fullIco.length + ' bytes)');
  console.log(' - build/icon.png (' + pngBySize.get(512).length + ' bytes)');
  console.log(' - public/assets/app-icon.ico (' + fullIco.length + ' bytes)');
  console.log(' - public/assets/app-icon.png (' + pngBySize.get(256).length + ' bytes)');
  console.log(' - public/favicon.ico (' + faviconIco.length + ' bytes)');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

