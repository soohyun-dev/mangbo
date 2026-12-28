import type { GeneralReview } from "../../core/src/generalReview.ts";
import type { SiteAssessment } from "../../core/src/assess.ts";
import type { AlarmKind, Language } from "../../detectors/src/index.ts";
import { messages } from "./messages.ts";

export interface FileAlarm {
  file: string;
  assessment: SiteAssessment;
}

/** 흐름 점검: 이번 변경으로 diff 밖에서 새로 깨진 곳 */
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
  /** 모델 답이 깨져 판정하지 못한 지점 수. 있으면 "고쳐졌다"고 판단하지 않는다 */
  unjudged?: number;
  /** 모델 없이 순찰해 확인하지 못한 지점 수 */
  unasked?: number;
  /** 전반 리뷰: PR 요약·파일별 설명·리뷰 의견. push를 막지 않는다 */
  review?: GeneralReview;
  elapsedMs: number;
}

/** 🦅 보안·유출 / 🐍 크래시·손상 / 🦂 잠복 */
const ALARM_ICONS: Record<AlarmKind, string> = { sky: "🦅", ground: "🐍", latent: "🦂" };

export function alarmLabel(alarm: AlarmKind, language: Language): { icon: string; label: string } {
  return { icon: ALARM_ICONS[alarm], label: messages(language).alarmLabel[alarm] };
}

/** 판정 근거: 구조로 확정했는지, 모델 투표로 확정했는지 */
export function decisionBasis(alarm: FileAlarm, language: Language): string {
  const { assessment } = alarm;
  const text = messages(language);
  return assessment.decidedBy === "detector" ? text.decidedByStructure : text.votes(assessment.votesCast);
}

function formatAlarm(alarm: FileAlarm, language: Language): string {
  const { file, assessment } = alarm;
  const { icon, label } = alarmLabel(assessment.alarm, language);
  const how = decisionBasis(alarm, language);
  return [`${icon} ${label} — ${file}:${assessment.site.startLine}  (${how})`, `   ${assessment.failureScenario}`].join(
    "\n",
  );
}

export function criticalAlarms(summary: ReviewSummary): FileAlarm[] {
  return summary.alarms.filter((alarm) => alarm.assessment.severity === "critical");
}

/** push를 막을 경보가 있는가: 크리티컬 판정 경보 또는 흐름 점검 경보 */
export function blocksPush(summary: ReviewSummary): boolean {
  return criticalAlarms(summary).length > 0 || summary.burrowBreaks.length > 0;
}

export function minorAlarms(summary: ReviewSummary): FileAlarm[] {
  return summary.alarms.filter((alarm) => alarm.assessment.severity === "minor");
}

const SHOWN_BREAK_LOCATIONS = 5;

/** 흐름 점검 경보를 원인 파일별로 묶는다: 이름 하나를 바꿔 수십 곳이 깨져도 경보는 하나다 */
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

/** 흐름 점검 경보: 컴파일러로 확정한 것이라 크리티컬이다 */
function formatBreakGroup(cause: string, breaks: BurrowBreak[], language: Language): string {
  const text = messages(language);
  const fileCount = new Set(breaks.map((typeBreak) => typeBreak.file)).size;
  const shown = breaks.slice(0, SHOWN_BREAK_LOCATIONS).map((typeBreak) => `   · ${breakLocation(typeBreak)}`);
  const rest = breaks.length - shown.length;
  return [
    `🐍 ${text.alarmLabel.ground} — ${cause}  (${text.burrowMap})`,
    `   ${text.breakSummary(fileCount, breaks.length, mostCommonMessage(breaks))}`,
    ...shown,
    ...(rest > 0 ? [`   · ${text.morePlaces(rest)}`] : []),
  ].join("\n");
}

/** 경미한 경보: 알아는 두되 push를 막지 않는다 (피드백만 빠지는 실패, 알리고 다시 던지는 실패, 일부러 기다리지 않는 호출 등). */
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
  /** 보고 언어. 기본 한국어 */
  language?: Language;
}

