// The digest: what a flow's newest run scored, with the two buttons that teach
// it.
//
// Keep and Not for me are the whole feedback loop. "Not for me" is written
// straight into the research state and becomes a negative example for the next
// recommendation call, so it costs the user one click and pays off every day
// after. "Keep" is also recorded there; adding the paper to the Paperly library
// is a separate, approved step (docs/RESEARCH-STUDIO.md, "Keep").
//
// The list is always one run. That is the design -- a digest answers "what is
// new since the last one" -- but it means the heading has to say *which* run,
// because a list with no date on it reads as "the current state of things" and
// is then quietly wrong the moment another run happens.

import React from "react";
import { paperMeta } from "../../modules/research/paperMeta";
import { marksKept, rowLibraryState } from "../../modules/research/libraryRow";
import type {
  CorpusEntry,
  DigestEntry,
  FilingReport,
  ScoringRun,
} from "../../modules/research/types";
import { AgentMarkdown } from "../agent/AgentMarkdown";
import { researchStrings } from "./researchStrings";
import { whenLabel } from "./when";

/**
 * What came of the last filing, wherever it was started from.
 *
 * Shared by both views rather than living in All papers, because the button
 * now exists on a digest row too and a filing that fails there has to say so.
 * A row that quietly goes back to offering the button, after the user pressed
 * it and watched it work, reads as a click that did nothing.
 */
export function FilingBanner({
  report,
  isZh,
  onDismiss,
}: {
  report: FilingReport | null;
  isZh: boolean;
  onDismiss: () => void;
}) {
  const strings = researchStrings(isZh);
  if (!report) {
    return null;
  }
  return (
    <div className="pr-banner pr-banner--ok pr-corpus-filed">
      <div>{strings.library.filed(report.created, report.existing, report.collectionPath)}</div>
      {report.failures.length ? (
        <div className="pr-banner-help">{strings.library.failed(report.failures)}</div>
      ) : null}
      <button className="pr-button" onClick={onDismiss} type="button">
        {strings.library.dismiss}
      </button>
    </div>
  );
}

/** What a row needs to know about filing, and how to start one. */
export interface RowFiling {
  /** "Research Studio / Agent gaps", named in the card before anything runs. */
  collectionPath: string;
  /** The row whose filing is in flight, or null. */
  paperId: string | null;
  /** True while any filing runs: one at a time, so every other row waits. */
  busy: boolean;
  /** What came of the last one, for the banner above the list. */
  report: FilingReport | null;
  onFile: (paperId: string) => void;
  onDismissReport: () => void;
}

export interface DigestViewProps {
  entries: DigestEntry[];
  /** Which flow's digest this is, so an empty one can name what to run. */
  flowName: string;
  /** This flow's newest recorded run, or null when it has never run here. */
  run: ScoringRun | null;
  isZh: boolean;
  onFeedback: (paperId: string, kept: boolean) => void;
  onUndo: (paperId: string) => void;
  onOpen: (url: string) => void;
  /**
   * Filing from a digest row, so a paper can go in without first being found
   * again in All papers. Absent, the rows show no button.
   */
  filing?: RowFiling;
}

