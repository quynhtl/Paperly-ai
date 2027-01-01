// Research Studio's words, in the panel's two languages.
//
// English and Chinese, the pair every other Paperly surface uses (there is one
// locale switch in the plugin, `isChineseLocale`, and no Vietnamese bundle to
// switch to); see docs/RESEARCH-STUDIO.md, "Assumptions".

import type { ApprovalKind, FlowGroupId, FlowId } from "../../modules/research/types";

export interface ResearchStrings {
  title: string;
  subtitle: string;
  /* project bar */
  project: string;
  /** The button that opens the project's keywords and its two actions. */
  projectDetails: string;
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
  /** The four headings the rail groups the flows under. */
  flowGroups: Record<FlowGroupId, string>;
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
    /** Which run this list is, so a digest is never mistaken for a fresh one. */
    ran(when: string, papers: number): string;
    /** The flow ran and scored nothing, which is an answer, not an empty pane. */
    ranEmpty(flowName: string, when: string): string;
    /** Named per flow: each one now shows only its own newest run. */
    empty(flowName: string): string;
    keep: string;
    drop: string;
    kept: string;
    dropped: string;
    /** Takes a verdict back, in either direction. */
    undo: string;
    /** On a paper already filed, so undo cannot be read as "remove it". */
    inLibrary: string;
    undoKeepsLibrary: string;
    score: string;
    relevance: string;
    quality: string;
    signal: string;
    why: string;
    openSource: string;
  };
  /* all papers */
  corpus: {
    tab: string;
    /** "All papers" -- every project's, which is why no project is named. */
    heading: string;
    empty: string;
    /** A day folder whose rows predate Paperly recording when a run happened. */
    undated: string;
    /** A project the state has papers for but no longer lists. */
    goneProject: string;
    /** "newest 6 December 2026", on a closed project folder. */
    newest(day: string): string;
    /** The project folder's own line: "125 papers · 12 kept". */
    folderCount(papers: number, kept: number): string;
    /**
     * On a venue folder: "of 6644 accepted · 3 sweeps". A sweep sees a slice
     * of a conference, so the folder has to say how big the slice is; without
     * it, 33 rows read as the whole of ICML.
     */
    venueCoverage(accepted: number, sweeps: number): string;
    /** The tooltip on that line: which match words have already been spent. */
    venueWords(words: string[]): string;
    /** When a search or a filter has hidden the rest. */
    noMatch(query: string): string;
    search: string;
    clearSearch: string;
    /** "84 papers, 3 kept". */
    count(papers: number, kept: number): string;
    /** "12 of 125 papers, 3 kept" while a search is narrowing the list. */
    countOf(shown: number, papers: number, kept: number): string;
    /** How many runs scored this paper; only shown above one. */
    times(runs: number): string;
    /** Which flow's run last scored it, or that it predates the record. */
    beforeFlows: string;
    filters: { all: string; kept: string; dropped: string; unjudged: string };
  };
  /* kept papers -> the user's own library */
  library: {
    add(count: number): string;
    confirmTitle(count: number): string;
    confirmBody(path: string): string;
    confirmAdd: string;
    /** The button on one row, for a paper that is not filed. */
    addOne: string;
    /** Its title in the card that opens: the paper named, not a count. */
    confirmOneTitle(title: string): string;
    /** Added under the body when the paper has no verdict yet. */
    alsoKeeps: string;
    cancel: string;
    busy: string;
    filed(created: number, existing: number, path: string): string;
    failed(titles: string[]): string;
    dismiss: string;
  };
  /* the window a watching flow will cover */
  coverage: {
    lastRun(when: string): string;
    /** "This run would cover the last 19 minutes." */
    willCover(window: string): string;
    /** Below the warning: pick a longer window instead. */
    cover: string;
    sinceLast: string;
    days(count: number): string;
    minutes(count: number): string;
    hours(count: number): string;
  };
  /* the conference picker */
  venues: {
    /** Group labels: what a sweep of these venues would actually carry. */
    withDecision: string;
    volumeOnly: string;
    titlesOnly: string;
    blocked: string;
    year: string;
    /** The tooltip on a chip's rank: which ranking said so, and when it was read. */
    rankSource(rank: string, ranking: string, measuredAt: string): string;
  };
  /** How far this project has got with the venue in the box. */
  sweepSoFar: {
    /** "33 of 3066 scored · 1 sweep". */
    scored(scored: number, accepted: number, sweeps: number): string;
    /** The same when no sweep ever read the venue's own total. */
    scoredUnknown(scored: number, sweeps: number): string;
    /** This project has never swept this venue. */
    never: string;
    /** The label above the word chips. */
    words: string;
    /** Why the words matter, on the line under them. */
    wordsWhy: string;
  };
  /* schedule */
  schedule: {
    heading: string;
    enable: string;
    hourLabel: string;
    dayLabel: string;
    /** Sunday first, matching Date.getDay(). */
    days: string[];
    off: string;
    next(flowName: string, when: string): string;
    due(flowName: string): string;
    gated: string;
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
  projectDetails: "Project details",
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
    read: "Read papers",
    "related-work": "Related work",
    ideate: "Gaps and ideas",
    experiment: "Experiment",
    draft: "Draft",
  },
  flowGroups: {
    setup: "Set up",
    find: "Find papers",
    understand: "Read and think",
    produce: "Produce",
  },
  flowHints: {
    "new-project": "Reads a few papers in your library, maps the corpus, and asks you to approve the scope.",
    "daily-digest": "Scores what appeared since the last run against your question.",
    "weekly-citations": "Who cited your core papers this week, and what they said.",
    "conference-sweep": "One venue's accepted papers, clustered and scored.",
    read: "Reads papers in your library and writes a keynote for each, which is what the later flows reason from.",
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
    ran: (when: string, papers: number) =>
      `From the run at ${when} · ${papers} ${papers === 1 ? "paper" : "papers"}`,
    ranEmpty: (flowName: string, when: string) =>
      `${flowName} ran at ${when} and found nothing new. That is the answer, not an empty page: ` +
      "everything it saw had already been scored, or did not survive the noise gate.",
    empty: (flowName: string) => `Nothing scored yet. Run ${flowName.toLowerCase()}.`,
    keep: "Keep",
    drop: "Not for me",
    kept: "Kept",
    dropped: "Dropped",
    undo: "Undo",
    inLibrary: "In My Library",
    undoKeepsLibrary: "Undoing this leaves the paper in your library; remove it there if you want it gone.",
    score: "Score",
    relevance: "Relevance",
    quality: "Quality",
    signal: "For you",
    why: "Why",
    openSource: "Open at the source",
  },
  corpus: {
    tab: "All papers",
    // Not named after a project any more: the folders are every project, and
    // the one in the header picks what the flows run on, not what this shows.
    heading: "All papers",
    empty: "No paper has been scored yet.",
    undated: "Date not recorded",
    goneProject: "A project Paperly no longer lists",
    newest: (day: string) => `newest ${day}`,
    folderCount: (papers: number, kept: number) =>
      `${papers} ${papers === 1 ? "paper" : "papers"} · ${kept} kept`,
    venueCoverage: (accepted: number, sweeps: number) =>
      `of ${accepted} accepted · ${sweeps} ${sweeps === 1 ? "sweep" : "sweeps"}`,
    venueWords: (words: string[]) =>
      words.length
        ? `Words already swept: ${words.join(", ")}. venue_program has no cursor, so the same words bring back the same papers — a new sweep needs new words.`
        : "No match words recorded for this venue yet.",
    noMatch: (query: string) => `Nothing here matches “${query}”.`,
    search: "Search title, author, venue or why it was kept",
    clearSearch: "Clear",
    count: (papers: number, kept: number) =>
      `${papers} ${papers === 1 ? "paper" : "papers"}, ${kept} kept`,
    countOf: (shown: number, papers: number, kept: number) =>
      `${shown} of ${papers} ${papers === 1 ? "paper" : "papers"}, ${kept} kept`,
    times: (runs: number) => `scored in ${runs} runs`,
    beforeFlows: "before Paperly recorded flows",
    filters: { all: "All", kept: "Kept", dropped: "Not for me", unjudged: "Undecided" },
  },
  library: {
    add: (count: number) => `Add ${count} kept ${count === 1 ? "paper" : "papers"} to My Library`,
    confirmTitle: (count: number) =>
      `Add ${count} ${count === 1 ? "paper" : "papers"} to My Library?`,
    confirmBody: (path: string) =>
      `They go in **${path}**, tagged \`Paperly: kept\` and with the flow that found them, ` +
      "each with a short note saying why it was kept. Paperly looks each one up by its arXiv id " +
      "or DOI, so an open-access PDF comes with it; a paper you already have is filed there " +
      "rather than copied. Nothing is ever removed.",
    confirmAdd: "Add to My Library",
    addOne: "Add to My Library",
    confirmOneTitle: (title: string) => `Add “${title}” to My Library?`,
    alsoKeeps:
      "\n\nYou have not judged this paper yet, so adding it also marks it **Kept** — " +
      "the item carries that tag and a note saying why, and both have to be true.",
    cancel: "Cancel",
    busy: "Adding…",
    filed: (created: number, existing: number, path: string) =>
      [
        `Added ${created} to ${path}`,
        existing ? `${existing} already in your library were filed there too` : "",
      ]
        .filter(Boolean)
        .join("; ") + ".",
    failed: (titles: string[]) =>
      `${titles.length} could not be added: ${titles.join("; ")}`,
    dismiss: "Dismiss",
  },
  coverage: {
    lastRun: (when: string) => `Last run ${when}.`,
    willCover: (window: string) => `This run would cover the last ${window}.`,
    cover: "Cover instead",
    sinceLast: "Since the last run",
    days: (count: number) => `${count} days`,
    minutes: (count: number) => `${count} ${count === 1 ? "minute" : "minutes"}`,
    hours: (count: number) => `${count} ${count === 1 ? "hour" : "hours"}`,
  },
  venues: {
    withDecision: "With decision",
    volumeOnly: "Volume only",
    titlesOnly: "Titles only",
    blocked: "Cannot sweep",
    year: "Year",
    rankSource: (rank: string, ranking: string, measuredAt: string) =>
      `${ranking} ranks this conference ${rank}. Read from portal.core.edu.au on ${measuredAt}; ` +
      "Paperly keeps the table in its own code and never fetches it while you work.",
  },
  sweepSoFar: {
    scored: (scored: number, accepted: number, sweeps: number) =>
      `${scored} of ${accepted} accepted papers scored · ${sweeps} ${sweeps === 1 ? "sweep" : "sweeps"}`,
    scoredUnknown: (scored: number, sweeps: number) =>
      `${scored} ${scored === 1 ? "paper" : "papers"} scored · ${sweeps} ${sweeps === 1 ? "sweep" : "sweeps"} · ` +
      "the venue's own total was never read",
    never: "Never swept in this project. Any words are new ground.",
    words: "Words already spent",
    wordsWhy:
      "A sweep reads a slice: the same words always bring back the same papers, and Paperly now leaves those out. " +
      "New papers need words that are not here.",
  },
  schedule: {
    heading: "On a schedule",
    enable: "Run flows while I am away",
    hourLabel: "Daily digest at",
    dayLabel: "Weekly citations on",
    days: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    off: "Off. Nothing runs unless you press Run.",
    next: (flowName: string, when: string) => `Next: ${flowName}, ${when}.`,
    due: (flowName: string) => `${flowName} is due; it starts at the next check.`,
    gated: "Nothing leaves the research state while you are away: anything that needs your approval waits here for you.",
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
  projectDetails: "项目详情",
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
    read: "精读论文",
    "related-work": "相关工作",
    ideate: "空白与想法",
    experiment: "实验",
    draft: "起草",
  },
  flowGroups: {
    setup: "开始",
    find: "找论文",
    understand: "读与想",
    produce: "产出",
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
    ran: (when: string, papers: number) => `来自 ${when} 那次运行 · ${papers} 篇`,
    ranEmpty: (flowName: string, when: string) =>
      `${flowName}在 ${when} 运行过，没有发现新论文。这就是结果，而不是页面出错：它看到的都已评过分，或者没能通过噪声闸。`,
    empty: (flowName: string) => `还没有评分。请运行${flowName}。`,
    keep: "保留",
    drop: "不适合我",
    kept: "已保留",
    dropped: "已丢弃",
    undo: "撤销",
    inLibrary: "已在我的文库",
    undoKeepsLibrary: "撤销不会把论文从文库里拿走；真要删请在文库里删。",
    score: "总分",
    relevance: "相关性",
    quality: "质量",
    signal: "对你的意义",
    why: "原因",
    openSource: "在来源处打开",
  },
  corpus: {
    ...en.corpus,
    tab: "全部论文",
    heading: "全部论文",
    empty: "还没有给任何论文评过分。",
    undated: "没有记录日期",
    goneProject: "Paperly 已不再列出的项目",
    newest: (day: string) => `最近 ${day}`,
    folderCount: (papers: number, kept: number) => `${papers} 篇 · 已保留 ${kept} 篇`,
    venueCoverage: (accepted: number, sweeps: number) => `共 ${accepted} 篇录用 · 扫了 ${sweeps} 次`,
    venueWords: (words: string[]) =>
      words.length
        ? `已用过的检索词：${words.join("、")}。venue_program 没有游标，同样的词只会带回同样的论文，下一次扫描要换词。`
        : "这个会议还没有记录任何检索词。",
    noMatch: (query: string) => `没有符合“${query}”的论文。`,
    search: "搜索标题、作者、发表处，或保留它的理由",
    clearSearch: "清除",
    count: (papers: number, kept: number) => `${papers} 篇，已保留 ${kept} 篇`,
    countOf: (shown: number, papers: number, kept: number) =>
      `${papers} 篇中的 ${shown} 篇，已保留 ${kept} 篇`,
    times: (runs: number) => `被 ${runs} 次运行评过分`,
    beforeFlows: "在 Paperly 记录流程之前",
    filters: { all: "全部", kept: "已保留", dropped: "不适合我", unjudged: "未决定" },
  },
  library: {
    ...en.library,
    add: (count: number) => `把 ${count} 篇已保留的论文加入我的文库`,
    confirmTitle: (count: number) => `把 ${count} 篇论文加入我的文库？`,
    confirmBody: (path: string) =>
      `它们会放进 **${path}**，带上 \`Paperly: kept\` 标签和找到它们的流程标签，` +
      "每篇附一条简短的说明，写清楚当初为什么保留。Paperly 会用 arXiv 编号或 DOI 查一遍，开放获取的 PDF 会一起下载；" +
      "文库里已有的论文只会被归入该分类，不会复制一份。任何东西都不会被删除。",
    confirmAdd: "加入我的文库",
    addOne: "加入我的文库",
    confirmOneTitle: (title: string) => `把《${title}》加入我的文库？`,
    alsoKeeps:
      "\n\n这篇还没有判定，加入的同时会标记为 **已保留** —— " +
      "条目会带上该标签和一条说明，两者都必须属实。",
    cancel: "取消",
    busy: "正在加入…",
    filed: (created: number, existing: number, path: string) =>
      `已加入 ${created} 篇到 ${path}${existing ? `；另有 ${existing} 篇原本就在文库里，一并归类` : ""}。`,
    failed: (titles: string[]) => `${titles.length} 篇没能加入：${titles.join("；")}`,
    dismiss: "知道了",
  },
  coverage: {
    ...en.coverage,
    lastRun: (when: string) => `上次运行：${when}。`,
    willCover: (window: string) => `这次运行只会覆盖最近 ${window}。`,
    cover: "改为覆盖",
    sinceLast: "自上次运行以来",
    days: (count: number) => `${count} 天`,
    minutes: (count: number) => `${count} 分钟`,
    hours: (count: number) => `${count} 小时`,
  },
  venues: {
    withDecision: "含会议自己的评定",
    volumeOnly: "仅分卷，无评定",
    titlesOnly: "仅标题",
    blocked: "无法扫描",
    year: "年份",
    rankSource: (rank: string, ranking: string, measuredAt: string) =>
      `${ranking} 把这个会议评为 ${rank}。${measuredAt} 读自 portal.core.edu.au；这张表存在 Paperly 自己的代码里，运行时不会联网取。`,
  },
  sweepSoFar: {
    scored: (scored: number, accepted: number, sweeps: number) =>
      `已评 ${scored} 篇，共录用 ${accepted} 篇 · 扫了 ${sweeps} 次`,
    scoredUnknown: (scored: number, sweeps: number) => `已评 ${scored} 篇 · 扫了 ${sweeps} 次 · 没读到会议自己的总数`,
    never: "这个项目还没扫过它，任何检索词都是新的。",
    words: "已用过的检索词",
    wordsWhy: "一次扫描只看到一部分：同样的词只会带回同样的论文，Paperly 现在会把它们略过。要找到新论文就得换词。",
  },
  schedule: {
    ...en.schedule,
    heading: "定时运行",
    enable: "我离开时也运行流程",
    hourLabel: "每日摘要时间",
    dayLabel: "每周引用检查",
    days: ["周日", "周一", "周二", "周三", "周四", "周五", "周六"],
    off: "已关闭。只有你按下运行才会执行。",
    next: (flowName: string, when: string) => `下一次：${flowName}，${when}。`,
    due: (flowName: string) => `${flowName}已到时间，下一次检查时开始。`,
    gated: "你不在时，任何东西都不会离开研究状态：需要你批准的事项会留在这里等你。",
  },
  problem: "出了点问题",
  retry: "重试",
  close: "关闭",
};

export function researchStrings(isZh: boolean): ResearchStrings {
  return isZh ? zh : en;
}
