/**
 * 文件读取辅助（仅使用 txiki.js 的 tjs.readFile / tjs.stat）。
 * 不再依赖 node:fs / node:path。
 */
import { Buffer } from 'buffer';

const tjs = (globalThis as any).tjs;

export const hasFileSystem = !!(tjs && typeof tjs.readFile === 'function' && typeof tjs.stat === 'function');

export const isAbsolutePath = (p: string): boolean => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\');

export const resolvePath = (p: string): string => {
  if (isAbsolutePath(p)) return p;
  const base = typeof tjs?.cwd === 'string' ? tjs.cwd : '.';
  return base.replace(/[\\/]+$/, '') + '/' + p.replace(/^[\\/]+/, '');
};

export const normalizeForCompare = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '');

export async function statFile(filePath: string): Promise<{ isFile: boolean; size: number } | null> {
  if (!hasFileSystem) return null;
  try {
    const st = await tjs.stat(filePath);
    return { isFile: !!st.isFile, size: Number(st.size) || 0 };
  } catch {
    return null;
  }
}

export async function readFileBytes(filePath: string): Promise<Buffer> {
  if (!hasFileSystem) throw new Error('当前运行时不支持本地文件读取');
  const data = await tjs.readFile(filePath);
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (data && typeof data.length === 'number') return Buffer.from(data);
  return Buffer.alloc(0);
}
