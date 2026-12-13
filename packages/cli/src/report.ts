import type { SiteAssessment } from "../../core/src/assess.ts";

export interface FileAlarm {
  file: string;
  assessment: SiteAssessment;
}

export interface ReviewSummary {
  fileCount: number;
  siteCount: number;
  alarms: FileAlarm[];
  elapsedMs: number;
}

/** 🦅 보안·유출 / 🐍 크래시·손상 / 🦂 잠복 */
const RULE_ALARMS: Record<string, { icon: string; label: string }> = {
  "html-injection": { icon: "🦅", label: "하늘 경보" },
  "unhandled-promise": { icon: "🐍", label: "땅 경보" },
  "effect-cleanup": { icon: "🦂", label: "잠복 경보" },
};

function formatAlarm({ file, assessment }: FileAlarm): string {
  const { icon, label } = RULE_ALARMS[assessment.site.ruleId] ?? { icon: "🐍", label: "땅 경보" };
  const how = assessment.decidedBy === "detector" ? "구조 확인" : `${assessment.votesCast}표 일치`;
  return [
    `${icon} ${label} — ${file}:${assessment.site.startLine}  [${assessment.site.ruleId} · ${how}]`,
    `   ${assessment.failureScenario}`,
  ].join("\n");
}

export function formatReport(summary: ReviewSummary): string {
  const seconds = (summary.elapsedMs / 1000).toFixed(0);
  const patrol = `🌅 교대 완료. 파일 ${summary.fileCount}개, 의심 지점 ${summary.siteCount}개 순찰. (${seconds}초)`;

  if (summary.alarms.length === 0) {
    return `${patrol}\n🌙 망보 근무 이상 무.`;
  }
  return [
    patrol,
    "",
    ...summary.alarms.map(formatAlarm),
    "",
    `🚨 경보 ${summary.alarms.length}건.`,
  ].join("\n");
}
