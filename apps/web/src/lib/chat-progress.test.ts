import { describe, expect, it } from "vitest";
import { agentProgress, toolChipState } from "./chat-progress";
import { isMnemoTool, viewFromLive } from "./chat-view";
import { MAX_ANIMATED_ITEMS, MOTION_DURATION, motionEntrance } from "./motion";
import { applyEvent, type LiveTurn } from "@/stores/chat-live";

const empty: LiveTurn = { turnId: "turn", parts: [], tools: {}, errors: [], running: true };
const progress = (turn: LiveTurn) => agentProgress(viewFromLive(turn));

describe("agent progress", () => {
  it("uses a generic label until the stream exposes real work", () => {
    expect(progress(empty)).toEqual({ label: "chat.working" });
    const text = applyEvent(empty, { type: "text", delta: "Hello" });
    expect(progress(text)).toEqual({ label: "chat.progress.reply" });
    const hidden = applyEvent(text, { type: "tool_call", id: "cli", name: "Read", input: {} });
    expect(progress(hidden)).toEqual({ label: "chat.working" });
    expect(progress({ ...hidden, running: false })).toBeNull();
    expect(isMnemoTool("mcp__external__create_example")).toBe(false);
    expect(isMnemoTool("plugin_timeline_create_ab0123456789")).toBe(true);
  });

  it("reports a source section number from a read call only while it is pending", () => {
    const read = applyEvent(empty, {
      type: "tool_call",
      id: "read",
      name: "get_source",
      input: { sourceId: "book", chunk: 2 },
    });
    expect(progress(read)).toEqual({
      label: "chat.progress.sourceSection",
      activeCallId: "read",
      vars: { n: 3 },
    });
    expect(
      progress(
        applyEvent(read, {
          type: "tool_result",
          id: "read",
          ok: true,
          summary: "Read source",
        }),
      ),
    ).toEqual({ label: "chat.working" });
    expect(
      progress(
        applyEvent(empty, {
          type: "tool_call",
          id: "invalid",
          name: "get_source",
          input: { sourceId: "book", chunk: "2" },
        }),
      ),
    ).toEqual({ label: "chat.progress.source", activeCallId: "invalid" });
  });

  it("prioritizes the newest pending tool and distinguishes validation from creation", () => {
    let turn = applyEvent(empty, {
      type: "tool_call",
      id: "one",
      name: "create_mindmap",
      input: {},
    });
    turn = applyEvent(turn, {
      type: "tool_call",
      id: "two",
      name: "create_deck",
      input: { validate_only: true },
    });
    expect(progress(turn)).toEqual({ label: "chat.progress.check", activeCallId: "two" });
    turn = applyEvent(turn, { type: "tool_result", id: "two", ok: false, summary: "Invalid card" });
    expect(progress(turn)).toEqual({ label: "chat.progress.branches", activeCallId: "one" });
  });

  it("does not leave interrupted historic calls marked as running", () => {
    const call = { id: "old", name: "create_deck" };
    expect(toolChipState(call, true)).toBe("pending");
    expect(toolChipState(call, false)).toBe("unfinished");
    expect(toolChipState({ ...call, ok: true }, false)).toBe("complete");
    expect(toolChipState({ ...call, ok: false }, true)).toBe("failed");
  });
});

describe("motion tokens", () => {
  it("uses only opacity for reduced motion and caps animated rows", () => {
    const reduced = motionEntrance(true);
    expect(reduced.initial).toEqual({ opacity: 0 });
    expect(reduced.animate).toEqual({ opacity: 1 });
    expect(reduced.transition.duration).toBe(MOTION_DURATION.fade);
    expect(motionEntrance(false).initial).toMatchObject({ y: 4, scale: 0.98 });
    expect(MAX_ANIMATED_ITEMS).toBe(30);
  });
});
