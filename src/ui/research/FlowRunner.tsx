// A flow as it runs: the stages the Coordinator delegated, the gates waiting
// on the user, the Coordinator's own narration, and the tools it called itself.
//
// Stages come first and narration last, on purpose. What the user wants to
// know while a flow runs is which subagent is working and whether anything is
// waiting on them; the prose is what they read afterwards.

import React from "react";
import { AgentMarkdown } from "../agent/AgentMarkdown";
import type { Coverage } from "../../modules/research/coverage";
import type { CorpusEntry, FlowId, FlowRun, StageRun, VenueSweepRecord } from "../../modules/research/types";
import { isFailure, resolveVenue } from "../../modules/research/venueProgram";
import { sweepProgress } from "../../modules/research/venueSweep";
import { ApprovalGate } from "./ApprovalGate";
import { researchStrings } from "./researchStrings";
import { VenuePicker } from "./VenuePicker";
import { whenLabel } from "./when";

export interface FlowRunnerProps {
  flow: FlowId;
  run: FlowRun | null;
  isZh: boolean;
  /** False while there is no project, or no CLI to run it with. */
  canRun: boolean;
  argument: string;
  /** What window this flow would cover, for the two flows that read one. */
  coverage: Coverage | null;
  /** Every venue record of this project, for the sweep line. */
  venueSweeps: VenueSweepRecord[];
  /** This project's scored papers, to count what a venue has had scored. */
  corpus: CorpusEntry[];
  onArgument: (value: string) => void;
  onRun: () => void;
  onStop: () => void;
  onAnswerApproval: (id: string, allow: boolean) => void;
}

/** Flows that take something after the command. */
const FLOW_ARGUMENT: Partial<Record<FlowId, string>> = {
  // The chips above the box write this one; the placeholder says what shape
  // a typed answer takes, since the year is still the user's to give.
  "conference-sweep": "a conference and its year, like ICLR 2027",
  read: "item keys or titles, or leave empty for the newest digest",
  "related-work": "the section to write",
  experiment: "the idea's id",
};

/**
 * How long the window is, in the largest unit that does not lie. Minutes
 * matter here: "0 days" would read as a rounding error, and the whole point of
 * the line is that the user ran this twenty minutes ago.
 */
function windowLabel(ms: number, strings: ReturnType<typeof researchStrings>): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 90) {
    return strings.coverage.minutes(Math.max(1, minutes));
  }
  const hours = Math.round(ms / 3_600_000);
  if (hours < 48) {
    return strings.coverage.hours(hours);
  }
  return strings.coverage.days(Math.round(ms / 86_400_000));
}

/**
 * What the next run would look at, and a way to widen it.
 *
 * Nothing here blocks the run. A digest run started twenty minutes after the
 * last one is a perfectly correct run that will find nothing, and the failure
 * before this line existed was not the empty result -- it was that the window
 * never said how short the window was, so an honest "nothing new" looked like
 * a broken digest.
 */
function CoverageLine({
  coverage,
  argument,
  disabled,
  isZh,
  onArgument,
}: {
  coverage: Coverage;
  argument: string;
  disabled: boolean;
  isZh: boolean;
  onArgument: (value: string) => void;
}) {
  const strings = researchStrings(isZh);
  if (!coverage.lastRunAt) {
    return null;
  }
  return (
    <div className={coverage.short ? "pr-coverage pr-coverage--short" : "pr-coverage"}>
      <span className="pr-coverage-text">
        {strings.coverage.lastRun(whenLabel(coverage.lastRunAt))}
        {coverage.short && coverage.windowMs !== null
          ? ` ${strings.coverage.willCover(windowLabel(coverage.windowMs, strings))}`
          : ""}
      </span>
      {coverage.choices.length ? (
        <span className="pr-coverage-choices">
          <span className="pr-side-label">{strings.coverage.cover}</span>
          <button
            aria-pressed={argument === ""}
            className={argument === "" ? "pr-chip pr-chip--on" : "pr-chip"}
            disabled={disabled}
            onClick={() => onArgument("")}
            type="button"
          >
            {strings.coverage.sinceLast}
          </button>
          {coverage.choices.map((choice) => (
            <button
              aria-pressed={argument === choice.argument}
              className={argument === choice.argument ? "pr-chip pr-chip--on" : "pr-chip"}
              disabled={disabled}
              key={choice.days}
              onClick={() => onArgument(choice.argument)}
              type="button"
            >
              {strings.coverage.days(choice.days)}
            </button>
          ))}
        </span>
      ) : null}
    </div>
  );
}

/**
 * How far this project has got with the venue in the box.
 *
 * The numbers are not new -- the venue folder in All papers has carried them
 * since venue folders arrived -- but they were in the wrong place. The
 * decision they answer ("run it again? with which words?") is taken here, at
 * the Run button, and it was being taken with the answer three clicks away in
 * another tab, the word list hidden in a tooltip.
 *
 * Every word is listed, never a count with the rest folded away: the list is
 * the thing being read, and a word you cannot see is a word you will spend
 * again.
 */
function SweepSoFar({
  argument,
  venueSweeps,
  corpus,
  isZh,
}: {
  argument: string;
  venueSweeps: VenueSweepRecord[];
  corpus: CorpusEntry[];
  isZh: boolean;
}) {
  const strings = researchStrings(isZh);
  // Only once the text names a venue a sweep could actually read. Half a name
  // in a box that is being typed into is not a question anybody asked.
  const source = resolveVenue(argument);
  if (isFailure(source)) {
    return null;
  }
  const progress = sweepProgress(source.label, venueSweeps, corpus);
  return (
    <div className="pr-sweep-so-far">
      <span className="pr-sweep-line">
        <strong>{progress.venue}</strong>
        {" — "}
        {progress.sweeps === 0
          ? strings.sweepSoFar.never
          : progress.accepted > 0
            ? strings.sweepSoFar.scored(progress.scored, progress.accepted, progress.sweeps)
            : strings.sweepSoFar.scoredUnknown(progress.scored, progress.sweeps)}
      </span>
      {progress.words.length ? (
        <>
          <span className="pr-sweep-words">
            <span className="pr-side-label">{strings.sweepSoFar.words}</span>
            {progress.words.map((word) => (
              <span className="pr-chip pr-chip--spent" key={word.toLowerCase()}>
                {word}
              </span>
            ))}
          </span>
          <span className="pr-sweep-why">{strings.sweepSoFar.wordsWhy}</span>
        </>
      ) : null}
    </div>
  );
}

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
  coverage,
  venueSweeps,
  corpus,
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

      {coverage ? (
        <CoverageLine
          argument={argument}
          coverage={coverage}
          disabled={running}
          isZh={isZh}
          onArgument={onArgument}
        />
      ) : null}

      {flow === "conference-sweep" ? (
        <VenuePicker disabled={running} isZh={isZh} onChange={onArgument} value={argument} />
      ) : null}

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

      {flow === "conference-sweep" ? (
        <SweepSoFar argument={argument} corpus={corpus} isZh={isZh} venueSweeps={venueSweeps} />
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
