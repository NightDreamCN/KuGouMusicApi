/**
 * 纯 JS 的 Axios 兼容 HTTP 客户端（基于全局 fetch）。
 *
 * 仅覆盖项目内用到的 axios 能力：
 * - axios(config) / axios.get/post/put/delete/patch
 * - baseURL、params 序列化、JSON 请求体、表单/二进制请求体
 * - responseType: json / text / arraybuffer / blob
 * - 响应头小写化、set-cookie 数组、AxiosError(response/config/code)
 * - timeout（AbortController）
 *
 * 说明：txiki.js 的 fetch 不提供 axios 的代理配置能力，
 * 传入的 proxy 字段会被忽略（详见 COMPATIBILITI.md）。
 */
import { Buffer } from 'buffer';

export interface AxiosRequestConfig {
  url?: string;
  baseURL?: string;
  method?: string;
  params?: Record<string, any> | URLSearchParams;
  data?: any;
  headers?: Record<string, any>;
  responseType?: string;
  timeout?: number;
  proxy?: any;
  withCredentials?: boolean;
  validateStatus?: (status: number) => boolean;
  [key: string]: any;
}

export interface AxiosResponse<T = any> {
  data: T;
  status: number;
  statusText: string;
  headers: Record<string, any>;
  config: AxiosRequestConfig;
  request?: any;
}

export class AxiosError extends Error {
  isAxiosError = true;
  code?: string;
  config?: AxiosRequestConfig;
  request?: any;
  response?: AxiosResponse;
  status?: number;

  constructor(message?: string, code?: string, config?: AxiosRequestConfig, request?: any, response?: AxiosResponse) {
    super(message);
    this.name = 'AxiosError';
    this.code = code;
    this.config = config;
    this.request = request;
    this.response = response;
    this.status = response?.status;
  }

  toJSON() {
    return {
      message: this.message,
      name: this.name,
      code: this.code,
      status: this.status,
    };
  }
}

const isAbsoluteURL = (url: string): boolean => /^([a-z][a-z\d+\-.]*:)?\/\//i.test(url);

const combineURLs = (baseURL: string, relativeURL: string): string =>
  relativeURL ? baseURL.replace(/\/+$/, '') + '/' + relativeURL.replace(/^\/+/, '') : baseURL;

const encodeParam = (val: string): string =>
  encodeURIComponent(val)
    .replace(/%3A/gi, ':')
    .replace(/%24/g, '$')
    .replace(/%2C/gi, ',')
    .replace(/%20/g, '+')
    .replace(/%5B/gi, '[')
    .replace(/%5D/gi, ']');

function serializeParams(params: any): string {
  if (!params) return '';
  if (typeof URLSearchParams !== 'undefined' && params instanceof URLSearchParams) return params.toString();
  const pairs: [string, string][] = [];
  const visit = (name: string, value: any): void => {
    if (value === null || value === undefined) return;
    if (value instanceof Date) {
      pairs.push([name, value.toISOString()]);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (item !== null && item !== undefined && typeof item === 'object') {
          visit(`${name}[${index}]`, item);
        } else {
          visit(`${name}[]`, item);
        }
      });
      return;
    }
    if (typeof value === 'object') {
      for (const key of Object.keys(value)) visit(`${name}[${key}]`, value[key]);
      return;
    }
    pairs.push([name, String(value)]);
  };
  if (typeof params === 'object') {
    for (const key of Object.keys(params)) visit(key, params[key]);
  }
  return pairs.map(([k, v]) => `${encodeParam(k)}=${encodeParam(v)}`).join('&');
}

function buildURL(baseURL: string, url: string, params: any): string {
  let full = url;
  if (!isAbsoluteURL(url)) full = combineURLs(baseURL || '', url);
  const serialized = serializeParams(params);
  if (serialized) {
    const hashIndex = full.indexOf('#');
    if (hashIndex !== -1) full = full.slice(0, hashIndex);
    full += (full.indexOf('?') === -1 ? '?' : '&') + serialized;
  }
  return full;
}

function parseSetCookieHeader(raw: string | null): string[] {
  if (!raw) return [];
  // 按 ", name=" 分割，跳过 Expires 中的日期逗号
  const result: string[] = [];
  let start = 0;
  const re = /,(?=\s*[^;,=\s]+=)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw))) {
    result.push(raw.slice(start, match.index).trim());
    start = match.index + 1;
  }
  const last = raw.slice(start).trim();
  if (last) result.push(last);
  return result.filter(Boolean);
}

function toHeaderObject(headers: Headers): Record<string, any> {
  const out: Record<string, any> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  let setCookies: string[] = [];
  try {
    const anyHeaders = headers as any;
    if (typeof anyHeaders.getSetCookie === 'function') setCookies = anyHeaders.getSetCookie();
  } catch {
    setCookies = [];
  }
  if (!setCookies || setCookies.length === 0) {
    setCookies = parseSetCookieHeader(headers.get('set-cookie'));
  }
  if (setCookies.length > 0) out['set-cookie'] = setCookies;
  return out;
}

