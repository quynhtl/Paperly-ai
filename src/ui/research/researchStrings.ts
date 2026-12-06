// Research Studio's words, in the panel's two languages.
//
// English and Chinese, the pair every other Paperly surface uses (there is one
// locale switch in the plugin, `isChineseLocale`, and no Vietnamese bundle to
// switch to); see docs/RESEARCH-STUDIO.md, "Assumptions".

import type { ApprovalKind, FlowId } from "../../modules/research/types";

export interface ResearchStrings {
  title: string;
  subtitle: string;
  /* project bar */
  project: string;
  noProject: string;
  newProject: string;
  projectName: string;
  question: string;
  create: string;
  cancel: string;
  budget: string;
  /* cli status */
  cli: {
    checking: string;
    ready: (version: string | null, method?: string, plan?: string) => string;
    notInstalled: string;
    notInstalledHelp: string;
    notSignedIn: string;
    unknown: string;
    recheck: string;
  };
  /* flows */
  flows: Record<FlowId, string>;
  flowHints: Record<FlowId, string>;
  run: string;
  stop: string;
  running: string;
  stopped: string;
  done: string;
  idle: string;
  emptyRunTitle: string;
  emptyRunBody: string;
  stages: string;
  stageRunning: string;
  stageDone: string;
  stageFailed: string;
  coordinator: string;
  tools: string;
  notices: string;
  /* approvals */
  approval: {
    heading: string;
    allow: string;
    deny: string;
    allowed: string;
    denied: string;
    expired: string;
    pending: string;
    queued: string;
    queuedHeading: string;
    kinds: Record<ApprovalKind, string>;
  };
  /* digest */
  digest: {
    heading: string;
    /** Named per flow: each one now shows only its own newest run. */
    empty(flowName: string): string;
    keep: string;
    drop: string;
    kept: string;
    dropped: string;
    score: string;
    relevance: string;
    quality: string;
    signal: string;
    why: string;
    openSource: string;
  };
  /* errors */
  problem: string;
  retry: string;
  close: string;
}

const en: ResearchStrings = {
  title: "Paperly Research Studio",
  subtitle: "A coordinator and its research subagents, on your own Claude Code.",
  project: "Project",
  noProject: "No project yet",
  newProject: "New project",
  projectName: "Name",
  question: "Research question",
  create: "Create",
  cancel: "Cancel",
  budget: "Budget",
  cli: {
    checking: "Checking Claude Code…",
    ready: (version, method, plan) =>
      [
        version ? `Claude Code ${version}` : "Claude Code",
        "ready",
        plan ? `on ${plan}` : method ? `via ${method}` : "",
      ]
        .filter(Boolean)
        .join(" "),
    notInstalled: "Claude Code is not installed on this computer.",
    notInstalledHelp: "Install it, then open this window again:",
    notSignedIn: "Claude Code is installed but not signed in. Sign in from the Conversation view.",
    unknown: "Claude Code did not say whether it is signed in.",
    recheck: "Check again",
  },
  flows: {
    "new-project": "Start a project",
    "daily-digest": "Daily digest",
    "weekly-citations": "Weekly citations",
    "conference-sweep": "Conference sweep",
    "related-work": "Related work",
    ideate: "Gaps and ideas",
    experiment: "Experiment",
    draft: "Draft",
  },
  flowHints: {
    "new-project": "Reads a few papers in your library, maps the corpus, and asks you to approve the scope.",
    "daily-digest": "Scores what appeared since the last run against your question.",
    "weekly-citations": "Who cited your core papers this week, and what they said.",
    "conference-sweep": "One venue's accepted papers, clustered and scored.",
    "related-work": "A related-work section whose every claim carries a verified quote.",
    ideate: "Gaps, then ideas, then a council of four critics over three rounds.",
    experiment: "Plans and runs a small experiment in an isolated worktree.",
    draft: "A draft built only from verified claims.",
  },
  run: "Run",
  stop: "Stop",
  running: "Running…",
  stopped: "Stopped",
  done: "Done",
  idle: "Not run yet",
  emptyRunTitle: "Pick a flow",
  emptyRunBody:
    "Each flow is one run of the coordinator. It delegates to its subagents, writes what it learns into the research state, and stops at every gate that needs you.",
  stages: "Subagents",
  stageRunning: "running",
  stageDone: "done",
  stageFailed: "failed",
  coordinator: "Coordinator",
  tools: "Tools",
  notices: "Notices",
  approval: {
    heading: "Waiting for you",
    allow: "Allow",
    deny: "Don't",
    allowed: "Allowed",
    denied: "Declined",
    expired: "No answer, so nothing was done",
    pending: "Waiting for your answer",
    queued: "Saved for when you are here",
    queuedHeading: "Left over from an unattended run",
    kinds: {
      scope: "Approve the project's scope",
      budget: "Approve this budget",
      add_to_library: "Add to your Paperly library",
      add_note: "Save a note on a paper",
      choose_idea: "Choose an idea to pursue",
      run_experiment: "Run an experiment on this computer",
      write_file: "Write a file",
      submit: "Approve the submission",
    },
  },
  digest: {
    heading: "Digest",
    empty: (flowName: string) => `Nothing scored yet. Run ${flowName.toLowerCase()}.`,
    keep: "Keep",
    drop: "Not for me",
    kept: "Kept",
    dropped: "Dropped",
    score: "Score",
    relevance: "Relevance",
    quality: "Quality",
    signal: "For you",
    why: "Why",
    openSource: "Open at the source",
  },
  problem: "Something went wrong",
  retry: "Try again",
  close: "Close",
};

