import type { ReviewSummary } from "./report.ts";
import { blocksPush } from "./report.ts";

/** `--json` 출력의 모양. 에이전트·스크립트가 읽는다: 필드를 지우거나 뜻을 바꾸면 schema를 올린다 */
export const JSON_SCHEMA = 1;

export interface JsonAlarm {
  file: string;
  line: number;
  endLine: number;
  rule: string;
  /** sky: 보안·유출, ground: 크래시·손상, latent: 레이스·누수 */
  kind: string;
  /** critical은 push를 막고, minor는 알리기만 한다 */
  severity: string;
  /** structure: 코드 구조로 확정, model: 모델 투표로 확정 */
  decidedBy: "structure" | "model";
  message: string;
}

export interface JsonReport {
  schema: number;
  /** 크리티컬 경보나 흐름 점검 경보가 있으면 true. 종료 코드 1과 같다 */
  blocked: boolean;
  files: number;
  changedLines: number;
  alarms: JsonAlarm[];
  /** 흐름 점검: 이번 변경으로 diff 밖에서 깨진 곳. 모두 critical */
  breaks: { file: string; line: number; message: string; cause: string; via: string[] }[];
  notices: string[];
  /** 모델 없이 순찰해 확인하지 못한 지점, 모델 답이 깨져 판정하지 못한 지점 */
  unchecked: number;
  unjudged: number;
  review?: {
    overview: string;
    files: { file: string; change: string }[];
    comments: { file: string; line: number; category: string; importance: string; body: string; suggestion?: string }[];
  };
  elapsedMs: number;
}

/** 순찰 결과를 기계가 읽는 모양으로. 경보 문장은 보고 언어를 따른다 */
export function jsonReport(summary: ReviewSummary): JsonReport {
  return {
    schema: JSON_SCHEMA,
    blocked: blocksPush(summary),
    files: summary.fileCount,
    changedLines: summary.changedLineCount,
    alarms: summary.alarms.map(({ file, assessment }) => ({
      file,
      line: assessment.site.startLine,
      endLine: assessment.site.endLine,
      rule: assessment.site.ruleId,
      kind: assessment.alarm,
      severity: assessment.severity,
      decidedBy: assessment.decidedBy === "detector" ? "structure" : "model",
      message: assessment.failureScenario,
    })),
    breaks: summary.burrowBreaks.map(({ file, line, message, cause, via }) => ({ file, line, message, cause, via: via ?? [] })),
    notices: summary.notices ?? [],
    unchecked: summary.unasked ?? 0,
    unjudged: summary.unjudged ?? 0,
    review: summary.review && {
      overview: summary.review.overview,
      files: summary.review.files.map(({ file, change }) => ({ file, change })),
      comments: summary.review.comments.map(({ file, line, category, importance, body, suggestion }) => ({ file, line, category, importance, body, ...(suggestion ? { suggestion } : {}) })),
    },
    elapsedMs: summary.elapsedMs,
  };
}
