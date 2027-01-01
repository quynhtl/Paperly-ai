// Research Studio's root: the project at the top, the flows down the side, the
// running flow in the middle, and the digest under it.
//
// Its own window (addon/content/researchStudio.xhtml), so nothing here shares a
// layout with the Paperly AI column or the Conversation view. Colours come in
// as --pr-* variables set from the panel theme, the way the agent chat sets
// --pa-*; everything is scoped under .paperly-research.

import React from "react";
import { INSTALL_COMMANDS } from "../../modules/agent/cli";
import {
  answerResearchApproval,
  clearDigestFeedback,
  createResearchProject,
  dismissFilingReport,
  fileKeptToLibrary,
  getResearchSnapshot,
  recordDigestFeedback,
  refreshResearchCli,
  runResearchFlow,
  selectResearchProject,
  setResearchSchedule,
  stopResearchFlow,
  subscribeResearch,
} from "../../modules/research/researchService";
import { coverageFor } from "../../modules/research/coverage";
import { LIBRARY_PARENT } from "../../modules/research/libraryPlan";
import type { FlowId, ResearchSnapshot } from "../../modules/research/types";
import { FLOW_GROUPS, FLOW_IDS, SCORING_FLOWS } from "../../modules/research/types";
import type { SidebarTheme } from "../theme";
import { ApprovalQueue } from "./ApprovalGate";
import { CorpusView } from "./CorpusView";
import { DigestView } from "./DigestView";
import { FlowRunner } from "./FlowRunner";
import { ProjectPicker } from "./ProjectPicker";
import { researchStrings } from "./researchStrings";
import { SchedulePicker } from "./SchedulePicker";

export interface ResearchStudioProps {
  theme: SidebarTheme;
  isDark: boolean;
  isZh: boolean;
  onClose: () => void;
}

function themeVariables(theme: SidebarTheme, isDark: boolean): React.CSSProperties {
  return {
    "--pr-bg": theme.surfaceBackground,
    "--pr-panel": theme.panelBackground,
    "--pr-text": theme.text,
    "--pr-muted": theme.mutedText,
    "--pr-border": theme.softBorder,
    "--pr-strong-border": theme.border,
    "--pr-accent": theme.brandAccent,
    "--pr-accent-soft": theme.selectionHighlight,
    "--pr-hover": theme.hoverBackground,
    "--pr-active": theme.activeBackground,
    "--pr-focus": theme.focusRing,
    "--pr-input-bg": theme.inputBackground,
    "--pr-input-border": theme.inputBorder,
    "--pr-error-bg": theme.errorBackground,
    "--pr-error-border": theme.errorBorder,
    "--pr-error-text": theme.errorText,
    "--pr-warn-bg": theme.warningBackground,
    "--pr-warn-border": theme.warningBorder,
    "--pr-warn-text": theme.warningText,
    "--pr-ok": theme.modelOnlineIndicator,
    "--pr-bad": theme.modelOfflineIndicator,
    "--pr-shadow": theme.cardShadow,
    "--pr-divider": theme.divider,
    "--pr-code-bg": isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.045)",
    "--pr-scroll-thumb": theme.scrollbarThumb,
  } as React.CSSProperties;
}

/** Re-renders whenever the service says something changed. */
function useResearch(): ResearchSnapshot {
  const [snapshot, setSnapshot] = React.useState<ResearchSnapshot>(() => getResearchSnapshot());
  React.useEffect(() => {
    const unsubscribe = subscribeResearch(() => {
      setSnapshot(getResearchSnapshot());
    });
    setSnapshot(getResearchSnapshot());
    return unsubscribe;
  }, []);
  return snapshot;
}

function CliBanner({ snapshot, isZh }: { snapshot: ResearchSnapshot; isZh: boolean }) {
  const strings = researchStrings(isZh);
  const { cli } = snapshot;
  if (cli.checking) {
    return <div className="pr-banner">{strings.cli.checking}</div>;
  }
  if (!cli.installed) {
    return (
      <div className="pr-banner pr-banner--warn">
        <div>{strings.cli.notInstalled}</div>
        <div className="pr-banner-help">{strings.cli.notInstalledHelp}</div>
        <code className="pr-code">{INSTALL_COMMANDS.claude}</code>
      </div>
    );
  }
  if (cli.signedIn === false) {
    return <div className="pr-banner pr-banner--warn">{strings.cli.notSignedIn}</div>;
  }
  if (cli.signedIn === null) {
    return (
      <div className="pr-banner pr-banner--warn">
        <div>{cli.problem || strings.cli.unknown}</div>
        <button className="pr-button" onClick={() => refreshResearchCli(true)} type="button">
          {strings.cli.recheck}
        </button>
      </div>
    );
  }
  return (
    <div className="pr-banner pr-banner--ok">
      <span className="pr-dot pr-dot--ok" />
      {strings.cli.ready(cli.version, cli.method, cli.plan)}
    </div>
  );
}

