import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(__dirname, '..', 'assets');
fs.mkdirSync(assetsDir, { recursive: true });

// CRC32 table for valid PNG chunks.
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4);
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : clamp01(((px - ax) * dx + (py - ay) * dy) / lenSq);
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}
function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function blendOver(dst, idx, r, g, b, a) {
  if (a <= 0) return;
  const da = dst[idx + 3] / 255;
  const outA = a + da * (1 - a);
  if (outA <= 0) return;
  dst[idx] = Math.round((r * a + dst[idx] * da * (1 - a)) / outA);
  dst[idx + 1] = Math.round((g * a + dst[idx + 1] * da * (1 - a)) / outA);
  dst[idx + 2] = Math.round((b * a + dst[idx + 2] * da * (1 - a)) / outA);
  dst[idx + 3] = Math.round(outA * 255);
}

// Exact vector coordinates from browser-extension popup.html (28x28 viewBox).
const HEX_PTS = [
  [14, 2.7],
  [23.8, 8.35],
  [23.8, 19.65],
  [14, 25.3],
  [4.2, 19.65],
  [4.2, 8.35]
];
const CREASE_PTS = [[7.0, 10.1], [14, 6.1], [21.0, 10.1]];
const V_PTS = [[9.3, 10.8], [14, 19.6], [18.7, 10.8]];

function distToPolyline(px, py, pts, closed) {
  let d = Infinity;
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    d = Math.min(d, distToSegment(px, py, a[0], a[1], b[0], b[1]));
  }
  return d;
}

function renderIcon(size, variant = 'app') {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = 28 / size;
  const isTray = variant.startsWith('tray');
  const aa = isTray ? 0.85 : 0.7;

  // Color palettes matching Monochrome Carbon & Chalk White design system.
  const hexStroke = variant === 'tray-paused'
    ? [120, 120, 130, 0.72]
    : variant === 'tray-yielding'
      ? [160, 165, 175, 0.78]
      : [212, 212, 216, isTray ? 0.92 : 0.92];
  const creaseStroke = variant === 'tray-paused'
    ? [82, 82, 91, 0.65]
    : [100, 102, 108, 0.85];
  const vStroke = variant === 'tray-paused'
    ? [161, 161, 170, 0.9]
    : variant === 'tray-yielding'
      ? [212, 212, 216, 0.95]
      : [244, 244, 245, 1.0];

  const hexHalfW = isTray ? 1.05 : 0.95;
  const creaseHalfW = isTray ? 0.75 : 0.62;
  const vHalfW = isTray ? 1.45 : 1.38;

  // Supersample 4x4 for razor-sharp, border-artifact-free anti-aliasing.
  const samples = size <= 48 ? 4 : 2;
  const invSamples = 1 / (samples * samples);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let accR = 0, accG = 0, accB = 0, accA = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const px = (x + (sx + 0.5) / samples) * scale;
          const py = (y + (sy + 0.5) / samples) * scale;
          const pxBuf = [0, 0, 0, 0];

          if (!isTray) {
            // Crisp dark carbon rounded-square icon tile filling edge-to-edge.
            const bgDist = sdRoundedBox(px, py, 14, 14, 13.7, 13.7, 5.4);
            const bgAlpha = 1 - smoothstep(-scale * aa, scale * aa, bgDist);
            if (bgAlpha > 0) {
              const grad = clamp01(1 - (py / 28) * 0.25);
              blendOver(pxBuf, 0, Math.round(13 + grad * 5), Math.round(15 + grad * 4), Math.round(20 + grad * 3), bgAlpha);
              // Hairline inner specular rim.
              const rimAlpha = Math.max(0, 1 - Math.abs(bgDist + 0.45) / (0.55 + scale * aa * 0.5)) * bgAlpha * 0.26;
              blendOver(pxBuf, 0, 255, 255, 255, rimAlpha);
            }
          } else {
            // Subtle dark hexagon backing keeps tray V crisp on both light and dark taskbars.
            const bgDist = sdRoundedBox(px, py, 14, 14, 13.2, 13.2, 5.8);
            const bgAlpha = 1 - smoothstep(-scale * aa, scale * aa, bgDist);
            if (bgAlpha > 0) {
              blendOver(pxBuf, 0, 13, 15, 20, bgAlpha);
            }
          }

          const dHex = distToPolyline(px, py, HEX_PTS, true);
          const aHex = (1 - smoothstep(hexHalfW - scale * aa * 0.5, hexHalfW + scale * aa * 0.5, dHex)) * hexStroke[3];
          if (aHex > 0) blendOver(pxBuf, 0, hexStroke[0], hexStroke[1], hexStroke[2], aHex);

          const dCrease = distToPolyline(px, py, CREASE_PTS, false);
          const aCrease = (1 - smoothstep(creaseHalfW - scale * aa * 0.5, creaseHalfW + scale * aa * 0.5, dCrease)) * creaseStroke[3];
          if (aCrease > 0) blendOver(pxBuf, 0, creaseStroke[0], creaseStroke[1], creaseStroke[2], aCrease);

          const dV = distToPolyline(px, py, V_PTS, false);
          const aV = (1 - smoothstep(vHalfW - scale * aa * 0.5, vHalfW + scale * aa * 0.5, dV)) * vStroke[3];
          if (aV > 0) blendOver(pxBuf, 0, vStroke[0], vStroke[1], vStroke[2], aV);

          // Tiny corner status dot on tray icons for instant visual state.
          if (isTray) {
            const dotDist = Math.hypot(px - 22.8, py - 22.8);
            const ringAlpha = 1 - smoothstep(3.9 - scale * 0.5, 3.9 + scale * 0.5, dotDist);
            if (ringAlpha > 0) blendOver(pxBuf, 0, 13, 15, 20, ringAlpha);
            const dotAlpha = 1 - smoothstep(2.8 - scale * 0.5, 2.8 + scale * 0.5, dotDist);
            if (dotAlpha > 0) {
              if (variant === 'tray') blendOver(pxBuf, 0, 34, 197, 94, dotAlpha); // Emerald active
              else if (variant === 'tray-yielding') blendOver(pxBuf, 0, 56, 189, 248, dotAlpha); // Sky blue yielding
              else blendOver(pxBuf, 0, 113, 113, 122, dotAlpha); // Zinc paused
            }
          }

          const sa = pxBuf[3] / 255;
          accR += pxBuf[0] * sa;
          accG += pxBuf[1] * sa;
          accB += pxBuf[2] * sa;
          accA += sa;
        }
      }
      const idx = (y * size + x) * 4;
      const outA = accA * invSamples;
      if (outA > 0) {
        rgba[idx] = Math.round(accR * invSamples / outA);
        rgba[idx + 1] = Math.round(accG * invSamples / outA);
        rgba[idx + 2] = Math.round(accB * invSamples / outA);
        rgba[idx + 3] = Math.round(clamp01(outA) * 255);
      }
    }
  }
  return encodePng(size, rgba);
}

