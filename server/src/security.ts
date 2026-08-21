import dns from 'node:dns/promises';
import net from 'node:net';

const dnsCache = new Map<string, { ips: string[]; expires: number }>();

function isPrivateIp(ip: string) {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      return net.isIPv4(mapped) ? isPrivateIp(mapped) : true;
    }
    return normalized === '::1' || normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb') || normalized === '::';
  }
  return true;
}

async function resolveHost(hostname: string) {
  const cached = dnsCache.get(hostname);
  if (cached && cached.expires > Date.now()) return cached.ips;
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  const ips = records.map((record) => record.address);
  dnsCache.set(hostname, { ips, expires: Date.now() + 60_000 });
  return ips;
}

export async function assertPublicHttpUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('올바른 URL 형식이 아닙니다.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('http 또는 https 주소만 분석할 수 있습니다.');
  if (url.username || url.password) throw new Error('URL에 사용자명이나 비밀번호를 포함할 수 없습니다.');
  const host = url.hostname.toLowerCase();
  if (['localhost', 'localhost.localdomain'].includes(host) || host.endsWith('.local')) throw new Error('로컬/사설 네트워크 주소는 분석할 수 없습니다.');
  const ips = net.isIP(host) ? [host] : await resolveHost(host);
  if (!ips.length || ips.some(isPrivateIp)) throw new Error('사설 네트워크 또는 안전하지 않은 주소는 분석할 수 없습니다.');
  return url;
}