/**
 * What the side nav can be showing. "corpus" is not a flow and starts nothing:
 * it is the project's whole scored history, which no flow owns.
 */
type Pane = FlowId | "corpus";

function FlowList({
  isZh,
  selected,
  running,
  papers,
  onSelect,
}: {
  isZh: boolean;
  selected: Pane;
  running: FlowId | null;
  /** How many papers the corpus holds, so the tab says whether it is worth opening. */
  papers: number;
  onSelect: (pane: Pane) => void;
}) {
  const strings = researchStrings(isZh);
  return (
    <nav aria-label={strings.title} className="pr-flows">
      {/* Grouped, because nine equal entries in a column is a list and what a
          user needs from it is an order: a paper is found, then read, then
          thought about. The headings say that without a sentence of help, and
          they come from FLOW_GROUPS so a new flow cannot be added to FLOW_IDS
          and quietly fail to appear here. */}
      {FLOW_GROUPS.map((group) => (
        <div className="pr-flow-group" key={group.id}>
          <h2 className="pr-flow-group-name">{strings.flowGroups[group.id]}</h2>
          {group.flows.map((flow) => (
            <button
              aria-current={flow === selected ? "true" : undefined}
              className={flow === selected ? "pr-flow pr-flow--on" : "pr-flow"}
              key={flow}
              onClick={() => onSelect(flow)}
              type="button"
            >
              <span className="pr-flow-name">{strings.flows[flow]}</span>
              {flow === running ? <span className="pr-dot pr-dot--ok" /> : null}
            </button>
          ))}
        </div>
      ))}
      <button
        aria-current={selected === "corpus" ? "true" : undefined}
        className={selected === "corpus" ? "pr-flow pr-flow--on pr-flow--aside" : "pr-flow pr-flow--aside"}
        onClick={() => onSelect("corpus")}
        type="button"
      >
        <span className="pr-flow-name">{strings.corpus.tab}</span>
        {papers ? <span className="pr-flow-count">{papers}</span> : null}
      </button>
    </nav>
  );
}