const isFormDataValue = (value: any): boolean => typeof FormData !== 'undefined' && value instanceof FormData;

async function request(configOrUrl: string | AxiosRequestConfig, maybeConfig?: AxiosRequestConfig): Promise<AxiosResponse> {
  const config: AxiosRequestConfig = typeof configOrUrl === 'string'
    ? { ...(maybeConfig || {}), url: configOrUrl }
    : { ...(configOrUrl || {}) };

  const method = String(config.method || 'get').toUpperCase();
  const url = buildURL(config.baseURL || '', config.url || '', config.params);
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(config.headers || {})) {
    if (value !== undefined && value !== null) headers[key.toLowerCase()] = String(value);
  }
  if (!headers['user-agent']) headers['user-agent'] = 'axios/1.10.0';
  if (!headers.accept) headers.accept = 'application/json, text/plain, */*';

  let body: any;
  const data = config.data;
  if (data !== undefined && data !== null && method !== 'GET' && method !== 'HEAD') {
    if (isFormDataValue(data)) {
      body = data;
      delete headers['content-type'];
    } else if (typeof URLSearchParams !== 'undefined' && data instanceof URLSearchParams) {
      body = data.toString();
      if (!headers['content-type']) headers['content-type'] = 'application/x-www-form-urlencoded;charset=utf-8';
    } else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      body = data;
    } else if (typeof data === 'string') {
      body = data;
    } else if (typeof data === 'object') {
      body = JSON.stringify(data);
      if (!headers['content-type']) headers['content-type'] = 'application/json';
    } else {
      body = String(data);
    }
  } else if ((method === 'GET' || method === 'HEAD') && data !== undefined && data !== null) {
    // fetch 不允许 GET/HEAD 携带 body；按 axios 常见行为附加到查询串会改变签名，这里直接忽略。
    body = undefined;
  }

  let controller: AbortController | undefined;
  let timeoutId: any;
  let timedOut = false;
  if (config.timeout && Number(config.timeout) > 0) {
    controller = new AbortController();
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller?.abort();
    }, Number(config.timeout));
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body,
      signal: controller?.signal,
      redirect: 'follow',
      ...(config.withCredentials ? { credentials: 'include' } : {}),
    } as RequestInit);
  } catch (err: any) {
    if (timeoutId) clearTimeout(timeoutId);
    if (timedOut) {
      throw new AxiosError(`timeout of ${config.timeout}ms exceeded`, 'ECONNABORTED', config);
    }
    throw new AxiosError(err?.message || 'Network Error', err?.code || 'ERR_NETWORK', config, undefined, undefined);
  }
  if (timeoutId) clearTimeout(timeoutId);

  const responseHeaders = toHeaderObject(response.headers);
  let responseData: any;
  try {
    if (config.responseType === 'arraybuffer') {
      responseData = Buffer.from(await response.arrayBuffer());
    } else if (config.responseType === 'blob') {
      responseData = await response.blob();
    } else {
      const text = await response.text();
      responseData = text;
      if (config.responseType !== 'text' && text) {
        try {
          responseData = JSON.parse(text);
        } catch {
          // keep string
        }
      }
    }
  } catch (err: any) {
    throw new AxiosError(err?.message || 'Error reading response body', 'ERR_BAD_RESPONSE', config, undefined, {
      data: undefined,
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
      config,
    });
  }

  const result: AxiosResponse = {
    data: responseData,
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders,
    config,
  };

  const validateStatus = config.validateStatus || ((status: number) => status >= 200 && status < 300);
  if (!validateStatus(response.status)) {
    const code = response.status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST';
    throw new AxiosError(`Request failed with status code ${response.status}`, code, config, undefined, result);
  }

  return result;
}

const axios: any = request;
axios.request = request;
axios.get = (url: string, config?: AxiosRequestConfig) => request({ ...(config || {}), method: 'get', url });
axios.delete = (url: string, config?: AxiosRequestConfig) => request({ ...(config || {}), method: 'delete', url });
axios.head = (url: string, config?: AxiosRequestConfig) => request({ ...(config || {}), method: 'head', url });
axios.options = (url: string, config?: AxiosRequestConfig) => request({ ...(config || {}), method: 'options', url });
axios.post = (url: string, data?: any, config?: AxiosRequestConfig) => request({ ...(config || {}), method: 'post', url, data });
axios.put = (url: string, data?: any, config?: AxiosRequestConfig) => request({ ...(config || {}), method: 'put', url, data });
axios.patch = (url: string, data?: any, config?: AxiosRequestConfig) => request({ ...(config || {}), method: 'patch', url, data });

export default axios;
