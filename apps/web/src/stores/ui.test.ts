import { describe, expect, it } from "vitest";
import { useUiStore } from "./ui";

describe("useUiStore", () => {
  it("toggles the sidebar", () => {
    const before = useUiStore.getState().sidebarCollapsed;
    useUiStore.getState().toggleSidebar();
    expect(useUiStore.getState().sidebarCollapsed).toBe(!before);
  });

  it("switches the mobile tab", () => {
    useUiStore.getState().setMobileTab("stats");
    expect(useUiStore.getState().mobileTab).toBe("stats");
  });
});