const zh: ResearchStrings = {
  ...en,
  title: "Paperly 研究工作室",
  subtitle: "一个协调者和它的研究子智能体，运行在你自己的 Claude Code 上。",
  project: "项目",
  noProject: "还没有项目",
  newProject: "新建项目",
  projectName: "名称",
  question: "研究问题",
  create: "创建",
  cancel: "取消",
  budget: "预算",
  cli: {
    ...en.cli,
    checking: "正在检查 Claude Code…",
    notInstalled: "这台电脑上没有安装 Claude Code。",
    notInstalledHelp: "安装之后再打开这个窗口：",
    notSignedIn: "已安装 Claude Code，但尚未登录。请在对话视图中登录。",
    unknown: "Claude Code 没有说明是否已登录。",
    recheck: "重新检查",
  },
  flows: {
    "new-project": "开始一个项目",
    "daily-digest": "每日摘要",
    "weekly-citations": "每周引用",
    "conference-sweep": "会议扫描",
    "related-work": "相关工作",
    ideate: "空白与想法",
    experiment: "实验",
    draft: "起草",
  },
  run: "运行",
  stop: "停止",
  running: "运行中…",
  stopped: "已停止",
  done: "完成",
  idle: "尚未运行",
  emptyRunTitle: "选择一个流程",
  emptyRunBody: "每个流程都是协调者的一次运行。它会分派子智能体，把结果写入研究状态，并在需要你决定时停下。",
  stages: "子智能体",
  coordinator: "协调者",
  tools: "工具",
  notices: "提示",
  approval: {
    ...en.approval,
    heading: "等待你的决定",
    allow: "允许",
    deny: "不要",
    allowed: "已允许",
    denied: "已拒绝",
    expired: "没有回应，未执行",
    pending: "等待你的回答",
    queued: "已保存，等你回来处理",
    queuedHeading: "无人值守运行留下的",
  },
  digest: {
    ...en.digest,
    heading: "摘要",
    empty: (flowName: string) => `还没有评分。请运行${flowName}。`,
    keep: "保留",
    drop: "不适合我",
    kept: "已保留",
    dropped: "已丢弃",
    score: "总分",
    relevance: "相关性",
    quality: "质量",
    signal: "对你的意义",
    why: "原因",
    openSource: "在来源处打开",
  },
  problem: "出了点问题",
  retry: "重试",
  close: "关闭",
};

export function researchStrings(isZh: boolean): ResearchStrings {
  return isZh ? zh : en;
}