export function percent(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}`;
}

function Bar({ label, value }: { label: string; value: number }) {
  return (
    <div className="pr-bar">
      <span className="pr-bar-label">{label}</span>
      <span className="pr-bar-track">
        <span className="pr-bar-fill" style={{ width: `${percent(value)}%` }} />
      </span>
      <span className="pr-bar-value">{percent(value)}</span>
    </div>
  );
}

/** One paper, scored: shared by the digest and the All papers view. */
export function PaperCard({
  entry,
  isZh,
  note,
  onFeedback,
  onUndo,
  onOpen,
  filing,
}: {
  entry: DigestEntry | CorpusEntry;
  isZh: boolean;
  /** An extra line of provenance, for the view that spans runs. */
  note?: string;
  onFeedback: (paperId: string, kept: boolean) => void;
  onUndo: (paperId: string) => void;
  onOpen: (url: string) => void;
  /** Absent in a view that cannot file, which keeps the button out of it. */
  filing?: RowFiling;
}) {
  const strings = researchStrings(isZh);
  const { candidate, paper, kept } = entry;
  const [asking, setAsking] = React.useState(false);
  const library = filing ? rowLibraryState(entry, filing.paperId) : "none";
  // The card is about a paper, and the answer to "is this paper filed" can
  // change under it -- the user may have pressed the batch button, or filed it
  // from another row, or the library watcher may have seen it arrive. When it
  // does, the question the card is asking no longer exists.
  React.useEffect(() => {
    if (library !== "offer") {
      setAsking(false);
    }
  }, [library]);
  return (
    <li className={kept === false ? "pr-paper pr-paper--dropped" : "pr-paper"}>
      <div className="pr-paper-head">
        <span className="pr-paper-score" title={strings.digest.score}>
          {percent(candidate.score)}
        </span>
        <div className="pr-paper-main">
          <h3 className="pr-paper-title">{paper.title}</h3>
          <div className="pr-paper-meta">{paperMeta(paper, candidate)}</div>
          {note ? <div className="pr-paper-note">{note}</div> : null}
        </div>
      </div>

      {candidate.reason ? (
        <p className="pr-paper-why">
          <span className="pr-side-label">{strings.digest.why}</span> {candidate.reason}
        </p>
      ) : null}

      <div className="pr-paper-bars">
        <Bar label={strings.digest.relevance} value={candidate.relevance} />
        <Bar label={strings.digest.quality} value={candidate.quality} />
        <Bar label={strings.digest.signal} value={candidate.signal} />
      </div>

      <div className="pr-paper-actions">
        {kept === null ? (
          <>
            <button
              className="pr-button pr-button--primary"
              onClick={() => onFeedback(paper.id, true)}
              type="button"
            >
              {strings.digest.keep}
            </button>
            <button className="pr-button" onClick={() => onFeedback(paper.id, false)} type="button">
              {strings.digest.drop}
            </button>
          </>
        ) : (
          <>
            <span className="pr-paper-verdict">
              {kept ? strings.digest.kept : strings.digest.dropped}
            </span>
            {/* The verdict used to be a one-way door: a keep the user thought
                better of stayed a positive example for ever. Undo returns the
                row to undecided rather than flipping it to the other verdict,
                because "I was wrong to keep this" and "this is not for me" are
                different answers and only one of them trains the next
                recommendation. */}
            <button
              className="pr-link"
              onClick={() => onUndo(paper.id)}
              title={paper.addedToLibrary ? strings.digest.undoKeepsLibrary : undefined}
              type="button"
            >
              {strings.digest.undo}
            </button>
          </>
        )}
        {/* The marker and the button are the same fact seen from two sides,
            so exactly one of them is drawn -- never both, and never neither
            for a paper the user could file. `rowLibraryState` is what decides,
            and it is tested on its own. */}
        {library === "filed" ? (
          <span className="pr-paper-filed">{strings.digest.inLibrary}</span>
        ) : null}
        {library === "offer" || library === "busy" ? (
          <button
            className="pr-button pr-button--quiet"
            // Every row waits while any filing runs: two writes at once would
            // race for the same collection, and the service refuses the second
            // anyway. Better to say so than to look like a click that did
            // nothing.
            disabled={filing?.busy || asking}
            onClick={() => setAsking(true)}
            title={filing?.collectionPath}
            type="button"
          >
            {library === "busy" ? strings.library.busy : strings.library.addOne}
          </button>
        ) : null}
        {paper.url ? (
          <button className="pr-link" onClick={() => onOpen(paper.url)} type="button">
            {strings.digest.openSource}
          </button>
        ) : null}
      </div>

      {/* Below the row it belongs to, not at the top of the list: the user
          pressed a button on this paper, and a card that appears somewhere
          off-screen is a card they did not see. */}
      {asking && filing ? (
        <article aria-live="polite" className="pr-gate pr-gate--pending pr-paper-gate">
          <h3 className="pr-gate-title">{strings.library.confirmOneTitle(paper.title)}</h3>
          <div className="pr-gate-detail">
            <AgentMarkdown
              copiedLabel={strings.digest.kept}
              copyLabel={strings.digest.why}
              text={
                strings.library.confirmBody(filing.collectionPath) +
                (marksKept(entry) ? strings.library.alsoKeeps : "")
              }
            />
          </div>
          <div className="pr-gate-actions">
            <button
              className="pr-button pr-button--primary"
              disabled={filing.busy}
              onClick={() => {
                // Closed here rather than when the filing answers: the row
                // itself then shows what is happening, and a card hanging
                // around over a row that already says "Adding…" is two
                // statements of one thing.
                setAsking(false);
                filing.onFile(paper.id);
              }}
              type="button"
            >
              {strings.library.confirmAdd}
            </button>
            <button
              className="pr-button"
              disabled={filing.busy}
              onClick={() => setAsking(false)}
              type="button"
            >
              {strings.library.cancel}
            </button>
          </div>
        </article>
      ) : null}
    </li>
  );
}

export function DigestView({
  entries,
  flowName,
  run,
  isZh,
  onFeedback,
  onUndo,
  onOpen,
  filing,
}: DigestViewProps) {
  const strings = researchStrings(isZh);
  if (!entries.length) {
    return (
      <section className="pr-digest">
        <h2 className="pr-section-title">{strings.digest.heading}</h2>
        <div className="pr-empty">
          {/* A run that finished and scored nothing is an answer. Before this
              the pane said "nothing scored yet", which is what it also said
              when the flow had never run, and the two are not the same. */}
          {run && run.status === "done"
            ? strings.digest.ranEmpty(flowName, whenLabel(run.runAt))
            : strings.digest.empty(flowName)}
        </div>
      </section>
    );
  }
  // The rows' own run, not the newest recorded one. When the last run failed,
  // the newest mark is that failure and these rows are the run before it; a
  // heading taking its time from the mark would date them to a run that did not
  // write them.
  const runAt = entries[0].candidate.runAt;
  return (
    <section className="pr-digest">
      <div className="pr-digest-head">
        <h2 className="pr-section-title">{strings.digest.heading}</h2>
        <span className="pr-digest-run">{strings.digest.ran(whenLabel(runAt), entries.length)}</span>
      </div>
      {filing ? (
        <FilingBanner
          isZh={isZh}
          onDismiss={filing.onDismissReport}
          report={filing.report}
        />
      ) : null}
      <ol className="pr-digest-list">
        {entries.map((entry) => (
          <PaperCard
            entry={entry}
            filing={filing}
            isZh={isZh}
            key={entry.candidate.id}
            onFeedback={onFeedback}
            onOpen={onOpen}
            onUndo={onUndo}
          />
        ))}
      </ol>
    </section>
  );
}
