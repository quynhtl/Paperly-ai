// Research Studio's root: the project bar, the flow list, the flow runner and
// the detail panel underneath it.
//
// Its own window (addon/content/researchStudio.xhtml), so nothing here shares
// a layout with the Paperly AI column or the Conversation view. Colours come in
// as --pr-* variables set from the panel theme, the way the agent chat sets
// --pa-*; everything is scoped under .paperly-research.

import React from "react";
import { INSTALL_COMMANDS } from "../../modules/agent/cli";
import {
  getResearchSnapshot,
  refreshResearchCli,
  subscribeResearch,
} from "../../modules/research/researchService";
import type { FlowId, ResearchSnapshot } from "../../modules/research/types";
import { FLOW_IDS } from "../../modules/research/types";
import type { SidebarTheme } from "../theme";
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
  onSelect,
}: {
  isZh: boolean;
  selected: FlowId;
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
          {strings.flows[flow]}
        </button>
      ))}
    </nav>
  );
}

export function ResearchStudio({ theme, isDark, isZh, onClose }: ResearchStudioProps) {
  const snapshot = useResearch();
  const strings = researchStrings(isZh);
  const [flow, setFlow] = React.useState<FlowId>("new-project");

  React.useEffect(() => {
    refreshResearchCli();
  }, []);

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
          <div className="pr-side-label">{strings.project}</div>
          <div className="pr-side-value">
            {snapshot.projects.length
              ? snapshot.projects.find((project) => project.id === snapshot.projectId)?.name ||
                snapshot.projects[0].name
              : strings.noProject}
          </div>
          <FlowList isZh={isZh} onSelect={setFlow} selected={flow} />
        </aside>

        <main className="pr-main">
          <CliBanner isZh={isZh} snapshot={snapshot} />
          <section className="pr-run">
            <h2 className="pr-run-title">{strings.flows[flow]}</h2>
            <p className="pr-run-hint">{strings.flowHints[flow]}</p>
            <div className="pr-empty">
              <strong>{strings.emptyRunTitle}</strong>
              <p>{strings.emptyRunBody}</p>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
