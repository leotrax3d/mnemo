import { describe, expect, it } from "vitest";
import { decideProposal } from "./proposal-policy.js";

const agentEdit = {
  author: "agent",
  itemCount: 1,
  includesDeletion: false,
  touchesUserAuthoredContent: false,
} as const;

describe("decideProposal", () => {
  it("lets users apply their own changes without generating a proposal", () => {
    expect(
      decideProposal({
        author: "user",
        itemCount: 11,
        includesDeletion: true,
        touchesUserAuthoredContent: true,
      }),
    ).toEqual({ action: "apply", reason: "user-edit" });
  });

  it("allows edits through the default threshold of ten items", () => {
    expect(decideProposal({ ...agentEdit, itemCount: 10 })).toEqual({
      action: "apply",
      reason: "within-policy",
    });
    expect(decideProposal({ ...agentEdit, itemCount: 11 })).toEqual({
      action: "review",
      reasons: ["item-threshold-exceeded"],
    });
  });

  it("uses the configured threshold, including zero", () => {
    expect(decideProposal(agentEdit, { itemThreshold: 0 })).toEqual({
      action: "review",
      reasons: ["item-threshold-exceeded"],
    });
    expect(decideProposal({ ...agentEdit, itemCount: 11 }, { itemThreshold: 11 })).toEqual({
      action: "apply",
      reason: "within-policy",
    });
  });

  it("reports each applicable reason for review", () => {
    expect(
      decideProposal({
        ...agentEdit,
        itemCount: 11,
        includesDeletion: true,
        touchesUserAuthoredContent: true,
      }),
    ).toEqual({
      action: "review",
      reasons: ["deletion", "item-threshold-exceeded", "user-authored-content"],
    });
  });

  it("requires both an explicit user request and auto-approve for deletions", () => {
    const deletion = { ...agentEdit, includesDeletion: true };
    const requested = { ...deletion, userRequestedDeletion: true };

    expect(decideProposal(requested)).toEqual({ action: "review", reasons: ["deletion"] });
    expect(decideProposal(deletion, { autoApprove: true })).toEqual({
      action: "review",
      reasons: ["deletion"],
    });
    expect(decideProposal(requested, { autoApprove: true })).toEqual({
      action: "apply",
      reason: "requested-deletion",
    });
  });

  it("still reviews an approved deletion when other review reasons apply", () => {
    expect(
      decideProposal(
        {
          ...agentEdit,
          itemCount: 11,
          includesDeletion: true,
          userRequestedDeletion: true,
          touchesUserAuthoredContent: true,
        },
        { autoApprove: true },
      ),
    ).toEqual({ action: "review", reasons: ["item-threshold-exceeded", "user-authored-content"] });
  });

  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid counts and thresholds (%s)",
    (value) => {
      expect(() => decideProposal({ ...agentEdit, itemCount: value })).toThrow(RangeError);
      expect(() => decideProposal(agentEdit, { itemThreshold: value })).toThrow(RangeError);
    },
  );
});
