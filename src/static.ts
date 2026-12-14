/**
 * 内嵌静态资源服务（public/ 与 docs/ 在构建期被打进 bundle）。
 * 不再使用 express.static / node:fs。
 */
import { Buffer } from 'buffer';
import { publicAssets, docAssets } from './generated/assets';
import { safeDecode } from './util/util';

const buildResponse = (entry: { contentType: string; encoding: 'utf8' | 'base64'; data: string }, method: string): Response => {
  const isBase64 = entry.encoding === 'base64';
  const body: any = isBase64 ? Buffer.from(entry.data, 'base64') : entry.data;
  const byteLength = isBase64 ? body.length : new TextEncoder().encode(entry.data).length;
  const headers = new Headers();
  headers.set('Content-Type', entry.contentType);
  headers.set('Content-Length', String(byteLength));
  headers.set('Cache-Control', 'public, max-age=0');
  headers.set('Accept-Ranges', 'bytes');
  return new Response(method === 'HEAD' ? null : body, { status: 200, headers });
};

export function getStaticResponse(request: Request): Response | null {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return null;
  const url = new URL(request.url);
  let pathname: string;
  try {
    pathname = safeDecode(url.pathname);
  } catch {
    pathname = url.pathname;
  }

  if (pathname === '/docs') {
    return new Response(null, { status: 301, headers: { Location: '/docs/' } });
  }

  if (pathname === '/docs/' || pathname.startsWith('/docs/')) {
    let rel = pathname.slice('/docs/'.length);
    if (!rel) rel = 'index.html';
    const entry = docAssets[rel];
    return entry ? buildResponse(entry, method) : null;
  }

  let rel = pathname.replace(/^\/+/, '');
  if (!rel) rel = 'index.html';
  const entry = publicAssets[rel];
  if (entry) return buildResponse(entry, method);

  // 目录访问（例如 /verify-pkg/）：若存在 index.html 则返回
  if (rel.endsWith('/')) {
    const indexEntry = publicAssets[rel + 'index.html'];
    if (indexEntry) return buildResponse(indexEntry, method);
  }
  return null;
}

export default { getStaticResponse };
