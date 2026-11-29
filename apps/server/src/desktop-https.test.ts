import path from "node:path";
import { describe, expect, it } from "vitest";
import { desktopHttpsConfig, desktopHttpsPorts } from "./desktop-https.js";

describe("managed desktop HTTPS", () => {
  it("keeps the backend and proxy loopback-only and excludes automatic trust or HTTP redirects", () => {
    const ports = desktopHttpsPorts(undefined, false, undefined, undefined);
    expect(ports).toEqual({ backend: 4321, frontend: 7443 });
    const storage = path.resolve("test-mnemo-local-https");
    const config = desktopHttpsConfig(
      storage,
      "Mnemo Desktop HTTPS test",
      ports.backend,
      ports.frontend,
    );
    expect(config.admin.disabled).toBe(true);
    expect(config.storage.root).toBe(storage);
    expect(config.apps.pki.certificate_authorities.local.install_trust).toBe(false);
    expect(config.apps.tls.automation.policies).toEqual([
      { subjects: ["127.0.0.1"], issuers: [{ module: "internal" }] },
    ]);
    const proxy = config.apps.http.servers.desktop;
    expect(proxy.listen).toEqual(["127.0.0.1:7443"]);
    expect(proxy.automatic_https.disable_redirects).toBe(true);
    expect(proxy.routes).toEqual([
      {
        match: [{ host: ["127.0.0.1"] }],
        handle: [{ handler: "reverse_proxy", upstreams: [{ dial: "127.0.0.1:4321" }] }],
      },
    ]);
  });

  it("rejects remote binds, saved LAN mode, and invalid or conflicting ports", () => {
    expect(() => desktopHttpsPorts("0.0.0.0", false, undefined, undefined)).toThrow(
      "this computer only",
    );
    expect(() => desktopHttpsPorts("127.0.0.1", true, undefined, undefined)).toThrow(
      "existing LAN listener",
    );
    expect(() => desktopHttpsPorts(undefined, false, "7443", "7443")).toThrow("distinct");
    expect(() => desktopHttpsPorts(undefined, false, undefined, "66000")).toThrow("valid ports");
    expect(desktopHttpsPorts("localhost", false, "4322", "7444")).toEqual({
      backend: 4322,
      frontend: 7444,
    });
  });
});
