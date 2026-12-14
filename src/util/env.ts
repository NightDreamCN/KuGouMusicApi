/**
 * 运行时环境抽象。
 *
 * - txiki.js: 使用全局 `tjs.env` / `tjs.args` / `tjs.cwd`
 * - Node.js（仅构建/测试环境）: 回退到 `process.env`
 *
 * 本模块带顶层 await：在 txiki.js 下会尝试读取当前目录的 `.env`，
 * 保证所有 API 模块在求值前环境变量已经就绪。
 */

type EnvMap = Record<string, string | undefined>;

const globalTjs = (globalThis as any).tjs;
const nodeProcess = (globalThis as any).process;

export const env: EnvMap = (globalTjs?.env ?? nodeProcess?.env ?? {}) as EnvMap;

export const argv: string[] = Array.isArray(globalTjs?.args)
  ? [...globalTjs.args]
  : Array.isArray(nodeProcess?.argv)
    ? [...nodeProcess.argv]
    : [];

export const cwd: string = typeof globalTjs?.cwd === 'string'
  ? globalTjs.cwd
  : typeof nodeProcess?.cwd === 'function'
    ? nodeProcess.cwd()
    : '.';

function parseDotEnv(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
    if (key) result[key] = value;
  }
  return result;
}

async function loadDotEnv(): Promise<void> {
  if (!globalTjs?.readFile) return;
  try {
    const raw = await globalTjs.readFile('.env');
    const text = new TextDecoder().decode(raw as Uint8Array);
    const parsed = parseDotEnv(text);
    for (const [key, value] of Object.entries(parsed)) {
      if (!(key in env)) env[key] = value;
    }
  } catch {
    // 没有 .env 或当前运行时不允许读取文件时直接忽略
  }
}

/** 解析 `--key=value` / `--key value` 形式的 CLI 参数 */
export function parseCliArgs(args: string[] = argv): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const raw = args[i];
    if (typeof raw !== 'string') continue;
    const arg = raw.trim();
    if (!arg.startsWith('--') || arg === '--') continue;
    const eqIndex = arg.indexOf('=');
    if (eqIndex > 2) {
      const key = arg.slice(2, eqIndex).trim();
      const value = arg.slice(eqIndex + 1).trim();
      if (key && value) parsed[key] = value;
      continue;
    }
    const key = arg.slice(2).trim();
    const next = args[i + 1];
    if (key && typeof next === 'string' && !next.startsWith('-')) {
      parsed[key] = next.trim();
      i++;
    }
  }
  return parsed;
}

const CLI_ENV_MAP: Record<string, string> = {
  proxy: 'KUGOU_API_PROXY',
  platform: 'platform',
  guid: 'KUGOU_API_GUID',
  dev: 'KUGOU_API_DEV',
  mac: 'KUGOU_API_MAC',
  webgl: 'KUGOU_API_WEBGL',
  port: 'PORT',
  host: 'HOST',
};

/** 将 CLI 参数覆盖到环境变量（在模块求值前由 env.ts 自动调用一次） */
export function applyEnvOverrides(args: string[] = argv): void {
  const parsed = parseCliArgs(args);
  for (const [cliKey, envKey] of Object.entries(CLI_ENV_MAP)) {
    const value = parsed[cliKey];
    if (value === undefined || value === '') continue;
    if (cliKey === 'port') {
      const port = Number(value);
      if (!Number.isNaN(port) && port > 0) env[envKey] = String(port);
      else console.warn(`[cli] Invalid port value "${value}", fallback to default.`);
      continue;
    }
    env[envKey] = value;
  }
}

/** txiki.js 的 fetch 通过标准代理环境变量选择代理，这里把项目专属的 KUGOU_API_PROXY 映射过去 */
export function applyProxyEnv(): void {
  if (!globalTjs) return;
  const proxy = typeof env.KUGOU_API_PROXY === 'string' ? env.KUGOU_API_PROXY.trim() : '';
  if (proxy) {
    env.http_proxy = proxy;
    env.https_proxy = proxy;
  }
}

await loadDotEnv();
applyEnvOverrides();
applyProxyEnv();

export function setEnv(key: string, value: string): void {
  env[key] = value;
}
