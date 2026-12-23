import { BlockList, isIP } from 'node:net';

/**
 * fetch() for addresses that come from agent registrations. In production every request leaves through
 * the ainize proxy, which refuses private addresses, except for the names in NO_PROXY (localhost): those
 * connect straight to this container. So loopback and private hosts are refused here, on each redirect too.
 */
const privateRanges = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3],
] as const) privateRanges.addSubnet(net, prefix, 'ipv4');

const MAX_REDIRECTS = 3;

export function assertAgentUrl(value: string | URL): URL {
  let url: URL | null = null;
  try { url = new URL(value); } catch { /* refused below */ }
  const host = url?.hostname.replace(/\.$/, '').toLowerCase() ?? '';
  const refused = !url || !['http:', 'https:'].includes(url.protocol)
    || host.startsWith('[') // no agent is registered by IPv6 literal
    || host === 'localhost' || host.endsWith('.localhost') || !host.includes('.')
    || (isIP(host) === 4 && privateRanges.check(host, 'ipv4'));
  if (refused) throw new Error('Agent address is not allowed');
  return url!;
}

export const agentFetch: typeof fetch = async (input, init) => {
  let url = assertAgentUrl(input instanceof Request ? input.url : input);
  const method = (init?.method ?? 'GET').toUpperCase();
  for (let hop = 0; ; hop++) {
    const res = await fetch(url, { ...init, redirect: 'manual' });
    const location = res.headers.get('location');
    if (res.status < 300 || res.status > 399 || !location) return res;
    await res.body?.cancel();
    if (hop >= MAX_REDIRECTS || (method !== 'GET' && ![307, 308].includes(res.status))) throw new Error('Agent address redirects too often');
    url = assertAgentUrl(new URL(location, url));
  }
};
