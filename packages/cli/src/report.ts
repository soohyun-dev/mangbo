import type { SiteAssessment } from "../../core/src/assess.ts";
import type { AlarmKind } from "../../detectors/src/index.ts";

export interface FileAlarm {
  file: string;
  assessment: SiteAssessment;
}

/** 굴 지도: 이번 변경으로 diff 밖에서 새로 깨진 곳 */
export interface BurrowBreak {
  file: string;
  line: number;
  message: string;
  /** 이 파일까지 import로 이어지는 바뀐 파일 */
  cause: string;
  /** 바뀐 파일에서 이 파일까지 거쳐 온 파일들 (양 끝 제외). 직접 이어지면 비어 있다 */
  via?: string[];
}

/** 깨진 곳 한 줄: 거쳐 온 파일이 있으면 연쇄를 함께 보여 준다 */
export function breakLocation(typeBreak: BurrowBreak): string {
  const via = typeBreak.via?.length ? `  ← ${[...typeBreak.via].reverse().join(" ← ")}` : "";
  return `${typeBreak.file}:${typeBreak.line}${via}`;
}

export interface ReviewSummary {
  fileCount: number;
  /** 이번 변경에서 추가·수정된 줄 수 */
  changedLineCount: number;
  siteCount: number;
  alarms: FileAlarm[];
  burrowBreaks: BurrowBreak[];
  /** 경보가 아닌 안내 (예: 흐름 설정이 코드와 맞지 않음). push를 막지 않는다 */
  notices?: string[];
  elapsedMs: number;
}

/** 🦅 보안·유출 / 🐍 크래시·손상 / 🦂 잠복 */
const ALARM_LABELS: Record<AlarmKind, { icon: string; label: string }> = {
  sky: { icon: "🦅", label: "하늘 경보" },
  ground: { icon: "🐍", label: "땅 경보" },
  latent: { icon: "🦂", label: "잠복 경보" },
};

export function alarmLabel(alarm: AlarmKind): { icon: string; label: string } {
  return ALARM_LABELS[alarm];
}

/** 판정 근거: 구조로 확정했는지, 모델 투표로 확정했는지 */
export function decisionBasis(alarm: FileAlarm): string {
  const { assessment } = alarm;
  return assessment.decidedBy === "detector" ? "구조 확인" : `${assessment.votesCast}표 일치`;
}

function formatAlarm(alarm: FileAlarm): string {
  const { file, assessment } = alarm;
  const { icon, label } = alarmLabel(assessment.alarm);
  const how = decisionBasis(alarm);
  return [`${icon} ${label} — ${file}:${assessment.site.startLine}  (${how})`, `   ${assessment.failureScenario}`].join(
    "\n",
  );
}

export function criticalAlarms(summary: ReviewSummary): FileAlarm[] {
  return summary.alarms.filter((alarm) => alarm.assessment.severity === "critical");
}

/** push를 막을 경보가 있는가: 크리티컬 판정 경보 또는 굴 지도 경보 */
export function blocksPush(summary: ReviewSummary): boolean {
  return criticalAlarms(summary).length > 0 || summary.burrowBreaks.length > 0;
}

export function minorAlarms(summary: ReviewSummary): FileAlarm[] {
  return summary.alarms.filter((alarm) => alarm.assessment.severity === "minor");
}

const SHOWN_BREAK_LOCATIONS = 5;

