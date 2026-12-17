import {
  alarmLabel,
  type BurrowBreak,
  criticalAlarms,
  decisionBasis,
  type FileAlarm,
  groupBreaksByCause,
  minorAlarms,
  mostCommonMessage,
  type ReviewSummary,
} from "./report.ts";
import type { Language } from "../../detectors/src/index.ts";
import type { GeneralReview, ReviewComment } from "../../core/src/generalReview.ts";
import { messages } from "./messages.ts";
import { type PatrolChange, type PatrolRecord, stateComment } from "./followUp.ts";

/** 망보가 남긴 코멘트를 알아보는 표시: 다시 돌리면 새 코멘트 대신 이 코멘트를 갱신한다 */
export const COMMENT_MARKER = "<!-- mangbo-review -->";

const SHOWN_BREAK_LOCATIONS = 5;

/** 순찰 결과의 단계: 크리티컬이 있으면 경보, 경미만 있으면 미세경고, 아무것도 없으면 안전 */
export type PatrolState = "alert" | "warning" | "safe";

/** 단계별 망보 그림. 저장소의 이미지를 쓰므로 어느 저장소의 PR 코멘트에서도 보인다 */
const STATE_IMAGE_BASE = "https://raw.githubusercontent.com/soohyun-dev/mangbo/main/assets/states";

export function patrolState(criticalCount: number, minorCount: number): PatrolState {
  if (criticalCount > 0) return "alert";
  return minorCount > 0 ? "warning" : "safe";
}

function stateImage(state: PatrolState, alt: string): string {
  return `<img src="${STATE_IMAGE_BASE}/${state}.png" alt="${alt}" width="110" align="right" />`;
}

/** 코드 위치 링크를 만든다. 저장소 주소를 모르면 위치만 쓴다. */
export type LocationLink = (file: string, line: number) => string;

export function blobLink(repositoryUrl: string, commit: string): LocationLink {
  return (file, line) => `[\`${file}:${line}\`](${repositoryUrl}/blob/${commit}/${file}#L${line})`;
}

export const plainLocation: LocationLink = (file, line) => `\`${file}:${line}\``;

function alarmBlock(alarm: FileAlarm, link: LocationLink, language: Language): string {
  const { icon, label } = alarmLabel(alarm.assessment.alarm, language);
  const where = link(alarm.file, alarm.assessment.site.startLine);
  return `**${icon} ${label}** — ${where} · ${decisionBasis(alarm, language)}\n> ${alarm.assessment.failureScenario}`;
}

/** 거쳐 온 파일들: 깨진 곳에서 원인 쪽으로 */
function viaText(typeBreak: BurrowBreak): string {
  if (!typeBreak.via?.length) return "";
  return ` ← ${[...typeBreak.via].reverse().map((file) => `\`${file}\``).join(" ← ")}`;
}

function breakBlock(cause: string, breaks: BurrowBreak[], link: LocationLink, language: Language): string {
  const text = messages(language);
  const fileCount = new Set(breaks.map((typeBreak) => typeBreak.file)).size;
  const shown = breaks.slice(0, SHOWN_BREAK_LOCATIONS).map((typeBreak) => `- ${link(typeBreak.file, typeBreak.line)}${viaText(typeBreak)}`);
  const rest = breaks.length - shown.length;
  return [
    `**🐍 ${text.alarmLabel.ground} (${text.burrowMap})** — \`${cause}\``,
    `> ${text.breakSummary(fileCount, breaks.length, mostCommonMessage(breaks))}`,
    "",
    ...shown,
    ...(rest > 0 ? [`- ${text.morePlaces(rest)}`] : []),
  ].join("\n");
}

function tableCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n+/g, " ");
}

