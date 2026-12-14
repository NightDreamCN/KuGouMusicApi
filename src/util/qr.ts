/**
 * 纯 JS 的二维码 dataURL 生成（替代 qrcode 包的 Node/canvas 依赖）。
 * 使用 qrcode-generator 生成矩阵，pako 压缩 PNG，buffer 做 base64。
 */
import qrcode from 'qrcode-generator';
import pako from 'pako';
import { Buffer } from 'buffer';

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

const crc32 = (data: Uint8Array): number => {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const u32 = (n: number): Uint8Array => {
  const b = new Uint8Array(4);
  b[0] = (n >>> 24) & 0xff;
  b[1] = (n >>> 16) & 0xff;
  b[2] = (n >>> 8) & 0xff;
  b[3] = n & 0xff;
  return b;
};

const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const typeBytes = new TextEncoder().encode(type);
  const body = new Uint8Array(typeBytes.length + data.length);
  body.set(typeBytes, 0);
  body.set(data, typeBytes.length);
  const out = new Uint8Array(4 + body.length + 4);
  out.set(u32(data.length), 0);
  out.set(body, 4);
  out.set(u32(crc32(body)), 4 + body.length);
  return out;
};

const encodePng = (matrix: boolean[][], scale: number, margin: number): Uint8Array => {
  const count = matrix.length;
  const size = (count + margin * 2) * scale;
  const rows = new Uint8Array((size + 1) * size);
  let offset = 0;
  for (let y = 0; y < size; y++) {
    rows[offset++] = 0;
    const my = Math.floor(y / scale) - margin;
    for (let x = 0; x < size; x++) {
      const mx = Math.floor(x / scale) - margin;
      const dark = my >= 0 && my < count && mx >= 0 && mx < count && matrix[my][mx];
      rows[offset++] = dark ? 0 : 255;
    }
  }
  const ihdr = new Uint8Array(13);
  ihdr.set(u32(size), 0);
  ihdr.set(u32(size), 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = pako.deflate(rows);
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
};

export const toDataURL = (text: string, options: { width?: number; margin?: number; errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' } = {}): string => {
  const qr = qrcode(0, options.errorCorrectionLevel || 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const margin = options.margin ?? 4;
  const scale = options.width ? Math.max(1, Math.ceil(options.width / (count + margin * 2))) : 4;
  const matrix: boolean[][] = [];
  for (let r = 0; r < count; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < count; c++) row.push(qr.isDark(r, c));
    matrix.push(row);
  }
  const png = encodePng(matrix, scale, margin);
  return 'data:image/png;base64,' + Buffer.from(png).toString('base64');
};

export default { toDataURL };
