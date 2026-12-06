// A flow as it runs: the stages the Coordinator delegated, the gates waiting
// on the user, the Coordinator's own narration, and the tools it called itself.
//
// Stages come first and narration last, on purpose. What the user wants to
// know while a flow runs is which subagent is working and whether anything is
// waiting on them; the prose is what they read afterwards.

import React from "react";
import { AgentMarkdown } from "../agent/AgentMarkdown";
import type { FlowId, FlowRun, StageRun } from "../../modules/research/types";
import { ApprovalGate } from "./ApprovalGate";
import { researchStrings } from "./researchStrings";

export interface FlowRunnerProps {
  flow: FlowId;
  run: FlowRun | null;
  isZh: boolean;
  /** False while there is no project, or no CLI to run it with. */
  canRun: boolean;
  argument: string;
  onArgument: (value: string) => void;
  onRun: () => void;
  onStop: () => void;
  onAnswerApproval: (id: string, allow: boolean) => void;
}

/** Flows that take something after the command. */
const FLOW_ARGUMENT: Partial<Record<FlowId, string>> = {
  "conference-sweep": "ICLR 2027",
  "related-work": "the section to write",
  experiment: "the idea's id",
};

function duration(stage: StageRun): string {
  const end = stage.endedAt ?? Date.now();
  const seconds = Math.max(0, (end - stage.startedAt) / 1000);
  return seconds < 10 ? `${seconds.toFixed(1)} s` : `${Math.round(seconds)} s`;
}

function StageCard({ stage, isZh }: { stage: StageRun; isZh: boolean }) {
  const strings = researchStrings(isZh);
  const label = {
    running: strings.stageRunning,
    done: strings.stageDone,
    failed: strings.stageFailed,
    stopped: strings.stopped,
  }[stage.status];
  return (
    <li className={`pr-stage pr-stage--${stage.status}`}>
      <div className="pr-stage-head">
        <span className="pr-stage-agent">{stage.agent}</span>
        <span className="pr-stage-state">{label}</span>
        <span className="pr-stage-time">{duration(stage)}</span>
      </div>
      {stage.description ? <div className="pr-stage-what">{stage.description}</div> : null}
      {stage.summary ? <div className="pr-stage-summary">{stage.summary}</div> : null}
      {stage.tokens ? (
        <div className="pr-stage-meta">
          {stage.tokens.toLocaleString()} tokens
          {stage.toolCalls ? ` · ${stage.toolCalls} tools` : ""}
        </div>
      ) : null}
    </li>
  );
}

export function FlowRunner({
  flow,
  run,
  isZh,
  canRun,
  argument,
  onArgument,
  onRun,
  onStop,
  onAnswerApproval,
}: FlowRunnerProps) {
  const strings = researchStrings(isZh);
  const running = run?.status === "running";
  const placeholder = FLOW_ARGUMENT[flow];
  const pending = (run?.approvals || []).filter((approval) => approval.status === "pending");
  const answered = (run?.approvals || []).filter((approval) => approval.status !== "pending");

  return (
    <section className="pr-run">
      <header className="pr-run-head">
        <div className="pr-run-head-main">
          <h2 className="pr-run-title">{strings.flows[flow]}</h2>
          <p className="pr-run-hint">{strings.flowHints[flow]}</p>
        </div>
        {running ? (
          <button className="pr-button" onClick={onStop} type="button">
            {strings.stop}
          </button>
        ) : (
          <button
            className="pr-button pr-button--primary"
            disabled={!canRun}
            onClick={onRun}
            type="button"
          >
            {strings.run}
          </button>
        )}
      </header>

      {placeholder ? (
        <input
          aria-label={strings.flows[flow]}
          className="pr-argument"
          disabled={running}
          // onInput, not onChange: see the note at the top of ProjectPicker.
          onInput={(event) => onArgument((event.target as HTMLInputElement).value)}
          placeholder={placeholder}
          value={argument}
        />
      ) : null}

      {!run ? (
        <div className="pr-empty">
          <strong>{strings.emptyRunTitle}</strong>
          <p>{strings.emptyRunBody}</p>
        </div>
      ) : null}

      {pending.length ? (
        <div className="pr-gates">
          <h3 className="pr-section-title">{strings.approval.heading}</h3>
          {pending.map((approval) => (
            <ApprovalGate
              approval={approval}
              isZh={isZh}
              key={approval.id}
              onAnswer={onAnswerApproval}
            />
          ))}
        </div>
      ) : null}

      {run?.stages.length ? (
        <div className="pr-stages">
          <h3 className="pr-section-title">{strings.stages}</h3>
          <ol className="pr-stage-list">
            {run.stages.map((stage) => (
              <StageCard isZh={isZh} key={stage.id} stage={stage} />
            ))}
          </ol>
        </div>
      ) : null}

      {run?.notices.length ? (
        <ul className="pr-notices">
          {run.notices.map((notice, index) => (
            <li key={`${index}-${notice.slice(0, 24)}`}>{notice}</li>
          ))}
        </ul>
      ) : null}

      {run?.error ? (
        <div className="pr-banner pr-banner--error">{run.error.message}</div>
      ) : null}

      {run?.text ? (
        <div className="pr-narration">
          <h3 className="pr-section-title">{strings.coordinator}</h3>
          <AgentMarkdown
            copiedLabel={strings.digest.kept}
            copyLabel={strings.digest.why}
            text={run.text}
          />
        </div>
      ) : null}

      {run && run.status !== "running" ? (
        <footer className="pr-run-foot">
          {run.status === "done" ? strings.done : run.status === "stopped" ? strings.stopped : ""}
          {run.tokens
            ? ` · ${(run.tokens.input + run.tokens.output).toLocaleString()} tokens`
            : ""}
          {answered.length ? ` · ${answered.length}/${run.approvals.length}` : ""}
        </footer>
      ) : null}
    </section>
  );
}
