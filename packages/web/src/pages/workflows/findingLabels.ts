import type {
  AuthoringLaneFinding,
  FindingDisposition,
} from "@realityjunky/badger";

export const findingLabels = {
  en: {
    findings: "Findings",
    writerFindings: "Findings from this writer job",
    allFindings: "Show all package findings",
    mapBehavior: "Edit workflow map",
    mapPrompt: "Copy map change prompt",
    allAreas: "All destinations",
    reportedBy: "Reported by",
    laneScript: "Script",
    laneReference: "Reference",
    lanePause: "Pause points",
    laneEntry: "Entry Skill",
    laneCore: "Skill Core (node guidance)",
    laneReview: "Package reviewer",
    mappedPlan: "Workflow map",
    work: "Agent jobs",
    group: "Edit next step",
    draft: "Ask agent to group findings",
    subject: "Short name",
    target: "Target",
    authority: "Reason for this change",
    acceptance: "What should happen",
    route: "Next action",
    due: "Evidence needed by",
    dependency: "Wait for evidence from",
    signed: "Use a signed checker receipt",
    node: "Checker Node ID",
    requirement: "Verification requirement ID",
    replace: "Use individual finding assignments",
    repair: "Earlier Plan repair",
    save: "Save next step",
    dispatch: "Dispatch ready work",
    verify: "Verify adopted changes",
    review: "Review result",
    adopt: "Accept result",
    confirm: "Confirm",
    cancel: "Cancel",
    reason: "Reason",
    dismiss: "No longer applicable",
    reopen: "Reopen",
    refresh: "Refresh",
    link: "Group with a reviewed finding",
    new: "Use this finding",
    back: "Return to agent",
    plan: "Plan",
    implementation: "Implementation",
    verification: "Verification",
    lane: "Authoring lane",
    question: "Questionnaire",
    sources: "Sources",
    dossier: "Workflow evidence",
    proposal: "Proposal",
    badger: "Badger issue",
    history: "Earlier report",
    suggested: "Suggested",
    open: "Reviewed",
    "awaiting-evidence": "Awaiting evidence",
    verified: "Verified",
    recheck: "Recheck required",
    "not-applicable": "No longer applicable",
    resolved: "File version (SHA-256)",
    emptyFiles: "No files currently match this target.",
    skill: "Package source",
    local: "Package implementation files",
    adoptSource: "Adopt Skill version",
    what: "What was reported",
    area: "Where to act",
    next: "Next step",
    expected: "What should happen",
    when: "When proof is needed",
    unassigned: "Still to be decided",
    noPlan:
      "Ask the agent to propose who should handle this and how to check it.",
    noExpected: "The agent can propose a check.",
    ask: "Draft question",
    openQuestion: "Open in Questionnaire",
    sourceAction: "Open Sources",
    openSkill: "Open pinned Skill",
    saveQuestion: "Save draft and open Questionnaire",
    questionEffect:
      "Saving adds an open question to this workflow. Badger withdraws the current candidate and closes its pending authoring jobs when its inputs change. Resolve the questions and build once after updating the map.",
    evidenceAction: "Open workflow evidence",
    proposalAction: "Open proposal",
    info: "How to use Findings",
    currentBuild: "This build",
    earlierBuild: "Earlier build",
    report: "Report",
    item: "Item",
    raw: "Technical details",
    proof: "Evidence",
    filesHelp:
      "This identifies the exact file or set of files a check applies to. The check result is recorded separately.",
    emptyBuild: "No findings in this build.",
    historyJobs: "Finished jobs",
    related: "Findings in this job",
    queuedHelp: "Copy the prompt into your connected agent to start this job.",
    claimedHelp: "The agent is working on this job.",
    submittedHelp: "The agent has returned a draft for your review.",
    cancelJob: "Cancel queued job",
    cancelText:
      "Cancel this grouping job? The original reports stay available.",
    jobFeedback: "Agent jobs for this request",
    groupJob: "Group findings",
    implJob: "Make a package change",
    verifyJob: "Check the change",
    planJob: "Revise the Plan",
    laneJob: "Revise the lane report",
    reviewJob: "Review the package",
    queue: "Waiting for an agent",
    claimed: "In progress",
    submitted: "Ready for review",
    accepted: "Accepted",
    cancelled: "Cancelled",
    rejected: "Returned",
    viewJob: "View job",
    selection: "Selected",
    asReported: "Reported destination",
    jobId: "Job ID",
    showSources: "Source reports",
    groupHelp:
      "With nothing selected, the agent groups all new findings shown here.",
    fileChanges: "File changes",
    tests: "Checks performed",
    environment: "Test environment",
    fixture: "Test input",
    outcome: "Check result",
    currentRevision: "Latest report",
    more: "More options",
    questionHint:
      "Review the draft and its map field in Questionnaire, then publish the round.",
    queuedCancelDone: "Grouping job cancelled.",
    noFilesChange: "No files changed.",
    afterApprove: "Review the proposed groups before accepting them.",
    dueAssembly: "Before assembly",
    dueReview: "Before release review",
    dueRun: "Before the affected step runs",
    duePending: "Choose a next step first",
    checkReason: "Why",
    approvedMessage: "Next step saved.",
    moreReports: "Include earlier builds",
    whyOpen: "Review the source Skill and its evidence.",
    whyPlan: "Update the rule that controls the workflow.",
    whyImpl: "Have an agent prepare the file changes.",
    whyVerify: "Have an agent check the candidate and return evidence.",
    whyLane: "Have the author revise the lane’s instructions.",
    whyDossier: "Update the evidence the workflow relies on.",
    whyProposal: "Review the proposal that defines the build.",
    whyBadger: "Track this as a Badger platform issue.",
    whyDone: "See the result and its source reports.",
  },
  zh: {
    findings: "待解决问题",
    writerFindings: "本次编写任务的问题",
    allFindings: "查看工作流包的全部问题",
    mapBehavior: "编辑工作流映射",
    mapPrompt: "复制映射修改提示词",
    allAreas: "全部处理位置",
    reportedBy: "提出者",
    laneScript: "脚本",
    laneReference: "参考资料",
    lanePause: "暂停点",
    laneEntry: "入口 Skill",
    laneCore: "Skill Core（节点指引）",
    laneReview: "工作流包审核",
    mappedPlan: "工作流映射",
    work: "Agent 任务",
    group: "编辑处理方式",
    draft: "请 Agent 整理问题",
    subject: "问题",
    target: "目标",
    authority: "依据或引用",
    acceptance: "验收条件",
    route: "下一步",
    due: "证据期限",
    dependency: "依赖的问题",
    signed: "使用签名的检查回执",
    node: "检查节点 ID",
    requirement: "验证要求 ID",
    replace: "改为按问题派发",
    repair: "先前的计划修复",
    save: "保存处理方式",
    dispatch: "派发已就绪工作",
    verify: "验证已采纳的变更",
    review: "审核结果",
    adopt: "接受结果",
    confirm: "确认",
    cancel: "取消",
    reason: "原因",
    dismiss: "不再适用",
    reopen: "重新打开",
    refresh: "刷新",
    link: "关联已有问题",
    new: "创建问题",
    back: "退回给 Agent",
    plan: "计划",
    implementation: "实现",
    verification: "验证",
    lane: "编写分道",
    question: "问卷",
    sources: "来源",
    dossier: "工作流证据",
    proposal: "提案",
    badger: "Badger 问题",
    history: "较早的报告",
    suggested: "建议",
    open: "已审核",
    "awaiting-evidence": "待补证据",
    verified: "已验证",
    recheck: "需重新验证",
    "not-applicable": "不再适用",
    resolved: "文件版本（SHA-256）",
    emptyFiles: "目前没有文件符合这个目标。",
    skill: "软件包来源",
    local: "软件包实现文件",
    adoptSource: "采用技能版本",
    what: "报告内容",
    area: "处理位置",
    next: "下一步",
    expected: "预期结果",
    when: "需要证据的时间",
    unassigned: "待确定",
    noPlan: "请 Agent 建议由谁处理，以及如何检查。",
    noExpected: "由 Agent 建议检查方法。",
    ask: "起草问题",
    openQuestion: "在问卷中打开",
    sourceAction: "打开来源",
    openSkill: "打开固定的 Skill 版本",
    saveQuestion: "保存草稿并打开问卷",
    questionEffect:
      "保存后工作流会新增一个待解决的问题。输入发生变化时，Badger 会撤回当前候选包并关闭其待处理的编写任务。请统一处理问题、更新映射，再重新构建一次。",
    evidenceAction: "打开工作流证据",
    proposalAction: "打开提案",
    info: "问题处理指南",
    currentBuild: "本次构建",
    earlierBuild: "较早构建",
    report: "报告",
    item: "条目",
    raw: "技术详情",
    proof: "证据",
    filesHelp: "这是检查所针对的文件或文件集合的唯一标识。检查结果另行记录。",
    emptyBuild: "本次构建暂无问题。",
    historyJobs: "已结束的任务",
    related: "此任务涉及的问题",
    queuedHelp: "复制提示词并交给已连接的 Agent，即可启动此任务。",
    claimedHelp: "Agent 正在处理此任务。",
    submittedHelp: "Agent 已提交草稿，等待您的审核。",
    cancelJob: "取消待领取任务",
    cancelText: "取消此整理任务？原报告仍可查看。",
    jobFeedback: "本次请求对应的 Agent 任务",
    groupJob: "整理问题",
    implJob: "修改工作流包",
    verifyJob: "验证变更",
    planJob: "修改计划",
    laneJob: "修改分道报告",
    reviewJob: "审核工作流包",
    queue: "等待 Agent 领取",
    claimed: "处理中",
    submitted: "待审核",
    accepted: "已采纳",
    cancelled: "已取消",
    rejected: "已退回",
    viewJob: "查看任务",
    selection: "已选择",
    asReported: "报告建议的处理位置",
    jobId: "任务标识",
    showSources: "来源报告",
    groupHelp: "未勾选时，Agent 会整理当前显示的所有新问题。",
    fileChanges: "文件变更",
    tests: "已执行的检查",
    environment: "测试环境",
    fixture: "测试输入",
    outcome: "检查结果",
    currentRevision: "最新报告",
    more: "更多操作",
    questionHint: "请在问卷中核对草稿和映射字段，然后发布轮次。",
    queuedCancelDone: "已取消整理任务。",
    noFilesChange: "没有文件变更。",
    afterApprove: "请核对分组和建议后再采纳。",
    dueAssembly: "组装前",
    dueReview: "发布审核前",
    dueRun: "执行相应步骤前",
    duePending: "请先确定下一步",
    checkReason: "原因",
    approvedMessage: "已保存处理方式。",
    moreReports: "包含较早构建",
    whyOpen: "检查源 Skill 及其证据。",
    whyPlan: "更新控制工作流行为的规则。",
    whyImpl: "委托 Agent 准备文件变更。",
    whyVerify: "委托 Agent 检查候选包并提交证据。",
    whyLane: "委托编写 Agent 修改分道说明。",
    whyDossier: "更新工作流所依据的证据。",
    whyProposal: "审核定义此次构建的提案。",
    whyBadger: "作为 Badger 平台问题跟踪。",
    whyDone: "查看处理结果及来源报告。",
  },
};
export type FindingWords = typeof findingLabels.en;
type Status =
  | "suggested"
  | "open"
  | "awaiting-evidence"
  | "verified"
  | "recheck"
  | "not-applicable";
