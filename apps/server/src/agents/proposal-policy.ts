import type { OperationRecord } from "../storage/operation-log.js";

export const DEFAULT_PROPOSAL_THRESHOLD = 10;

interface ChangeImpact {
  author: OperationRecord["author"];
  /** Count distinct affected items, including additions. */
  itemCount: number;
  includesDeletion: boolean;
  touchesUserAuthoredContent: boolean;
  /** Set only from a trusted user request that covers the deletion through Mnemo tools. */
  userRequestedDeletion?: boolean;
}

interface ProposalPolicyOptions {
  autoApprove?: boolean;
  itemThreshold?: number;
}

type ReviewReason = "deletion" | "item-threshold-exceeded" | "user-authored-content";
type ProposalDecision =
  | { action: "review"; reasons: ReviewReason[] }
  | { action: "apply"; reason: "user-edit" | "within-policy" | "requested-deletion" };

/** Evaluate the impact of a validated change before any mutation is applied. */
export function decideProposal(
  change: ChangeImpact,
  options: ProposalPolicyOptions = {},
): ProposalDecision {
  if (change.author === "user") return { action: "apply", reason: "user-edit" };

  const threshold = options.itemThreshold ?? DEFAULT_PROPOSAL_THRESHOLD;
  if (!Number.isSafeInteger(threshold) || threshold < 0) {
    throw new RangeError("The proposal threshold must be a nonnegative integer.");
  }
  if (!Number.isSafeInteger(change.itemCount) || change.itemCount < 0) {
    throw new RangeError("The affected item count must be a nonnegative integer.");
  }

  const approvedDeletion =
    change.includesDeletion &&
    options.autoApprove === true &&
    change.userRequestedDeletion === true;
  const reasons: ReviewReason[] = [];
  if (change.includesDeletion && !approvedDeletion) reasons.push("deletion");
  if (change.itemCount > threshold) reasons.push("item-threshold-exceeded");
  if (change.touchesUserAuthoredContent) reasons.push("user-authored-content");

  if (reasons.length > 0) return { action: "review", reasons };
  return { action: "apply", reason: approvedDeletion ? "requested-deletion" : "within-policy" };
}
