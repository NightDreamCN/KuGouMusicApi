/**
 * 通用工具函数库（纯 JS / Web API 实现）
 *
 * 依赖：pako、crypto-js、big-integer、buffer（全部由 tsdown 打进单文件）
 */
import pako from 'pako';
import CryptoJS from 'crypto-js';
import bigInt from 'big-integer';
import { Buffer } from 'buffer';

export const randomString = (len = 16): string => {
  const keyString = '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const _key: string[] = [];
  const keyStringArr = keyString.split('');
  for (let i = 0; i < len; i += 1) {
    const ceil = Math.ceil((keyStringArr.length - 1) * Math.random());
    const _tmp = keyStringArr[ceil];
    _key.push(_tmp);
  }
  return _key.join('');
};

export const randomNumber = (len = 16): string => {
  const keyString = '1234567890';
  const _key: string[] = [];
  const keyStringArr = keyString.split('');
  for (let i = 0; i < len; i += 1) {
    const ceil = Math.ceil((keyStringArr.length - 1) * Math.random());
    const _tmp = keyStringArr[ceil];
    _key.push(_tmp);
  }
  return _key.join('');
};

export const parseCookieString = (cookie: string): string => {
  const t = cookie.replace(/\s*(Domain|domain|path|expires)=[^(;|$)]+;*/g, '');
  return t.replace(/;HttpOnly/g, '');
};

export const cookieToJson = (cookie: string): Record<string, string> => {
  if (!cookie) return {};
  const cookieArr = cookie.split(';');
  const obj: Record<string, string> = {};
  cookieArr.forEach((i) => {
    const arr = i.split('=');
    obj[arr[0]] = arr[1];
  });
  return obj;
};

/**
 * 安全解码 URI 组件：非法百分号序列保持原样，而不是抛 URIError。
 * 替代 safe-decode-uri-component 依赖。
 */
export const safeDecode = (input: string): string => {
  if (typeof input !== 'string' || input.indexOf('%') === -1) return input;
  const bytes: number[] = [];
  const isByteAt = (s: string, i: number): boolean => s[i] === '%' && /^[0-9a-fA-F]{2}$/.test(s.slice(i + 1, i + 3));
  let out = '';
  let i = 0;
  while (i < input.length) {
    if (!isByteAt(input, i)) {
      out += input[i];
      i += 1;
      continue;
    }
    const bytes: number[] = [];
    let p = i;
    while (isByteAt(input, p) && bytes.length < 4) {
      bytes.push(parseInt(input.slice(p + 1, p + 3), 16));
      p += 3;
    }
    const lead = bytes[0];
    let need = 0;
    if (lead < 0x80) need = 1;
    else if ((lead & 0xe0) === 0xc0) need = 2;
    else if ((lead & 0xf0) === 0xe0) need = 3;
    else if ((lead & 0xf8) === 0xf0) need = 4;
    if (need > 0 && bytes.length >= need) {
      const slice = new Uint8Array(bytes.slice(0, need));
      try {
        out += new TextDecoder('utf-8', { fatal: true }).decode(slice);
        i += need * 3;
        continue;
      } catch {
        // fallthrough: keep literal
      }
    }
    out += input.slice(i, i + 3);
    i += 3;
  }
  return out;
};

const decodeUtf8 = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

export const decodeLyrics = (val: any): string => {
  let bytes: Uint8Array | null = null;
  if (val instanceof Uint8Array) bytes = val;
  else if (Buffer.isBuffer(val)) bytes = new Uint8Array(val);
  else if (typeof val === 'string') bytes = new Uint8Array(Buffer.from(val, 'base64'));
  if (bytes === null) return '';

  const enKey = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];
  const krcBytes = bytes.slice(4);
  const len = krcBytes.byteLength;
  for (let index = 0; index < len; index += 1) {
    krcBytes[index] = krcBytes[index] ^ enKey[index % enKey.length];
  }

  try {
    const inflate = pako.inflate(krcBytes);
    return decodeUtf8(inflate);
  } catch {
    return '';
  }
};

export const calculateMid = (str: string): string => {
  let bigInteger = bigInt(0);
  const bigInteger2 = bigInt(16);
  const digest = CryptoJS.MD5(str).toString(CryptoJS.enc.Hex);
  const length = digest.length;
  for (let i = 0; i < length; i += 1) {
    const charValue = bigInt(parseInt(digest.charAt(i), 16));
    const powerValue = bigInteger2.pow(length - 1 - i);
    bigInteger = bigInteger.add(charValue.multiply(powerValue));
  }
  return bigInteger.toString();
};

export const getGuid = (): string => {
  const e = () => ((65536 * (1 + Math.random())) | 0).toString(16).substring(1);
  return `${e()}${e()}-${e()}-${e()}-${e()}-${e()}${e()}${e()}`;
};

export const generateWebGLHash = (): string => {
  if (typeof document !== 'undefined') {
    try {
      const c = document.createElement('canvas');
      c.width = 200;
      c.height = 50;
      const gl = (c.getContext('webgl') || c.getContext('experimental-webgl')) as any;
      if (gl) {
        const vs = gl.createShader(gl.VERTEX_SHADER);
        gl.shaderSource(vs, 'attribute vec4 position;void main(){gl_Position=position;}');
        gl.compileShader(vs);
        const fs = gl.createShader(gl.FRAGMENT_SHADER);
        gl.shaderSource(fs, 'void main(){gl_FragColor=vec4(1.0,1.0,1.0,1.0);}');
        gl.compileShader(fs);
        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        gl.useProgram(prog);

        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1]), gl.STATIC_DRAW);
        const pos = gl.getAttribLocation(prog, 'position');
        gl.enableVertexAttribArray(pos);
        gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
        gl.viewport(0, 0, 200, 50);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        const pixels = new Uint8Array(200 * 50 * 4);
        gl.readPixels(0, 0, 200, 50, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : '';
        const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';
        const version = gl.getParameter(gl.VERSION);

        let h = BigInt('14695981039346656037');
        const prime = BigInt('1099511628211');
        for (let i = 0; i < pixels.length; i++) {
          h = ((h ^ BigInt(pixels[i])) * prime) & BigInt('0xFFFFFFFFFFFFFFFF');
        }
        const meta = vendor + '|' + renderer + '|' + version;
        for (let i = 0; i < meta.length; i++) {
          h = ((h ^ BigInt(meta.charCodeAt(i))) * prime) & BigInt('0xFFFFFFFFFFFFFFFF');
        }
        return h.toString();
      }
    } catch {
      // ignore
    }
  }
  const hi = Math.floor(Math.random() * 0xffffffff);
  const lo = Math.floor(Math.random() * 0xffffffff);
  return (BigInt(hi) * BigInt(0x100000000) + BigInt(lo)).toString();
};

export const isUUIDv4 = (str: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(str);

export default {
  decodeLyrics,
  cookieToJson,
  parseCookieString,
  randomString,
  randomNumber,
  calculateMid,
  getGuid,
  generateWebGLHash,
  isUUIDv4,
  safeDecode,
};
