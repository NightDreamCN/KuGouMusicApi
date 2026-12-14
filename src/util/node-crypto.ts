/**
 * 纯 JS 的 node:crypto 兼容层（项目实际用到的子集）。
 * 基于 crypto-js（MD5/SHA/AES）与 node-forge（RSA），不依赖 Node.js。
 */
import CryptoJS from 'crypto-js';
import forge from 'node-forge';
import { Buffer } from 'buffer';
import { wordArrayFromBuffer, wordArrayToBuffer } from './crypto';

const constants = {
  RSA_PKCS1_PADDING: 1,
  RSA_NO_PADDING: 3,
  RSA_PKCS1_OAEP_PADDING: 4,
};

const globalCrypto = (globalThis as any).crypto;

const randomBytes = (size: number): Buffer => {
  const out = Buffer.alloc(size);
  if (globalCrypto && typeof globalCrypto.getRandomValues === 'function') {
    try {
      const view = new Uint8Array(out.buffer, out.byteOffset, size);
      // QuickJS 的 getRandomValues 单次上限一般为 65536
      for (let offset = 0; offset < size; offset += 65536) {
        globalCrypto.getRandomValues(view.subarray(offset, Math.min(offset + 65536, size)));
      }
      return out;
    } catch {
      // fallthrough
    }
  }
  for (let i = 0; i < size; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
};

const randomUUID = (): string => {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const toBytes = (data: any, encoding?: string): Buffer => {
  if (typeof data === 'string') {
    const enc = (encoding || 'utf8').toLowerCase();
    if (enc === 'utf8' || enc === 'utf-8') return Buffer.from(data, 'utf8');
    if (enc === 'utf16le' || enc === 'ucs2' || enc === 'ucs-2') return Buffer.from(data, 'utf16le');
    if (enc === 'binary' || enc === 'latin1') return Buffer.from(data, 'latin1');
    if (enc === 'base64') return Buffer.from(data, 'base64');
    if (enc === 'hex') return Buffer.from(data, 'hex');
    return Buffer.from(data, 'utf8');
  }
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) return Buffer.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  if (data === undefined || data === null) return Buffer.alloc(0);
  return Buffer.from(String(data), 'utf8');
};

const HASH_ALGOS: Record<string, string> = {
  md5: 'MD5',
  sha1: 'SHA1',
  sha256: 'SHA256',
  sha512: 'SHA512',
  sha384: 'SHA384',
};

function createHash(algorithm: string) {
  const name = HASH_ALGOS[String(algorithm).toLowerCase()];
  if (!name) throw new Error(`Unsupported hash algorithm: ${algorithm}`);
  const hasher = (CryptoJS.algo as any)[name].create();
  return {
    update(data: any, encoding?: string) {
      if (typeof data === 'string' && encoding) hasher.update(wordArrayFromBuffer(toBytes(data, encoding)));
      else if (typeof data === 'string') hasher.update(CryptoJS.enc.Utf8.parse(data));
      else hasher.update(wordArrayFromBuffer(toBytes(data)));
      return this;
    },
    digest(encoding?: string) {
      const digest = hasher.finalize();
      if (encoding === 'hex') return CryptoJS.enc.Hex.stringify(digest);
      if (encoding === 'base64') return CryptoJS.enc.Base64.stringify(digest);
      if (encoding === 'latin1' || encoding === 'binary') return Buffer.from(wordArrayToBuffer(digest)).toString('latin1');
      return Buffer.from(wordArrayToBuffer(digest));
    },
  };
}

function createHmac(algorithm: string, key: any) {
  const name = HASH_ALGOS[String(algorithm).toLowerCase()];
  if (!name) throw new Error(`Unsupported hmac algorithm: ${algorithm}`);
  let hmac: any = null;
  let chunks: any[] = [];
  return {
    update(data: any, encoding?: string) {
      chunks.push(typeof data === 'string' && encoding ? toBytes(data, encoding) : data);
      return this;
    },
    digest(encoding?: string) {
      const total = Buffer.concat(chunks.map((c) => toBytes(c)));
      hmac = (CryptoJS as any)[name === 'SHA1' ? 'HmacSHA1' : name === 'SHA256' ? 'HmacSHA256' : name === 'SHA512' ? 'HmacSHA512' : 'HmacMD5'](
        wordArrayFromBuffer(total),
        typeof key === 'string' ? CryptoJS.enc.Utf8.parse(key) : wordArrayFromBuffer(toBytes(key)),
      );
      if (encoding === 'hex') return CryptoJS.enc.Hex.stringify(hmac);
      if (encoding === 'base64') return CryptoJS.enc.Base64.stringify(hmac);
      return Buffer.from(wordArrayToBuffer(hmac));
    },
  };
}

function assertAes(algorithm: string, key: Buffer, iv: Buffer) {
  if (!/^aes-(128|192|256)-cbc$/i.test(algorithm)) throw new Error(`Unsupported cipher: ${algorithm}`);
  if (iv.length !== 16) throw new Error('Invalid IV length: expected 16 bytes');
}

function createCipheriv(algorithm: string, key: any, iv: any) {
  const keyBytes = toBytes(key);
  const ivBytes = toBytes(iv);
  assertAes(algorithm, keyBytes, ivBytes);
  const chunks: Buffer[] = [];
  return {
    update(data: any, inputEncoding?: string) {
      chunks.push(toBytes(data, inputEncoding));
      return Buffer.alloc(0);
    },
    final() {
      const plain = Buffer.concat(chunks);
      const encrypted = CryptoJS.AES.encrypt(wordArrayFromBuffer(plain), wordArrayFromBuffer(keyBytes), {
        iv: wordArrayFromBuffer(ivBytes),
        mode: CryptoJS.mode.CBC,
        padding: CryptoJS.pad.Pkcs7,
      });
      return Buffer.from(wordArrayToBuffer(encrypted.ciphertext));
    },
    setAutoPadding() {
      return this;
    },
  };
}

function createDecipheriv(algorithm: string, key: any, iv: any) {
  const keyBytes = toBytes(key);
  const ivBytes = toBytes(iv);
  assertAes(algorithm, keyBytes, ivBytes);
  const chunks: Buffer[] = [];
  return {
    update(data: any, inputEncoding?: string) {
      chunks.push(toBytes(data, inputEncoding));
      return Buffer.alloc(0);
    },
    final() {
      const cipherBytes = Buffer.concat(chunks);
      const cipherParams = CryptoJS.lib.CipherParams.create({
        ciphertext: wordArrayFromBuffer(cipherBytes),
      });
      const decrypted = CryptoJS.AES.decrypt(cipherParams, wordArrayFromBuffer(keyBytes), {
        iv: wordArrayFromBuffer(ivBytes),
        mode: CryptoJS.mode.CBC,
        padding: CryptoJS.pad.Pkcs7,
      });
      return Buffer.from(wordArrayToBuffer(decrypted));
    },
    setAutoPadding() {
      return this;
    },
  };
}

const publicKeyCache = new Map<string, any>();

function getPublicKey(pem: string) {
  if (!publicKeyCache.has(pem)) {
    publicKeyCache.set(pem, forge.pki.publicKeyFromPem(pem));
  }
  return publicKeyCache.get(pem);
}

function resolvePem(key: any): string {
  if (typeof key === 'string') return key;
  if (key && typeof key.pem === 'string') return key.pem;
  if (key && typeof key.export === 'function') return key.export({ type: 'spki', format: 'pem' });
  throw new Error('Invalid public key');
}

function createPublicKey(pem: any) {
  const resolved = resolvePem(pem);
  getPublicKey(resolved);
  return { __type: 'public', pem: resolved };
}

const bytesToBinaryString = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
};

