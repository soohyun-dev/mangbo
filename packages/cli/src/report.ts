import type { SiteAssessment } from "../../core/src/assess.ts";

export interface FileAlarm {
  file: string;
  assessment: SiteAssessment;
}

export interface ReviewSummary {
  fileCount: number;
  /** 이번 변경에서 추가·수정된 줄 수 */
  changedLineCount: number;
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
  return [`${icon} ${label} — ${file}:${assessment.site.startLine}  (${how})`, `   ${assessment.failureScenario}`].join(
    "\n",
  );
}

export function criticalAlarms(summary: ReviewSummary): FileAlarm[] {
  return summary.alarms.filter((alarm) => alarm.assessment.severity === "critical");
}

function minorAlarms(summary: ReviewSummary): FileAlarm[] {
  return summary.alarms.filter((alarm) => alarm.assessment.severity === "minor");
}

/** 경미한 경보: 실패해도 사용자 피드백만 빠지는 곳. 알아는 두되 push를 막지 않는다. */
function formatMinor({ file, assessment }: FileAlarm): string {
  return `   · ${file}:${assessment.site.startLine}  ${assessment.failureScenario}`;
}

/**
 * 망보의 보초 일지. 무전 보고처럼 짧게: 교대 → 경보 → 경미 → 마무리.
 * 크리티컬 경보가 없으면 "근무 이상 무" 한 줄로 끝낸다.
 */
export function formatReport(summary: ReviewSummary): string {
  const seconds = (summary.elapsedMs / 1000).toFixed(0);
  const patrol = `🌅 교대 완료. 파일 ${summary.fileCount}개, 변경 ${summary.changedLineCount}줄 순찰. (${seconds}초)`;
  const critical = criticalAlarms(summary);
  const minor = minorAlarms(summary);

  const lines = [patrol];
  if (critical.length > 0) lines.push("", ...critical.map(formatAlarm));
  if (minor.length > 0) {
    lines.push("", `📝 경미 ${minor.length}건 — 실패해도 피드백만 빠지는 곳. push는 막지 않는다.`, ...minor.map(formatMinor));
  }
  lines.push("");
  lines.push(
    critical.length > 0
      ? `🚨 경보 ${critical.length}건. 그 외 이상 없음.`
      : "🌙 망보 근무 이상 무. 굴은 안전하다.",
  );
  return lines.join("\n");
}
