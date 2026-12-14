/** 纯 JS 的 net.isIP 实现（替代 node:net）。 */
const isIPv4 = (input: string): boolean => {
  const parts = input.split('.');
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    if (n < 0 || n > 255) return false;
    if (part.length > 1 && part[0] === '0') return false;
  }
  return true;
};

const isIPv6 = (input: string): boolean => {
  if (!input || input.indexOf(':') === -1) return false;
  const zoneIndex = input.indexOf('%');
  const address = zoneIndex === -1 ? input : input.slice(0, zoneIndex);
  if (!address || address.indexOf('%') !== -1) return false;
  const groups = address.split('::');
  if (groups.length > 2) return false;
  const parts = groups.flatMap((g) => (g === '' ? [] : g.split(':')));
  if (parts.some((p) => !/^[0-9a-fA-F]{1,4}$/.test(p))) return false;
  if (groups.length === 1) return parts.length === 8;
  return parts.length < 8;
};

export const isIP = (input: any): number => {
  if (typeof input !== 'string') return 0;
  if (isIPv4(input)) return 4;
  if (isIPv6(input)) return 6;
  return 0;
};

export default { isIP };