export type FindingQuestion = {
  question: string;
  observationId?: string;
  manualId?: string;
  questionId?: string;
};
export type Finding = {
  questionChoices?: FindingQuestion[];
  id: string;
  problem: string;
  status: Status;
  subjectHash: string | null;
  fileCount: number | null;
  work_revision: number;
  reviewed: boolean;
  dismissal: string | null;
  disposition: FindingDisposition | null;
};
export type Observation = {
  built_at?: string;
  reported_at?: string;
  priorRepairs?: { jobId: string; status: string; explanation: string }[];
  result_hash?: string;
  id: string;
  lane: string;
  ordinal: number;
  job_id: string;
  package_id: string;
  finding: AuthoringLaneFinding;
  current: boolean;
  finding_ids: string[];
};
export type Work = {
  source_candidate?: {
    skillId: string;
    hash: string;
    candidateHash: string;
    purpose: string;
    revision: number;
  } | null;
  id: string;
  kind: string;
  status: string;
  revision: number;
  result: Record<string, unknown> | null;
  finding_ids: string[];
};
export type View = {
  manualQuestions?: { findingId: string; question: string }[];
  conversation?: {
    id: string;
    findingId: string;
    action: "answer" | "defer" | "instruct";
    question: string;
    text: string | null;
    workRevision: number;
  }[];
  packageId: string | null;
  questions: {
    findingId: string;
    roundId: string;
    questionId: string;
    workRevision: number;
  }[];
  laneTargets: { id: string; targets: string[] }[];
  pins: { id: string; hash: string; name: string }[];
  existingRepairs: { id: string; status: string; revision: number }[];
  hash: string;
  findings: Finding[];
  observations: Observation[];
  work: Work[];
};
