/** 纯 JS 的 zlib 兼容层（基于 pako），覆盖项目内用到的 deflate/gzip。 */
import pako from 'pako';
import { Buffer } from 'buffer';

export const deflateSync = (data: any): Buffer => Buffer.from(pako.deflate(data));
export const gzipSync = (data: any): Buffer => Buffer.from(pako.gzip(data));
export const inflateSync = (data: any): Buffer => Buffer.from(pako.inflate(data));
export const gunzipSync = (data: any): Buffer => Buffer.from(pako.ungzip(data));

export default { deflateSync, gzipSync, inflateSync, gunzipSync };
