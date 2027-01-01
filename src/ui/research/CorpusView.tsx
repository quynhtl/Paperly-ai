// Every paper every project has scored, in folders that no run replaces.
//
// Why this exists. A digest is one run on purpose: it answers "what is new
// since the last one", and the next run answers it again. That makes it the
// wrong place to find a paper a second time -- and when Paperly started
// recording which flow wrote each row, every row written before that belonged
// to no flow, so a project's whole history left the window at once. The rows
// were never lost; there was simply nowhere to show them.
//
// So this view is deliberately the digest's opposite: no run, no flow, one row
// per paper, and the user's own verdict as the filter.
//
// It is also the one view that is not about the project in the header. A flat
// list was right while it was one project's corpus; at a hundred and twenty-
// five rows across four projects, "what came in on the sixth" and "what is in
// the other project" are both questions a flat list answers by scrolling. So:
// a folder per project, and inside it a folder per venue swept and a folder
// per day for everything else, all shut until asked for. The grouping and the
// order are in `corpusTree.ts`.

import React from "react";
import { AgentMarkdown } from "../agent/AgentMarkdown";
import { matchesQuery } from "../../modules/research/corpusSearch";
import {
  type FolderGroup,
  type ProjectGroup,
  folderId,
  folderKey,
  groupCorpus,
  treeTotals,
} from "../../modules/research/corpusTree";
import { LIBRARY_PARENT, papersToFile } from "../../modules/research/libraryPlan";
import { sweptFraction } from "../../modules/research/venueSweep";
import type {
  CorpusEntry,
  FilingReport,
  ProjectRecord,
  VenueSweepRecord,
} from "../../modules/research/types";
import { FilingBanner, PaperCard } from "./DigestView";
import { Folder } from "./Folder";
import { researchStrings } from "./researchStrings";
import { dayLabel, whenLabel } from "./when";

