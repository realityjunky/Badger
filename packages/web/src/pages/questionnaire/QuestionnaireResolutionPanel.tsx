import type {
  Question,
  QuestionnaireView,
  SkillQuestionnaireOption,
} from "../../api/questionnaire.js";
import { QuestionResolution } from "./QuestionResolution.js";

export function QuestionnaireResolutionPanel({
  question,
  view,
  path,
  basePath,
  reload,
  skillVersions,
}: {
  question: Question;
  view: QuestionnaireView;
  path: string;
  basePath: string;
  reload: () => Promise<unknown>;
  skillVersions: SkillQuestionnaireOption[];
}) {
  return (
    <QuestionResolution
      key={`${question.id}:${question.revision}:${question.resolutionRevision}`}
      question={question}
      view={view}
      path={path}
      basePath={basePath}
      reload={reload}
      skillVersions={skillVersions}
    />
  );
}