/** 굴 지도 경보를 원인 파일별로 묶는다: 이름 하나를 바꿔 수십 곳이 깨져도 경보는 하나다 */
export function groupBreaksByCause(breaks: BurrowBreak[]): Map<string, BurrowBreak[]> {
  const groups = new Map<string, BurrowBreak[]>();
  const seen = new Set<string>();
  for (const typeBreak of breaks) {
    const key = `${typeBreak.file}:${typeBreak.line}:${typeBreak.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    groups.set(typeBreak.cause, [...(groups.get(typeBreak.cause) ?? []), typeBreak]);
  }
  return groups;
}

export function mostCommonMessage(breaks: BurrowBreak[]): string {
  const counts = new Map<string, number>();
  for (const { message } of breaks) counts.set(message, (counts.get(message) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

/** 굴 지도 경보: 컴파일러로 확정한 것이라 크리티컬이다 */
function formatBreakGroup(cause: string, breaks: BurrowBreak[]): string {
  const fileCount = new Set(breaks.map((typeBreak) => typeBreak.file)).size;
  const shown = breaks.slice(0, SHOWN_BREAK_LOCATIONS).map((typeBreak) => `   · ${breakLocation(typeBreak)}`);
  const rest = breaks.length - shown.length;
  return [
    `🐍 땅 경보 — ${cause}  (굴 지도)`,
    `   이번 변경으로 파일 ${fileCount}개, ${breaks.length}곳이 깨진다: ${mostCommonMessage(breaks)}`,
    ...shown,
    ...(rest > 0 ? [`   · 외 ${rest}곳`] : []),
  ].join("\n");
}

/** 경미한 경보: 실패해도 사용자 피드백만 빠지는 곳. 알아는 두되 push를 막지 않는다. */
function formatMinor({ file, assessment }: FileAlarm): string {
  return `   · ${file}:${assessment.site.startLine}  ${assessment.failureScenario}`;
}

/**
 * 망보의 보초 일지. 무전 보고처럼 짧게: 교대 → 경보 → 경미 → 마무리.
 * 크리티컬 경보가 없으면 "근무 이상 무" 한 줄로 끝낸다.
 */
export interface ReportOptions {
  /** 망보 말투. 끄면 아이콘·보초 일지 없이 담백한 목록 */
  persona: boolean;
  /** 무경보 연속 기록 (push 전 순찰에서만) */
  streak?: number;
}

/** 페르소나를 끈 담백한 보고 */
function formatPlain(summary: ReviewSummary): string {
  const critical = criticalAlarms(summary);
  const minor = minorAlarms(summary);
  const breakGroups = groupBreaksByCause(summary.burrowBreaks);
  const lines = [`파일 ${summary.fileCount}개, 변경 ${summary.changedLineCount}줄 검사.`];
  for (const notice of summary.notices ?? []) lines.push(`[안내] ${notice}`);
  for (const [cause, breaks] of breakGroups) {
    lines.push(`[크리티컬] ${cause} 변경으로 다른 파일 ${breaks.length}곳의 타입이 깨짐: ${mostCommonMessage(breaks)}`);
    for (const typeBreak of breaks.slice(0, SHOWN_BREAK_LOCATIONS)) lines.push(`  ${breakLocation(typeBreak)}`);
  }
  for (const { file, assessment } of critical) {
    lines.push(`[크리티컬] ${file}:${assessment.site.startLine} (${assessment.site.ruleId}) ${assessment.failureScenario}`);
  }
  for (const { file, assessment } of minor) {
    lines.push(`[경미] ${file}:${assessment.site.startLine} (${assessment.site.ruleId}) ${assessment.failureScenario}`);
  }
  const criticalCount = critical.length + breakGroups.size;
  lines.push(criticalCount > 0 ? `크리티컬 ${criticalCount}건.` : "크리티컬 없음.");
  return lines.join("\n");
}

/**
 * 망보의 보초 일지. 무전 보고처럼 짧게: 교대 → 경보 → 경미 → 마무리.
 * 크리티컬 경보가 없으면 "근무 이상 무"와 무경보 연속 기록으로 끝낸다.
 */
export function formatReport(summary: ReviewSummary, options: ReportOptions = { persona: true }): string {
  if (!options.persona) return formatPlain(summary);
  const seconds = (summary.elapsedMs / 1000).toFixed(0);
  const patrol = `🌅 교대 완료. 파일 ${summary.fileCount}개, 변경 ${summary.changedLineCount}줄 순찰. (${seconds}초)`;
  const critical = criticalAlarms(summary);
  const minor = minorAlarms(summary);
  const breakGroups = groupBreaksByCause(summary.burrowBreaks);
  const criticalCount = critical.length + breakGroups.size;

  const lines = [patrol];
  for (const notice of summary.notices ?? []) lines.push(`⚠️  ${notice}`);
  for (const [cause, breaks] of breakGroups) lines.push("", formatBreakGroup(cause, breaks));
  if (critical.length > 0) lines.push("", ...critical.map(formatAlarm));
  if (minor.length > 0) {
    lines.push("", `📝 경미 ${minor.length}건 — 실패해도 피드백만 빠지는 곳. push는 막지 않는다.`, ...minor.map(formatMinor));
  }
  lines.push("");
  if (criticalCount > 0) {
    lines.push(`🚨 경보 ${criticalCount}건. 그 외 이상 없음.`);
  } else {
    const streak = options.streak ? ` (무경보 ${options.streak}번째 순찰)` : "";
    lines.push(`🌙 망보 근무 이상 무. 굴은 안전하다.${streak}`);
  }
  return lines.join("\n");
}
