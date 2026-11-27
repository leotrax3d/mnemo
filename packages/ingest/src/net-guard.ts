/**
 * URL ingest must not become a way to reach the user's own network (SSRF): with remote access on,
 * anyone with the password could otherwise make the server fetch router pages or other local
 * services. `guardedFetch` resolves every hop's host and refuses loopback, private, link-local
 * and other non-public addresses; redirects are followed by hand so each hop is checked.
 * `MNEMO_ALLOW_PRIVATE_URLS=1` turns the check off (intranet wikis on a trusted setup).
 */
import dns from "node:dns/promises";
import net from "node:net";

export class BlockedUrlError extends Error {}

function ipv4Private(ip: string): boolean {
  const [a = 0, b = 0] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT (also Tailscale)
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** True for addresses that aren't on the public internet. */
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return ipv4Private(ip);
  const v6 = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (mapped?.[1]) return ipv4Private(mapped[1]);
  return (
    v6 === "::" ||
    v6 === "::1" ||
    v6.startsWith("fc") ||
    v6.startsWith("fd") ||
    /^fe[89ab]/.test(v6) ||
    v6.startsWith("ff")
  );
}

type Lookup = (host: string) => Promise<string[]>;
const defaultLookup: Lookup = async (host) =>
  (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address);

export async function assertPublicUrl(raw: string, lookup: Lookup = defaultLookup): Promise<URL> {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new BlockedUrlError(`Only http and https links can be read, not ${url.protocol}`);
  if (process.env.MNEMO_ALLOW_PRIVATE_URLS === "1") return url;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addrs = net.isIP(host) ? [host] : await lookup(host).catch(() => []);
  if (addrs.length === 0) throw new BlockedUrlError(`Can't find the server ${url.hostname}.`);
  if (host === "localhost" || addrs.some(isPrivateAddress))
    throw new BlockedUrlError(
      `${url.hostname} is a local network address; Mnemo only reads public web pages.`,
    );
  return url;
}

/** fetch() that checks every redirect hop with `assertPublicUrl` (max 5 redirects). */
export function guardedFetch(lookup?: Lookup) {
  return async (input: string, init: RequestInit = {}): Promise<Response> => {
    let url = input;
    for (let hop = 0; hop <= 5; hop++) {
      await assertPublicUrl(url, lookup);
      const res = await fetch(url, { ...init, redirect: "manual" });
      const loc = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && loc) {
        await res.body?.cancel();
        url = new URL(loc, url).toString();
        continue;
      }
      return res;
    }
    throw new BlockedUrlError("Too many redirects.");
  };
}
