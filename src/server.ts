/**
 * KuGouMusicApi HTTP 服务核心（Hono + fetch 标准 API）。
 *
 * 与旧 Express 实现保持一致的接口语义：
 * - 动态模块 → 静态注册（注册表由构建期生成）
 * - CORS / Cookie 注入 / 2 分钟 GET 响应缓存 / 静态资源
 * - query + body + cookie + Authorization 的参数合并
 * - module(params, useAxios) 返回值到 HTTP Response 的转换
 *
 * 运行时不再依赖 Node.js；可直接 default export 给 `tjs serve`。
 */
import { Hono } from 'hono';
import { moduleDefinitions as defaultModuleDefinitions } from './registry';
import type { ModuleDefinition } from './registry';
import { env } from './util/env';
import {
  cookieToJson,
  randomString,
  getGuid,
  calculateMid,
  generateWebGLHash,
  isUUIDv4,
  safeDecode,
} from './util/util';
import { cryptoMd5 } from './util/crypto';
import { createRequest } from './util/request';
import { getStaticResponse } from './static';
import { Buffer } from 'buffer';

const guid = cryptoMd5(getGuid());
const serverDev = randomString(10).toUpperCase();

interface Variables {
  cookies: Record<string, string>;
  injectedCookies: string[];
}

const CACHE_TTL = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

interface CacheEntry {
  status: number;
  headers: [string, string][];
  body: Uint8Array;
  expires: number;
}

const responseCache = new Map<string, CacheEntry>();

function cacheGet(key: string): CacheEntry | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    responseCache.delete(key);
    return null;
  }
  return entry;
}

async function cacheSet(key: string, response: Response): Promise<void> {
  const clone = response.clone();
  const body = new Uint8Array(await clone.arrayBuffer());
  const headers: [string, string][] = [];
  clone.headers.forEach((value, name) => {
    if (name.toLowerCase() !== 'set-cookie') headers.push([name, value]);
  });
  const anyHeaders = clone.headers as any;
  const setCookies: string[] = typeof anyHeaders.getSetCookie === 'function'
    ? anyHeaders.getSetCookie()
    : (() => {
        const raw = clone.headers.get('set-cookie');
        return raw ? [raw] : [];
      })();
  for (const cookie of setCookies || []) headers.push(['set-cookie', cookie]);
  responseCache.set(key, { status: clone.status, headers, body, expires: Date.now() + CACHE_TTL });
  while (responseCache.size > MAX_CACHE_ENTRIES) {
    const first = responseCache.keys().next().value;
    if (first === undefined) break;
    responseCache.delete(first);
  }
}

function cacheResponse(entry: CacheEntry): Response {
  const headers = new Headers();
  for (const [name, value] of entry.headers) {
    if (name.toLowerCase() === 'set-cookie') headers.append(name, value);
    else headers.set(name, value);
  }
  const body = entry.status === 204 || entry.status === 304 ? null : entry.body;
  return new Response(body as any, { status: entry.status, headers });
}

function parseCookies(header: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  (header || '').split(/;\s*/).forEach((pair) => {
    const crack = pair.indexOf('=');
    if (crack < 1 || crack === pair.length - 1) return;
    const key = safeDecode(pair.slice(0, crack)).trim();
    const value = safeDecode(pair.slice(crack + 1)).trim();
    cookies[key] = value;
  });
  return cookies;
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function paramsToObject(params: URLSearchParams): Record<string, any> {
  const obj: Record<string, any> = {};
  for (const [key, value] of params) {
    if (UNSAFE_KEYS.has(key)) continue;
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      if (Array.isArray(obj[key])) obj[key].push(value);
      else obj[key] = [obj[key], value];
    } else {
      obj[key] = value;
    }
  }
  return obj;
}

function sanitizeJson(value: any): any {
  if (Array.isArray(value)) return value.map(sanitizeJson);
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const key of Object.keys(value)) {
      if (key === '__proto__') continue;
      out[key] = sanitizeJson(value[key]);
    }
    return out;
  }
  return value;
}