function publicEncrypt(options: any, buffer: any): Buffer {
  let keyInput: any = options;
  let padding = constants.RSA_PKCS1_PADDING;
  if (options && typeof options === 'object' && !(options instanceof Uint8Array) && ('key' in options || 'padding' in options)) {
    keyInput = options.key;
    if (options.padding !== undefined) padding = options.padding;
  }
  const pem = resolvePem(keyInput);
  const forgeKey = getPublicKey(pem);
  const keyLength = Math.ceil(forgeKey.n.bitLength() / 8);
  const input = toBytes(buffer);

  if (padding === constants.RSA_NO_PADDING) {
    if (input.length !== keyLength) {
      throw new Error('error:0400007A:rsa routines::data too small for key size');
    }
    const message = new forge.jsbn.BigInteger(input.toString('hex') || '0', 16);
    const encrypted = message.modPow(forgeKey.e, forgeKey.n);
    return Buffer.from(encrypted.toString(16).padStart(keyLength * 2, '0'), 'hex');
  }

  const binary = bytesToBinaryString(input);
  if (padding === constants.RSA_PKCS1_OAEP_PADDING) {
    const enc = forgeKey.encrypt(binary, 'RSA-OAEP', {
      md: forge.md.sha1.create(),
      mgf1: { md: forge.md.sha1.create() },
    });
    return Buffer.from(enc, 'binary');
  }
  const encrypted = forgeKey.encrypt(binary, 'RSAES-PKCS1-V1_5');
  return Buffer.from(encrypted, 'binary');
}

const cryptoShim = {
  constants,
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
  createPublicKey,
  publicEncrypt,
  randomBytes,
  randomUUID,
};

export {
  constants,
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
  createPublicKey,
  publicEncrypt,
  randomBytes,
  randomUUID,
};
export default cryptoShim;