/** 페르소나를 끈 담백한 보고 */
function formatPlain(summary: ReviewSummary, language: Language): string {
  const text = messages(language);
  const critical = criticalAlarms(summary);
  const minor = minorAlarms(summary);
  const breakGroups = groupBreaksByCause(summary.burrowBreaks);
  const lines = [text.plainChecked(summary.fileCount, summary.changedLineCount)];
  for (const notice of summary.notices ?? []) lines.push(`[${text.plainNotice}] ${notice}`);
  for (const [cause, breaks] of breakGroups) {
    lines.push(`[${text.plainCritical}] ${text.plainBreak(cause, breaks.length, mostCommonMessage(breaks))}`);
    for (const typeBreak of breaks.slice(0, SHOWN_BREAK_LOCATIONS)) lines.push(`  ${breakLocation(typeBreak)}`);
  }
  for (const { file, assessment } of critical) {
    lines.push(`[${text.plainCritical}] ${file}:${assessment.site.startLine} (${assessment.site.ruleId}) ${assessment.failureScenario}`);
  }
  for (const { file, assessment } of minor) {
    lines.push(`[${text.plainMinor}] ${file}:${assessment.site.startLine} (${assessment.site.ruleId}) ${assessment.failureScenario}`);
  }
  for (const comment of summary.review?.comments ?? []) {
    lines.push(`[${text.reviewCategory[comment.category]}] ${comment.file}:${comment.line} ${comment.body}`);
  }
  lines.push(text.plainTotal(critical.length + breakGroups.size));
  return lines.join("\n");
}

/**
 * 망보의 보초 일지. 무전 보고처럼 짧게: 교대 → 경보 → 경미 → 마무리.
 * 크리티컬 경보가 없으면 "근무 이상 무"와 무경보 연속 기록으로 끝낸다.
 */
/** 터미널용 전반 리뷰: 요약 한 단락과 의견 목록 (파일 표는 PR 코멘트에만) */
function formatGeneralReview(review: GeneralReview, language: Language): string[] {
  const text = messages(language);
  const lines: string[] = [];
  if (review.overview) lines.push("", text.reviewSummaryTitle, `   ${review.overview}`);
  if (review.comments.length === 0) {
    // 의견을 묻지 않았으면 "의견 없음"도 말하지 않는다: 살펴본 것처럼 보인다
    if (review.commented) lines.push("", text.reviewNoComments);
    return lines;
  }
  lines.push("", text.reviewCommentsTitle(review.comments.length));
  for (const comment of review.comments) {
    lines.push(`   ${comment.file}:${comment.line} [${text.reviewCategory[comment.category]} · ${text.reviewImportance[comment.importance]}] ${comment.body}`);
    if (comment.suggestion) lines.push(...comment.suggestion.split("\n").map((line) => `      ↳ ${line}`));
  }
  return lines;
}

export function formatReport(summary: ReviewSummary, options: ReportOptions = { persona: true }): string {
  const language = options.language ?? "ko";
  if (!options.persona) return formatPlain(summary, language);
  const text = messages(language);
  const seconds = (summary.elapsedMs / 1000).toFixed(0);
  const patrol = `${text.patrol(summary.fileCount, summary.changedLineCount)} ${text.seconds(seconds)}`;
  const critical = criticalAlarms(summary);
  const minor = minorAlarms(summary);
  const breakGroups = groupBreaksByCause(summary.burrowBreaks);
  const criticalCount = critical.length + breakGroups.size;

  const lines = [patrol];
  for (const notice of summary.notices ?? []) lines.push(`⚠️  ${notice}`);
  for (const [cause, breaks] of breakGroups) lines.push("", formatBreakGroup(cause, breaks, language));
  if (critical.length > 0) lines.push("", ...critical.map((alarm) => formatAlarm(alarm, language)));
  if (minor.length > 0) lines.push("", text.minorHeader(minor.length), ...minor.map(formatMinor));
  if (summary.review) lines.push(...formatGeneralReview(summary.review, language));
  lines.push("");
  if (criticalCount > 0) {
    lines.push(text.alarmTotal(criticalCount));
  } else {
    lines.push(options.streak ? `${text.allQuiet} ${text.streak(options.streak)}` : text.allQuiet);
  }
  return lines.join("\n");
}