function fail(status: number, msg: string) {
  return { status, body: { status: 0, msg }, cookie: [], headers: {} };
}

function getProtocol(c: any): string {
  const forwarded = c.req.header('x-forwarded-proto');
  if (forwarded) return forwarded.split(',')[0].trim().toLowerCase();
  try {
    return new URL(c.req.url).protocol.replace(':', '').toLowerCase();
  } catch {
    return 'http';
  }
}

function getClientIp(c: any): string {
  const xff = c.req.header('x-forwarded-for');
  let ip = '';
  if (xff) ip = xff.split(',')[0].trim();
  else ip = c.req.header('x-real-ip') || (c.env && typeof (c.env as any).remoteAddress === 'string' ? (c.env as any).remoteAddress : '');
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip;
}

async function parseRequestBody(c: any): Promise<any> {
  const method = c.req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD') return {};
  const contentType = (c.req.header('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!contentType) return {};

  if (contentType === 'application/json' || contentType.endsWith('+json')) {
    const buf = await c.req.arrayBuffer();
    if (buf.byteLength > 16 * 1024 * 1024) throw fail(413, 'Payload Too Large');
    if (buf.byteLength === 0) return {};
    const text = new TextDecoder().decode(buf);
    if (!text.trim()) return {};
    try {
      return sanitizeJson(JSON.parse(text));
    } catch {
      throw fail(400, 'Invalid JSON body');
    }
  }

  if (contentType === 'application/x-www-form-urlencoded') {
    const buf = await c.req.arrayBuffer();
    if (buf.byteLength > 5 * 1024 * 1024) throw fail(413, 'Payload Too Large');
    const text = new TextDecoder().decode(buf);
    return paramsToObject(new URLSearchParams(text));
  }

  if (contentType === 'application/octet-stream') {
    const buf = await c.req.arrayBuffer();
    if (buf.byteLength > 100 * 1024 * 1024) throw fail(413, 'Payload Too Large');
    return Buffer.from(buf);
  }

  return {};
}

function makeHeaders(moduleHeaders: any): Headers {
  const headers = new Headers();
  headers.set('Content-Type', 'application/json; charset=utf-8');
  if (moduleHeaders && typeof moduleHeaders === 'object') {
    for (const [key, value] of Object.entries(moduleHeaders)) {
      if (value === undefined || value === null) continue;
      const name = String(key);
      if (Array.isArray(value)) {
        if (name.toLowerCase() === 'set-cookie') {
          for (const item of value) headers.append(name, String(item));
        } else {
          headers.set(name, value.map(String).join(', '));
        }
      } else {
        headers.set(name, String(value));
      }
    }
  }
  return headers;
}

function buildModuleResponse(moduleResponse: any, query: any, protocol: string): Response {
  const headers = makeHeaders(moduleResponse?.headers);
  const isHttps = protocol === 'https';
  const cookies = moduleResponse?.cookie;
  if (!query.noCookie && Array.isArray(cookies) && cookies.length > 0) {
    for (const cookie of cookies) {
      headers.append('Set-Cookie', `${cookie}; PATH=/${isHttps ? '; SameSite=None; Secure' : ''}`);
    }
  }
  let status = Number.isInteger(moduleResponse?.status) ? moduleResponse.status : 200;
  if (!Number.isInteger(status) || status < 100 || status > 599) status = 200;
  const body = moduleResponse?.body;
  let payload: any = null;
  if (status === 204 || status === 304) {
    payload = null;
  } else if (body === undefined || body === null) {
    payload = null;
  } else if (Buffer.isBuffer(body) || body instanceof Uint8Array || body instanceof ArrayBuffer) {
    payload = body;
  } else if (typeof body === 'string') {
    payload = body;
  } else {
    payload = JSON.stringify(body);
  }
  return new Response(payload, { status, headers });
}

function buildErrorResponse(moduleResponse: any): Response {
  const headers = makeHeaders(moduleResponse?.headers);
  let status = Number.isInteger(moduleResponse?.status) ? moduleResponse.status : 500;
  if (!Number.isInteger(status) || status < 100 || status > 599) status = 500;
  const body = moduleResponse?.body;
  let payload: any = null;
  if (status === 204 || status === 304) payload = null;
  else if (body === undefined || body === null) payload = null;
  else if (Buffer.isBuffer(body) || body instanceof Uint8Array || body instanceof ArrayBuffer) payload = body;
  else if (typeof body === 'string') payload = body;
  else payload = JSON.stringify(body);
  return new Response(payload, { status, headers });
}

function jsonResponse(value: any, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export function createApp(moduleDefs: ModuleDefinition[] = defaultModuleDefinitions) {
  const app = new Hono<{ Variables: Variables }>({ strict: false });

  // 1) CORS + OPTIONS
  app.use('*', async (c, next) => {
    const url = new URL(c.req.url);
    const isCorsPath = url.pathname !== '/' && !url.pathname.includes('.');
    const corsHeaders: Record<string, string> = isCorsPath
      ? {
          'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Allow-Origin': env.CORS_ALLOW_ORIGIN || c.req.header('origin') || '*',
          'Access-Control-Allow-Headers': 'Authorization,X-Requested-With,Content-Type,Cache-Control',
          'Access-Control-Allow-Methods': 'PUT,POST,GET,DELETE,OPTIONS',
        }
      : {};
    if (c.req.method.toUpperCase() === 'OPTIONS') {
      const headers = new Headers(corsHeaders);
      if (isCorsPath) headers.set('Content-Type', 'application/json; charset=utf-8');
      return new Response(null, { status: 204, headers });
    }
    await next();
    if (isCorsPath) {
      for (const [key, value] of Object.entries(corsHeaders)) {
        if (!c.res.headers.has(key)) c.res.headers.set(key, value);
      }
    }
  });

  // 2) Cookie 解析 + 平台标识注入
  app.use('*', async (c, next) => {
    const cookies = parseCookies(c.req.header('cookie') || '');
    const isHttps = getProtocol(c) === 'https';
    const cookieSuffix = isHttps ? '; PATH=/; SameSite=None; Secure' : '; PATH=/';
    const injectedCookies: string[] = [];

    const ensureCookie = (key: string, value: any) => {
      if (Object.prototype.hasOwnProperty.call(cookies, key)) return;
      cookies[key] = String(value);
      injectedCookies.push(`${key}=${cookies[key]}${cookieSuffix}`);
    };

    const rawGuid = env.KUGOU_API_GUID;
    const envGuid = rawGuid && isUUIDv4(rawGuid) ? cryptoMd5(rawGuid) : rawGuid;
    const mid = calculateMid((envGuid ?? guid) as string);

    ensureCookie('KUGOU_API_PLATFORM', env.platform);
    ensureCookie('KUGOU_API_MID', mid);
    ensureCookie('KUGOU_API_GUID', envGuid ?? guid);
    ensureCookie('KUGOU_API_DEV', (env.KUGOU_API_DEV ?? serverDev).toUpperCase());
    ensureCookie('KUGOU_API_MAC', (env.KUGOU_API_MAC ?? '02:00:00:00:00:00').toUpperCase());
    ensureCookie('KUGOU_API_WEBGL', env.KUGOU_API_WEBGL ?? generateWebGLHash());

    c.set('cookies', cookies);
    c.set('injectedCookies', injectedCookies);

    await next();
    for (const cookie of injectedCookies) {
      c.res.headers.append('Set-Cookie', cookie);
    }
  });

  // 3) 静态资源（public/ 与 /docs）
  app.use('*', async (c, next) => {
    const staticResponse = getStaticResponse(c.req.raw);
    if (staticResponse) return staticResponse;
    return next();
  });

  // 4) 模块路由（静态注册）
  for (const moduleDef of moduleDefs) {
    app.all(moduleDef.route, async (c) => {
      const url = new URL(c.req.url);
      const originalUrl = url.pathname + url.search;
      const method = c.req.method.toUpperCase();
      const isCacheableMethod = method === 'GET';
      const bypassCache = !!c.req.header('x-apicache-bypass') || !!c.req.header('x-apicache-force-fetch');
      const hostname = url.hostname || (c.req.header('host') || '').split(':')[0];
      const cacheKey = hostname + originalUrl;
      const protocol = getProtocol(c);

      if (isCacheableMethod && !bypassCache) {
        const hit = cacheGet(cacheKey);
        if (hit) return cacheResponse(hit);
      }

      try {
        const queryParams = paramsToObject(url.searchParams);
        if (typeof queryParams.cookie === 'string') {
          queryParams.cookie = cookieToJson(safeDecode(queryParams.cookie));
        }

        const rawBody = await parseRequestBody(c);
        let bodyObject: any;
        if (Buffer.isBuffer(rawBody) || rawBody instanceof Uint8Array) bodyObject = { data: Buffer.from(rawBody) };
        else if (rawBody && typeof rawBody === 'object') bodyObject = rawBody;
        else bodyObject = {};
        if (typeof bodyObject.cookie === 'string') {
          bodyObject.cookie = cookieToJson(safeDecode(bodyObject.cookie));
        }

        const { cookie: queryCookie, ...params } = queryParams;
        const query: any = Object.assign(
          Object.create(null),
          { cookie: Object.assign(Object.create(null), c.get('cookies'), queryCookie) },
          params,
          bodyObject,
        );

        const authHeader = c.req.header('authorization');
        if (authHeader) {
          query.cookie = {
            ...query.cookie,
            ...cookieToJson(authHeader),
          };
        }

        const ip = getClientIp(c);
        const moduleResponse = await moduleDef.module(query, (config: any) => {
          config.ip = ip;
          return createRequest(config);
        });

        console.log('[OK]', safeDecode(originalUrl));

        let response = buildModuleResponse(moduleResponse, query, protocol);
        if (!response.headers.has('Cache-Control')) {
          const cc = method === 'GET' && response.status === 200
            ? 'max-age=120'
            : 'no-cache, no-store, must-revalidate';
          response.headers.set('Cache-Control', cc);
        }
        if (isCacheableMethod && !bypassCache && response.status === 200) {
          const cached = response.clone();
          await cacheSet(cacheKey, cached);
        }
        return response;
      } catch (e: any) {
        const moduleResponse = e;
        console.log('[ERR]', safeDecode(originalUrl), {
          status: moduleResponse?.status,
          body: moduleResponse?.body,
        });
        if (!moduleResponse || !moduleResponse.body) {
          return jsonResponse({ code: 404, data: null, msg: 'Not Found' }, 404);
        }
        return buildErrorResponse(moduleResponse);
      }
    });
  }

  app.notFound(() => jsonResponse({ code: 404, data: null, msg: 'Not Found' }, 404));

  app.onError((err) => {
    console.error('[ERROR]', err);
    return jsonResponse({ code: 500, data: null, msg: 'Internal Server Error' }, 500);
  });

  return app;
}

export { defaultModuleDefinitions as moduleDefinitions };
export { getModulesDefinitions } from './registry';
export const consturctServer = createApp;

export async function startService(options: { app?: any; port?: number; host?: string } = {}) {
  const app = options.app || createApp();
  const tjs = (globalThis as any).tjs;
  if (!tjs || typeof tjs.serve !== 'function') {
    throw new Error('tjs.serve 不可用：请在 txiki.js 中运行（tjs serve dist/index.js / tjs run dist/cli.js）');
  }
  const port = Number(options.port ?? env.PORT ?? 3000);
  const host = options.host ?? env.HOST ?? '';
  const server = tjs.serve({
    fetch: (request: Request, context: any) => app.fetch(request, context),
    port,
    ...(host ? { listenIp: host } : {}),
  });
  console.log(`server running @ http://${host || 'localhost'}:${port}`);
  (app as any).service = server;
  return app;
}