export function ResearchStudio({ theme, isDark, isZh, onClose }: ResearchStudioProps) {
  const snapshot = useResearch();
  const strings = researchStrings(isZh);
  const projectName =
    snapshot.projects.find((entry) => entry.id === snapshot.projectId)?.name ?? "";
  const [flow, setFlow] = React.useState<Pane>("new-project");
  const [argument, setArgument] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    refreshResearchCli();
  }, []);

  // A flow that is running is the one worth looking at.
  const running = snapshot.run?.status === "running" ? snapshot.run.flow : null;
  // "corpus" is a pane, not a flow: everything below that starts or reports a
  // run needs the flow, and there is none while it is open.
  const openFlow: FlowId | null = flow === "corpus" ? null : flow;
  React.useEffect(() => {
    if (running) {
      setFlow(running);
    }
  }, [running]);

  const canRun =
    Boolean(openFlow) &&
    Boolean(snapshot.projectId) &&
    snapshot.cli.installed &&
    snapshot.cli.signedIn !== false &&
    !running;

  const create = (name: string, question: string) => {
    setBusy(true);
    void createResearchProject(name, question).finally(() => setBusy(false));
  };

  const run = () => {
    if (!openFlow) {
      return;
    }
    setBusy(true);
    void runResearchFlow(openFlow, argument).finally(() => setBusy(false));
  };

  // The flow the panel is showing, or nothing when a different one last ran.
  const shown = snapshot.run && snapshot.run.flow === flow ? snapshot.run : null;
  // Recomputed on every render rather than remembered: "the last nineteen
  // minutes" is only true for as long as it is on screen.
  const coverage = openFlow ? coverageFor(openFlow, snapshot.watch, Date.now()) : null;
  const flowNames = Object.fromEntries(FLOW_IDS.map((id) => [id, strings.flows[id]]));

  return (
    <div className="paperly-research" style={themeVariables(theme, isDark)}>
      <header className="pr-top">
        <div className="pr-top-row">
          <div className="pr-top-main">
            <h1 className="pr-title">{strings.title}</h1>
            <p className="pr-subtitle">{strings.subtitle}</p>
          </div>
          <button className="pr-button" onClick={onClose} type="button">
            {strings.close}
          </button>
        </div>
        {/* Which project everything below is about. It governs every pane, so
            it sits above them rather than first in the rail's list of flows. */}
        <ProjectPicker
          busy={busy}
          isZh={isZh}
          onCreate={create}
          onSelect={selectResearchProject}
          projectId={snapshot.projectId}
          projects={snapshot.projects}
          watch={snapshot.watch}
        />
      </header>

      {snapshot.problem ? (
        <div className="pr-banner pr-banner--error">
          <strong>{strings.problem}</strong>
          <div>{snapshot.problem}</div>
        </div>
      ) : null}

      <div className="pr-body">
        <aside className="pr-side">
          <FlowList
            isZh={isZh}
            onSelect={setFlow}
            papers={snapshot.corpus.length}
            running={running}
            selected={flow}
          />
          <SchedulePicker
            isZh={isZh}
            onChange={setResearchSchedule}
            schedule={snapshot.schedule}
          />
        </aside>

        <main className="pr-main">
          <CliBanner isZh={isZh} snapshot={snapshot} />

          <ApprovalQueue
            approvals={snapshot.queued}
            isZh={isZh}
            onAnswer={answerResearchApproval}
          />

          {openFlow ? (
            <FlowRunner
              argument={argument}
              canRun={canRun && !busy}
              // This project's rows only. `corpus` and `venueSweeps` hold
              // every project, because All papers is the one view that is not
              // about the chosen project -- but "how far has this sweep got"
              // is, and two projects may each have swept ICML 2026 and each
              // hold their own slice of it.
              corpus={snapshot.corpus.filter((entry) => entry.candidate.projectId === snapshot.projectId)}
              coverage={coverage}
              flow={openFlow}
              isZh={isZh}
              onAnswerApproval={answerResearchApproval}
              onArgument={setArgument}
              onRun={run}
              onStop={stopResearchFlow}
              run={shown}
              venueSweeps={snapshot.venueSweeps.filter((sweep) => sweep.projectId === snapshot.projectId)}
            />
          ) : null}

          {openFlow && SCORING_FLOWS.includes(openFlow) ? (
            <DigestView
              // This flow's own newest run. The three watching flows used to
              // share one list -- whichever of them had run last -- so two of
              // them were always showing a third one's answer.
              entries={snapshot.digest.filter((entry) => entry.candidate.flow === openFlow)}
              // A paper can go into the library from the digest it was found
              // in, rather than only from All papers: the row the user is
              // reading is the row they want to act on.
              filing={{
                collectionPath: `${LIBRARY_PARENT} / ${projectName}`,
                paperId: snapshot.filing.paperId,
                busy: snapshot.filing.busy,
                report: snapshot.filing.report,
                onFile: (paperId: string) =>
                  void fileKeptToLibrary({
                    projectId: snapshot.projectId ?? "",
                    paperIds: [paperId],
                  }),
                onDismissReport: dismissFilingReport,
              }}
              flowName={strings.flows[openFlow]}
              isZh={isZh}
              onFeedback={recordDigestFeedback}
              onOpen={(url) => Zotero.launchURL(url)}
              onUndo={clearDigestFeedback}
              run={snapshot.runs.find((entry) => entry.flow === openFlow) ?? null}
            />
          ) : null}

          {flow === "corpus" ? (
            <CorpusView
              entries={snapshot.corpus}
              filing={snapshot.filing}
              flowNames={flowNames}
              isZh={isZh}
              onDismissFiling={dismissFilingReport}
              onFeedback={recordDigestFeedback}
              // The folder names the project, and each project files into its
              // own collection: the one in the header is not the answer here.
              onFile={(projectId: string, paperIds?: string[]) =>
                void fileKeptToLibrary({ projectId, paperIds })
              }
              onOpen={(url) => Zotero.launchURL(url)}
              onUndo={clearDigestFeedback}
              projects={snapshot.projects}
              venueSweeps={snapshot.venueSweeps}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}
