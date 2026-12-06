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
  createResearchProject,
  getResearchSnapshot,
  recordDigestFeedback,
  refreshResearchCli,
  runResearchFlow,
  selectResearchProject,
  stopResearchFlow,
  subscribeResearch,
} from "../../modules/research/researchService";
import type { FlowId, ResearchSnapshot } from "../../modules/research/types";
import { FLOW_IDS } from "../../modules/research/types";
import type { SidebarTheme } from "../theme";
import { ApprovalQueue } from "./ApprovalGate";
import { DigestView } from "./DigestView";
import { FlowRunner } from "./FlowRunner";
import { ProjectPicker } from "./ProjectPicker";
import { researchStrings } from "./researchStrings";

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

function FlowList({
  isZh,
  selected,
  running,
  onSelect,
}: {
  isZh: boolean;
  selected: FlowId;
  running: FlowId | null;
  onSelect: (flow: FlowId) => void;
}) {
  const strings = researchStrings(isZh);
  return (
    <nav aria-label={strings.title} className="pr-flows">
      {FLOW_IDS.map((flow) => (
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
    </nav>
  );
}

export function ResearchStudio({ theme, isDark, isZh, onClose }: ResearchStudioProps) {
  const snapshot = useResearch();
  const strings = researchStrings(isZh);
  const [flow, setFlow] = React.useState<FlowId>("new-project");
  const [argument, setArgument] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    refreshResearchCli();
  }, []);

  // A flow that is running is the one worth looking at.
  const running = snapshot.run?.status === "running" ? snapshot.run.flow : null;
  React.useEffect(() => {
    if (running) {
      setFlow(running);
    }
  }, [running]);

  const canRun =
    Boolean(snapshot.projectId) &&
    snapshot.cli.installed &&
    snapshot.cli.signedIn !== false &&
    !running;

  const create = (name: string, question: string) => {
    setBusy(true);
    void createResearchProject(name, question).finally(() => setBusy(false));
  };

  const run = () => {
    setBusy(true);
    void runResearchFlow(flow, argument).finally(() => setBusy(false));
  };

  // The flow the panel is showing, or nothing when a different one last ran.
  const shown = snapshot.run && snapshot.run.flow === flow ? snapshot.run : null;

  return (
    <div className="paperly-research" style={themeVariables(theme, isDark)}>
      <header className="pr-top">
        <div className="pr-top-main">
          <h1 className="pr-title">{strings.title}</h1>
          <p className="pr-subtitle">{strings.subtitle}</p>
        </div>
        <button className="pr-button" onClick={onClose} type="button">
          {strings.close}
        </button>
      </header>

      {snapshot.problem ? (
        <div className="pr-banner pr-banner--error">
          <strong>{strings.problem}</strong>
          <div>{snapshot.problem}</div>
        </div>
      ) : null}

      <div className="pr-body">
        <aside className="pr-side">
          <ProjectPicker
            busy={busy}
            isZh={isZh}
            onCreate={create}
            onSelect={selectResearchProject}
            projectId={snapshot.projectId}
            projects={snapshot.projects}
            watch={snapshot.watch}
          />
          <FlowList isZh={isZh} onSelect={setFlow} running={running} selected={flow} />
        </aside>

        <main className="pr-main">
          <CliBanner isZh={isZh} snapshot={snapshot} />

          <ApprovalQueue
            approvals={snapshot.queued}
            isZh={isZh}
            onAnswer={answerResearchApproval}
          />

          <FlowRunner
            argument={argument}
            canRun={canRun && !busy}
            flow={flow}
            isZh={isZh}
            onAnswerApproval={answerResearchApproval}
            onArgument={setArgument}
            onRun={run}
            onStop={stopResearchFlow}
            run={shown}
          />

          {flow === "daily-digest" ||
          flow === "weekly-citations" ||
          flow === "conference-sweep" ? (
            <DigestView
              // This flow's own newest run. The three watching flows used to
              // share one list -- whichever of them had run last -- so two of
              // them were always showing a third one's answer.
              entries={snapshot.digest.filter((entry) => entry.candidate.flow === flow)}
              flowName={strings.flows[flow]}
              isZh={isZh}
              onFeedback={recordDigestFeedback}
              onOpen={(url) => Zotero.launchURL(url)}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}
