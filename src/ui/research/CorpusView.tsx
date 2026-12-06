// Every paper the project has scored, in one list that no run replaces.
//
// Why this exists. A digest is one run on purpose: it answers "what is new
// since the last one", and the next run answers it again. That makes it the
// wrong place to find a paper a second time -- and when Paperly started
// recording which flow wrote each row, every row written before that belonged
// to no flow, so a project's whole history left the window at once. The rows
// were never lost; there was simply nowhere to show them.
//
// So this view is deliberately the digest's opposite: no run, no flow, one row
// per paper, newest scoring first, and the user's own verdict as the filter.
// It is where "the papers I kept" live until they are in the library.

import React from "react";
import { AgentMarkdown } from "../agent/AgentMarkdown";
import { LIBRARY_PARENT, papersToFile } from "../../modules/research/libraryPlan";
import type { CorpusEntry, FilingReport } from "../../modules/research/types";
import { PaperCard } from "./DigestView";
import { researchStrings } from "./researchStrings";
import { whenLabel } from "./when";

export interface CorpusViewProps {
  entries: CorpusEntry[];
  flowNames: Record<string, string>;
  /** The project's name, which is also the collection the papers go in. */
  projectName: string;
  filing: { busy: boolean; report: FilingReport | null };
  isZh: boolean;
  onFeedback: (paperId: string, kept: boolean) => void;
  onUndo: (paperId: string) => void;
  onFile: () => void;
  onDismissFiling: () => void;
  onOpen: (url: string) => void;
}

type Filter = "all" | "kept" | "dropped" | "unjudged";

const FILTERS: Filter[] = ["all", "kept", "dropped", "unjudged"];

function matches(entry: CorpusEntry, filter: Filter): boolean {
  switch (filter) {
    case "kept":
      return entry.kept === true;
    case "dropped":
      return entry.kept === false;
    case "unjudged":
      return entry.kept === null;
    default:
      return true;
  }
}

/**
 * The one card this surface shows on its own account.
 *
 * Adding to the library is the only thing here that writes outside Paperly's
 * own state, so it is asked once, for the whole batch, with the papers named
 * above it and the collection named in it -- not a card per paper, which is
 * the same decision asked seven times, and not a silent write on the Keep
 * click, which would be a library edit nobody agreed to.
 */
function FilingCard({
  count,
  path,
  busy,
  isZh,
  onConfirm,
  onCancel,
}: {
  count: number;
  path: string;
  busy: boolean;
  isZh: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const strings = researchStrings(isZh);
  return (
    <article aria-live="polite" className="pr-gate pr-gate--pending">
      <h3 className="pr-gate-title">{strings.library.confirmTitle(count)}</h3>
      <div className="pr-gate-detail">
        <AgentMarkdown
          copiedLabel={strings.digest.kept}
          copyLabel={strings.digest.why}
          text={strings.library.confirmBody(path)}
        />
      </div>
      <div className="pr-gate-actions">
        <button
          className="pr-button pr-button--primary"
          disabled={busy}
          onClick={onConfirm}
          type="button"
        >
          {busy ? strings.library.busy : strings.library.confirmAdd}
        </button>
        <button className="pr-button" disabled={busy} onClick={onCancel} type="button">
          {strings.library.cancel}
        </button>
      </div>
    </article>
  );
}

export function CorpusView({
  entries,
  flowNames,
  projectName,
  filing,
  isZh,
  onFeedback,
  onUndo,
  onFile,
  onDismissFiling,
  onOpen,
}: CorpusViewProps) {
  const strings = researchStrings(isZh);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [asking, setAsking] = React.useState(false);
  const kept = entries.filter((entry) => entry.kept === true).length;
  const shown = entries.filter((entry) => matches(entry, filter));
  const waiting = papersToFile(entries);
  const path = `${LIBRARY_PARENT} / ${projectName}`;
  // The card closes itself once the filing it asked about has an answer.
  React.useEffect(() => {
    if (filing.report) {
      setAsking(false);
    }
  }, [filing.report]);

  return (
    <section className="pr-digest">
      <div className="pr-digest-head">
        <h2 className="pr-section-title">{strings.corpus.heading}</h2>
        <span className="pr-digest-run">{strings.corpus.count(entries.length, kept)}</span>
      </div>

      <div className="pr-filters">
        {FILTERS.map((name) => (
          <button
            aria-pressed={name === filter}
            className={name === filter ? "pr-filter pr-filter--on" : "pr-filter"}
            key={name}
            onClick={() => setFilter(name)}
            type="button"
          >
            {strings.corpus.filters[name]}
          </button>
        ))}
      </div>

      {waiting.length && !asking && !filing.report ? (
        <div className="pr-corpus-file">
          <button className="pr-button pr-button--primary" onClick={() => setAsking(true)} type="button">
            {strings.library.add(waiting.length)}
          </button>
        </div>
      ) : null}

      {asking ? (
        <FilingCard
          busy={filing.busy}
          count={waiting.length}
          isZh={isZh}
          onCancel={() => setAsking(false)}
          onConfirm={onFile}
          path={path}
        />
      ) : null}

      {filing.report ? (
        <div className="pr-banner pr-banner--ok pr-corpus-filed">
          <div>
            {strings.library.filed(
              filing.report.created,
              filing.report.existing,
              filing.report.collectionPath,
            )}
          </div>
          {filing.report.failures.length ? (
            <div className="pr-banner-help">{strings.library.failed(filing.report.failures)}</div>
          ) : null}
          <button className="pr-button" onClick={onDismissFiling} type="button">
            {strings.library.dismiss}
          </button>
        </div>
      ) : null}

      {!shown.length ? (
        <div className="pr-empty">{strings.corpus.empty}</div>
      ) : (
        <ol className="pr-digest-list">
          {shown.map((entry) => (
            <PaperCard
              entry={entry}
              isZh={isZh}
              key={entry.candidate.id}
              // Where the row came from. A row whose flow is empty says so
              // rather than being filed under a guess.
              note={[
                whenLabel(entry.candidate.runAt),
                flowNames[entry.candidate.flow] || strings.corpus.beforeFlows,
                entry.times > 1 ? strings.corpus.times(entry.times) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
              onFeedback={onFeedback}
              onOpen={onOpen}
              onUndo={onUndo}
            />
          ))}
        </ol>
      )}
    </section>
  );
}
