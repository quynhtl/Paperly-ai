// The gate. Everything the Coordinator wants to do outside the research state
// stops here until the user answers.
//
// The card is the same bargain as the chat's note card: the tool call on the
// other side is blocked, so the wording has to say what will happen, not what
// might. A declined card is a final answer -- the Coordinator is told so, and
// told not to try again with different wording.

import React from "react";
import { AgentMarkdown } from "../agent/AgentMarkdown";
import type { ApprovalRequest } from "../../modules/research/types";
import { researchStrings } from "./researchStrings";

export interface ApprovalGateProps {
  approval: ApprovalRequest;
  isZh: boolean;
  onAnswer: (id: string, allow: boolean) => void;
}

export function ApprovalGate({ approval, isZh, onAnswer }: ApprovalGateProps) {
  const strings = researchStrings(isZh);
  const pending = approval.status === "pending";
  const statusText = {
    pending: strings.approval.pending,
    allowed: strings.approval.allowed,
    denied: strings.approval.denied,
    expired: strings.approval.expired,
    queued: strings.approval.queued,
  }[approval.status];

  return (
    <article
      aria-live={pending ? "polite" : undefined}
      className={pending ? "pr-gate pr-gate--pending" : "pr-gate"}
    >
      <header className="pr-gate-head">
        <span className="pr-gate-kind">{strings.approval.kinds[approval.kind]}</span>
        <span className="pr-gate-status">{statusText}</span>
      </header>
      <h3 className="pr-gate-title">{approval.title}</h3>
      {approval.detail ? (
        <div className="pr-gate-detail">
          <AgentMarkdown
            copiedLabel={strings.digest.kept}
            copyLabel={strings.digest.why}
            text={approval.detail}
          />
        </div>
      ) : null}
      {pending ? (
        <div className="pr-gate-actions">
          <button
            className="pr-button pr-button--primary"
            onClick={() => onAnswer(approval.id, true)}
            type="button"
          >
            {strings.approval.allow}
          </button>
          <button className="pr-button" onClick={() => onAnswer(approval.id, false)} type="button">
            {strings.approval.deny}
          </button>
        </div>
      ) : null}
    </article>
  );
}

export interface ApprovalQueueProps {
  approvals: ApprovalRequest[];
  isZh: boolean;
  onAnswer: (id: string, allow: boolean) => void;
}

/**
 * What an unattended run left behind. A scheduled flow has nobody to ask, so
 * it queues what it wanted and the studio asks on the user's next visit.
 */
export function ApprovalQueue({ approvals, isZh, onAnswer }: ApprovalQueueProps) {
  if (!approvals.length) {
    return null;
  }
  const strings = researchStrings(isZh);
  return (
    <section className="pr-queue">
      <h2 className="pr-section-title">{strings.approval.queuedHeading}</h2>
      {approvals.map((approval) => (
        <ApprovalGate
          approval={approval}
          isZh={isZh}
          key={approval.id}
          onAnswer={onAnswer}
        />
      ))}
    </section>
  );
}