// Multi-size ICO writer embedding PNG payloads (standard Vista+ Windows ICO).
function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(entries.length, 4);

  const dir = Buffer.alloc(entries.length * 16);
  let offset = header.length + dir.length;
  entries.forEach((entry, i) => {
    const base = i * 16;
    dir[base] = entry.size >= 256 ? 0 : entry.size;
    dir[base + 1] = entry.size >= 256 ? 0 : entry.size;
    dir[base + 2] = 0;
    dir[base + 3] = 0;
    dir.writeUInt16LE(1, base + 4); // planes
    dir.writeUInt16LE(32, base + 6); // bpp
    dir.writeUInt32LE(entry.png.length, base + 8);
    dir.writeUInt32LE(offset, base + 12);
    offset += entry.png.length;
  });

  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

const iconSizes = [16, 24, 32, 48, 64, 128, 256];
const icoEntries = iconSizes.map((size) => ({ size, png: renderIcon(size, 'app') }));
fs.writeFileSync(path.join(assetsDir, 'icon.ico'), encodeIco(icoEntries));
fs.writeFileSync(path.join(assetsDir, 'icon.png'), icoEntries.find((e) => e.size === 256).png);
fs.writeFileSync(path.join(assetsDir, 'tray.png'), renderIcon(32, 'tray'));
fs.writeFileSync(path.join(assetsDir, 'tray-paused.png'), renderIcon(32, 'tray-paused'));
fs.writeFileSync(path.join(assetsDir, 'tray-yielding.png'), renderIcon(32, 'tray-yielding'));

console.log('Generated clean Vibe-Translator desktop icons in', assetsDir);
