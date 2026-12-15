import { Alert } from "antd";
import { useEffect, useState } from "react";
import { questionnaireRequest } from "../api/questionnaire.js";
import { useI18n } from "../i18n/I18nContext.js";

type Assessment = { state: string; blockers: string[]; revision: number };
export function DraftAssessment({
  basePath,
  jobPath,
  revision,
}: {
  basePath: string;
  jobPath: string;
  revision: number;
}) {
  const { t, locale } = useI18n();
  const [assessment, setAssessment] = useState<Assessment>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setAssessment(undefined);
    setError("");
    void questionnaireRequest<{ assessment: Assessment }>(
      basePath,
      jobPath + "/assessment",
      "GET",
      undefined,
      controller.signal,
    )
      .then((value) => {
        if (!controller.signal.aborted) setAssessment(value.assessment);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(String(err));
      });
    return () => controller.abort();
  }, [basePath, jobPath, revision]);
  if (error) return <Alert type="warning" title={error} />;
  if (!assessment) return null;
  const states: Record<string, [string, string]> = {
    "working-files-saved": ["Working files saved", "已保存工作文件"],
    "draft-needed": ["Waiting for a draft", "等待草稿"],
    "review-needed": ["Review in the same session", "在当前会话中继续审查"],
    blocked: ["Needs work", "需要处理"],
    "ready-for-handoff": ["Ready for handoff", "可交接"],
    "awaiting-review": ["Awaiting review", "等待审核"],
    staged: ["Included in candidate", "已纳入候选包"],
    accepted: ["Accepted", "已采纳"],
    rejected: ["Returned", "已退回"],
    superseded: ["Inputs changed", "输入已变化"],
  };
  return (
    <Alert
      type={assessment.state === "blocked" ? "warning" : "info"}
      title={
        t("finding.handoff") +
        " · " +
        (states[assessment.state]?.[locale === "zh" ? 1 : 0] ??
          assessment.state)
      }
      description={
        assessment.blockers.length > 0 && (
          <ul>
            {assessment.blockers.map((message, i) => (
              <li key={i}>{message}</li>
            ))}
          </ul>
        )
      }
    />
  );
}
