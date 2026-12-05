// The digest: what the Scout found since the last run, scored, with the two
// buttons that teach it.
//
// Keep and Not for me are the whole feedback loop. "Not for me" is written
// straight into the research state and becomes a negative example for the next
// recommendation call, so it costs the user one click and pays off every day
// after. "Keep" is a request to add the paper to the library, which is outside
// the research state, so it goes through the gate rather than happening here.

import React from "react";
import type { DigestEntry } from "../../modules/research/types";
import { researchStrings } from "./researchStrings";

export interface DigestViewProps {
  entries: DigestEntry[];
  isZh: boolean;
  onFeedback: (paperId: string, kept: boolean) => void;
  onOpen: (url: string) => void;
}

function percent(value: number): string {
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

export function DigestView({ entries, isZh, onFeedback, onOpen }: DigestViewProps) {
  const strings = researchStrings(isZh);
  if (!entries.length) {
    return (
      <section className="pr-digest">
        <h2 className="pr-section-title">{strings.digest.heading}</h2>
        <div className="pr-empty">{strings.digest.empty}</div>
      </section>
    );
  }
  return (
    <section className="pr-digest">
      <h2 className="pr-section-title">{strings.digest.heading}</h2>
      <ol className="pr-digest-list">
        {entries.map(({ candidate, paper, kept }) => (
          <li className={kept === false ? "pr-paper pr-paper--dropped" : "pr-paper"} key={candidate.id}>
            <div className="pr-paper-head">
              <span className="pr-paper-score" title={strings.digest.score}>
                {percent(candidate.score)}
              </span>
              <div className="pr-paper-main">
                <h3 className="pr-paper-title">{paper.title}</h3>
                <div className="pr-paper-meta">
                  {[
                    paper.authors.slice(0, 3).join(", ") +
                      (paper.authors.length > 3 ? " et al." : ""),
                    paper.year ? String(paper.year) : "",
                    candidate.label || paper.venue,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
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
                  <button
                    className="pr-button"
                    onClick={() => onFeedback(paper.id, false)}
                    type="button"
                  >
                    {strings.digest.drop}
                  </button>
                </>
              ) : (
                <span className="pr-paper-verdict">
                  {kept ? strings.digest.kept : strings.digest.dropped}
                </span>
              )}
              {paper.url ? (
                <button className="pr-link" onClick={() => onOpen(paper.url)} type="button">
                  {strings.digest.openSource}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