export interface CorpusViewProps {
  entries: CorpusEntry[];
  flowNames: Record<string, string>;
  /** Every project, for the folder names and for the collection each files into. */
  projects: ProjectRecord[];
  /** What each project knows about the venues it swept, for a venue folder's line. */
  venueSweeps: VenueSweepRecord[];
  filing: { busy: boolean; paperId: string | null; report: FilingReport | null };
  isZh: boolean;
  onFeedback: (paperId: string, kept: boolean) => void;
  onUndo: (paperId: string) => void;
  /**
   * Files papers into one project's collection. No `paperIds` is that
   * project's folder button -- every kept paper of its own not yet filed; a
   * list is one row's own button.
   */
  onFile: (projectId: string, paperIds?: string[]) => void;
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
 * The card the project folder's button raises.
 *
 * Adding to the library is the only thing here that writes outside Paperly's
 * own state, so it is asked for with the papers counted above it and the
 * collection named in it -- and the collection is this project's, which is
 * why the card belongs to the folder rather than to the view.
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

/** One folder's papers -- a venue's or a day's -- as the cards the digest draws. */
function InnerFolder({
  folder,
  sweep,
  projectId,
  open,
  onToggle,
  flowNames,
  filing,
  path,
  isZh,
  onFeedback,
  onUndo,
  onFile,
  onDismissFiling,
  onOpen,
}: {
  folder: FolderGroup;
  /** This venue's record, when the folder is a venue and the venue has one. */
  sweep: VenueSweepRecord | null;
  projectId: string;
  open: boolean;
  onToggle: () => void;
  flowNames: Record<string, string>;
  filing: CorpusViewProps["filing"];
  path: string;
  isZh: boolean;
  onFeedback: CorpusViewProps["onFeedback"];
  onUndo: CorpusViewProps["onUndo"];
  onFile: CorpusViewProps["onFile"];
  onDismissFiling: () => void;
  onOpen: CorpusViewProps["onOpen"];
}) {
  const strings = researchStrings(isZh);
  // A venue keeps its own name; a day is written out, and a day with no date
  // says so rather than being drawn as the epoch.
  const name =
    folder.kind === "venue"
      ? folder.key
      : folder.key
        ? dayLabel(folder.at)
        : strings.corpus.undated;
  // A venue folder says how big the slice is. Without it, 33 rows under
  // "ICML 2026" read as the whole of ICML, which is the misreading this
  // feature exists to prevent.
  const coverage =
    sweep && sweptFraction(folder.entries.length, sweep.accepted) !== null
      ? strings.corpus.venueCoverage(sweep.accepted, sweep.sweeps)
      : null;
  return (
    <Folder
      meta={
        <>
          {strings.corpus.folderCount(folder.entries.length, folder.kept)}
          {coverage ? (
            <span className="pr-folder-when" title={strings.corpus.venueWords(sweep?.words ?? [])}>
              {coverage}
            </span>
          ) : null}
        </>
      }
      name={name}
      onToggle={onToggle}
      open={open}
      tone={folder.kind}
    >
      <ol className="pr-digest-list">
        {folder.entries.map((entry) => (
          <PaperCard
            entry={entry}
            filing={{
              collectionPath: path,
              paperId: filing.paperId,
              busy: filing.busy,
              // The banner is drawn once, above the tree, so the rows do not
              // each carry a copy of it.
              report: null,
              onFile: (paperId: string) => onFile(projectId, [paperId]),
              onDismissReport: onDismissFiling,
            }}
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
    </Folder>
  );
}

/** One project: its filing button, and its venue and day folders. */
function ProjectFolder({
  group,
  sweeps,
  open,
  isFolderOpen,
  onToggle,
  onToggleFolder,
  flowNames,
  filing,
  isZh,
  onFeedback,
  onUndo,
  onFile,
  onDismissFiling,
  onOpen,
}: {
  group: ProjectGroup;
  /** This project's venue records, by venue name. */
  sweeps: Map<string, VenueSweepRecord>;
  open: boolean;
  isFolderOpen: (id: string) => boolean;
  onToggle: () => void;
  onToggleFolder: (id: string) => void;
  flowNames: Record<string, string>;
  filing: CorpusViewProps["filing"];
  isZh: boolean;
  onFeedback: CorpusViewProps["onFeedback"];
  onUndo: CorpusViewProps["onUndo"];
  onFile: CorpusViewProps["onFile"];
  onDismissFiling: () => void;
  onOpen: CorpusViewProps["onOpen"];
}) {
  const strings = researchStrings(isZh);
  const [asking, setAsking] = React.useState(false);
  const waiting = papersToFile(group.folders.flatMap((folder) => folder.entries));
  const path = `${LIBRARY_PARENT} / ${group.name}`;
  // The card closes itself once the filing it asked about has an answer.
  React.useEffect(() => {
    if (filing.report) {
      setAsking(false);
    }
  }, [filing.report]);

  return (
    <Folder
      meta={
        <>
          {strings.corpus.folderCount(group.papers, group.kept)}
          {group.at ? (
            <span className="pr-folder-when">{strings.corpus.newest(dayLabel(group.at))}</span>
          ) : null}
        </>
      }
      name={group.name || strings.corpus.goneProject}
      onToggle={onToggle}
      open={open}
      tone="project"
    >
      {/* This project's own collection, so this project's own button. */}
      {waiting.length && !asking && !filing.report ? (
        <div className="pr-corpus-file">
          <button
            className="pr-button pr-button--primary"
            onClick={() => setAsking(true)}
            type="button"
          >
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
          onConfirm={() => onFile(group.projectId)}
          path={path}
        />
      ) : null}
      <ol className="pr-folder-list">
        {group.folders.map((folder) => (
          <InnerFolder
            filing={filing}
            flowNames={flowNames}
            folder={folder}
            isZh={isZh}
            key={folderKey(folder) || "undated"}
            onDismissFiling={onDismissFiling}
            onFeedback={onFeedback}
            onFile={onFile}
            onOpen={onOpen}
            onToggle={() => onToggleFolder(folderId(group.projectId, folderKey(folder)))}
            onUndo={onUndo}
            open={isFolderOpen(folderId(group.projectId, folderKey(folder)))}
            // A venue's rows file into the venue's own collection, so the
            // card above a row has to name that one, not the project's.
            path={folder.kind === "venue" ? `${path} / ${folder.key}` : path}
            projectId={group.projectId}
            sweep={folder.kind === "venue" ? (sweeps.get(folder.key) ?? null) : null}
          />
        ))}
      </ol>
    </Folder>
  );
}

export function CorpusView({
  entries,
  flowNames,
  projects,
  venueSweeps,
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
  const [query, setQuery] = React.useState("");
  // Which folders the user has opened, for as long as the window is up. Not
  // remembered between openings, like the search: what you were reading an
  // hour ago is not where you want to start.
  const [opened, setOpened] = React.useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setOpened((was) => {
      const next = new Set(was);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });

  // Search and verdict narrow together: "Kept" plus "memory" is the papers
  // this project kept that are about memory, which is the question somebody
  // actually has when they come back to a list of a hundred and twenty-five.
  const shown = entries.filter(
    (entry) =>
      matches(entry, filter) && matchesQuery(entry, query, flowNames[entry.candidate.flow] || ""),
  );
  const names = new Map(projects.map((project) => [project.id, project.name]));
  // Keyed by project and venue, because two projects may each have swept ICML
  // 2026 and each has its own slice of it.
  const sweepsByProject = new Map<string, Map<string, VenueSweepRecord>>();
  for (const sweep of venueSweeps) {
    let held = sweepsByProject.get(sweep.projectId);
    if (!held) {
      held = new Map();
      sweepsByProject.set(sweep.projectId, held);
    }
    held.set(sweep.venue, sweep);
  }
  const tree = groupCorpus(shown, names);
  const totals = treeTotals(tree);
  const all = treeTotals(groupCorpus(entries, names));
  const narrowed = totals.papers !== all.papers;
  // While a search or a filter is on, what is left *is* the answer, so it is
  // open. A tree of shut folders after a search looks like a search that
  // found nothing.
  const narrowing = Boolean(query.trim()) || filter !== "all";
  const isOpen = (id: string) => narrowing || opened.has(id);

  return (
    <section className="pr-digest">
      <div className="pr-digest-head">
        <h2 className="pr-section-title">{strings.corpus.heading}</h2>
        <span className="pr-digest-run">
          {narrowed
            ? strings.corpus.countOf(totals.papers, all.papers, totals.kept)
            : strings.corpus.count(all.papers, all.kept)}
        </span>
      </div>

      {/* This is the only view in the studio that is not one run, which makes
          it the only place a paper can be looked for a second time. At the
          size a project reaches in a fortnight, scrolling is not looking. */}
      <div className="pr-search">
        <input
          aria-label={strings.corpus.search}
          className="pr-input pr-search-input"
          onInput={(event) => setQuery((event.target as HTMLInputElement).value)}
          placeholder={strings.corpus.search}
          type="text"
          value={query}
        />
        {query ? (
          <button
            className="pr-button pr-button--small pr-search-clear"
            onClick={() => setQuery("")}
            type="button"
          >
            {strings.corpus.clearSearch}
          </button>
        ) : null}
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

      <FilingBanner isZh={isZh} onDismiss={onDismissFiling} report={filing.report} />

      {!tree.length ? (
        // Two different answers: nothing scored anywhere, and a search that
        // found nothing in projects that are full.
        <div className="pr-empty">
          {all.papers ? strings.corpus.noMatch(query || strings.corpus.filters[filter]) : strings.corpus.empty}
        </div>
      ) : (
        <ol className="pr-folder-list pr-folder-list--root">
          {tree.map((group) => (
            <ProjectFolder
              filing={filing}
              flowNames={flowNames}
              group={group}
              isFolderOpen={isOpen}
              isZh={isZh}
              key={group.projectId}
              onDismissFiling={onDismissFiling}
              onFeedback={onFeedback}
              onFile={onFile}
              onOpen={onOpen}
              onToggle={() => toggle(folderId(group.projectId))}
              onToggleFolder={toggle}
              onUndo={onUndo}
              open={isOpen(folderId(group.projectId))}
              sweeps={sweepsByProject.get(group.projectId) ?? new Map()}
            />
          ))}
        </ol>
      )}
    </section>
  );
}
