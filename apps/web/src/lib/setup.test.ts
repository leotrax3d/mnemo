import type { ProviderStatus } from "@mnemo/core";
import { describe, expect, it } from "vitest";
import { nextStep, phoneUrl, recommendProvider, setupProgress } from "./setup";

const p = (over: Partial<ProviderStatus>): ProviderStatus =>
  ({
    id: "ollama",
    label: "x",
    kind: "local",
    available: false,
    models: [],
    setup: [],
    capabilities: { vision: false, tools: true, resume: false },
    checkedAt: "",
    ...over,
  }) as ProviderStatus;

describe("setup wizard helpers", () => {
  it("moves between steps within bounds", () => {
    expect(nextStep("welcome", -1)).toBe("welcome");
    expect(nextStep("welcome", 1)).toBe("data");
    expect(nextStep("done", 1)).toBe("done");
    expect(setupProgress("welcome")).toBe(0);
    expect(setupProgress("done")).toBe(100);
  });

  it("recommends the most capable ready agent", () => {
    expect(recommendProvider([p({ id: "ollama", available: true })])).toBe("ollama");
    expect(
      recommendProvider([
        p({ id: "ollama", available: true }),
        p({ id: "claude-code", kind: "cli", available: true }),
      ]),
    ).toBe("claude-code");
    // API providers need a key.
    expect(
      recommendProvider([
        p({ id: "anthropic-api", kind: "api-key", available: true, hasKey: false }),
      ]),
    ).toBeNull();
  });

  it("only uses HTTPS addresses for the phone QR code", () => {
    expect(phoneUrl(["http://192.168.1.4:4321", "https://mnemo.example.com"])).toBe(
      "https://mnemo.example.com",
    );
    expect(phoneUrl(["http://192.168.1.4:4321"])).toBeNull();
    expect(phoneUrl([])).toBeNull();
  });
});