/** 전반 리뷰 요약: 전체 설명과 접어 둔 파일별 변경 표 */
function reviewSummaryBlock(review: GeneralReview, language: Language): string | undefined {
  const text = messages(language);
  if (!review.overview && review.files.length === 0) return undefined;
  const rows = review.files.map(
    (file) => `| \`${tableCell(file.file)}\` <sub>+${file.added} −${file.removed}</sub> | ${tableCell(file.change || "—")}${review.skippedFiles.includes(file.file) ? ` <sub>${text.reviewLargeFile}</sub>` : ""} |`,
  );
  return [
    `### ${text.reviewSummaryTitle}`,
    ...(review.overview ? [review.overview] : []),
    "",
    `<details><summary>${text.reviewFiles(review.files.length)}</summary>`,
    "",
    `| ${text.reviewFileHeader} | ${text.reviewChangeHeader} |`,
    "|---|---|",
    ...rows,
    "",
    "</details>",
  ].join("\n");
}

export function commentLabel(comment: ReviewComment, language: Language): string {
  const text = messages(language);
  return `**${text.reviewCategory[comment.category]}** · ${text.reviewImportance[comment.importance]}`;
}

function reviewCommentsBlock(review: GeneralReview, link: LocationLink, language: Language): string {
  const text = messages(language);
  if (review.comments.length === 0) return text.reviewNoComments;
  return [
    `### ${text.reviewCommentsTitle(review.comments.length)}`,
    ...review.comments.map((comment) => `- ${link(comment.file, comment.line)} ${commentLabel(comment, language)} — ${comment.body}`),
  ].join("\n");
}

/**
 * PR 코멘트용 보초 일지. 터미널 보고와 같은 순서(흐름 점검 → 경보 → 경미 → 마무리)를 마크다운으로.
 * 경미한 경보는 접어 둔다.
 */
export interface MarkdownOptions {
  language?: Language;
  /** 단계에 맞는 망보 그림을 붙인다 (설정의 persona) */
  persona?: boolean;
  /** 지난 순찰과 견준 결과 (다시 push했을 때) */
  change?: PatrolChange;
  /** 다음 순찰이 견줄 수 있게 코멘트에 숨겨 둘 이번 순찰 */
  state?: PatrolRecord;
}

export function formatMarkdown(summary: ReviewSummary, link: LocationLink = plainLocation, options: MarkdownOptions = {}): string {
  const language = options.language ?? "ko";
  const text = messages(language);
  const critical = criticalAlarms(summary);
  const minor = minorAlarms(summary);
  const breakGroups = groupBreaksByCause(summary.burrowBreaks);
  const criticalCount = critical.length + breakGroups.size;

  const state = patrolState(criticalCount, minor.length);
  const sections = [
    COMMENT_MARKER,
    ...(options.persona === false ? [] : [stateImage(state, text.stateAlt[state])]),
    text.markdownTitle,
    text.patrol(summary.fileCount, summary.changedLineCount),
    ...(options.change ? [`> ${text.sinceLastPatrol(options.change.since.slice(0, 7), options.change.resolved, options.change.added)}`] : []),
    ...(summary.review ? [reviewSummaryBlock(summary.review, language)].filter((block): block is string => !!block) : []),
    ...(summary.notices ?? []).map((notice) => `> ⚠️ ${notice}`),
    ...[...breakGroups].map(([cause, breaks]) => breakBlock(cause, breaks, link, language)),
    ...critical.map((alarm) => alarmBlock(alarm, link, language)),
  ];
  if (minor.length > 0) {
    const items = minor.map((alarm) => `- ${link(alarm.file, alarm.assessment.site.startLine)} ${alarm.assessment.failureScenario}`);
    sections.push(
      [`<details><summary>${text.minorSummary(minor.length)}</summary>`, "", ...items, "", "</details>"].join("\n"),
    );
  }
  if (summary.review?.commented) sections.push(reviewCommentsBlock(summary.review, link, language));
  sections.push(criticalCount > 0 ? text.alarmTotal(criticalCount) : text.allQuiet);
  if (options.state) sections.push(stateComment(options.state));
  return sections.join("\n\n");
}
