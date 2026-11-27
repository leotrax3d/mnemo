import { afterEach, describe, expect, it, vi } from "vitest";
import { assertPublicUrl, guardedFetch, isPrivateAddress } from "./net-guard.js";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.MNEMO_ALLOW_PRIVATE_URLS;
});

describe("isPrivateAddress", () => {
  it("flags loopback, private, link-local, CGNAT and IPv6 local ranges", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:192.168.0.1",
    ])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["93.184.216.34", "1.1.1.1", "172.32.0.1", "2606:4700::1111"])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });
});

describe("assertPublicUrl", () => {
  const lookup = (map: Record<string, string[]>) => async (h: string) => map[h] ?? [];

  it("allows public hosts and refuses local ones (also via DNS)", async () => {
    await expect(
      assertPublicUrl("https://example.org/a", lookup({ "example.org": ["93.184.216.34"] })),
    ).resolves.toBeInstanceOf(URL);
    await expect(assertPublicUrl("http://192.168.1.1/admin")).rejects.toThrow(/local network/);
    await expect(
      assertPublicUrl("http://router.lan/", lookup({ "router.lan": ["192.168.1.1"] })),
    ).rejects.toThrow(/local network/);
    await expect(assertPublicUrl("http://localhost:4321/api")).rejects.toThrow();
    await expect(assertPublicUrl("file:///etc/passwd")).rejects.toThrow(/http and https/);
  });

  it("can be turned off for trusted intranets", async () => {
    process.env.MNEMO_ALLOW_PRIVATE_URLS = "1";
    await expect(assertPublicUrl("http://10.0.0.5/wiki")).resolves.toBeInstanceOf(URL);
  });
});

describe("guardedFetch", () => {
  it("checks every redirect hop", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.startsWith("https://example.org")
        ? new Response(null, { status: 302, headers: { location: "http://10.0.0.1/secret" } })
        : new Response("secret"),
    );
    vi.stubGlobal("fetch", fetchMock);
    const f = guardedFetch(async (h) => (h === "example.org" ? ["93.184.216.34"] : []));
    await expect(f("https://example.org/r")).rejects.toThrow(/local network/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
