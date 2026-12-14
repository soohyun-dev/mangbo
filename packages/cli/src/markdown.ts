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
import { messages } from "./messages.ts";

/** 망보가 남긴 코멘트를 알아보는 표시: 다시 돌리면 새 코멘트 대신 이 코멘트를 갱신한다 */
export const COMMENT_MARKER = "<!-- mangbo-review -->";

const SHOWN_BREAK_LOCATIONS = 5;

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

/**
 * PR 코멘트용 보초 일지. 터미널 보고와 같은 순서(흐름 점검 → 경보 → 경미 → 마무리)를 마크다운으로.
 * 경미한 경보는 접어 둔다.
 */
export function formatMarkdown(summary: ReviewSummary, link: LocationLink = plainLocation, language: Language = "ko"): string {
  const text = messages(language);
  const critical = criticalAlarms(summary);
  const minor = minorAlarms(summary);
  const breakGroups = groupBreaksByCause(summary.burrowBreaks);
  const criticalCount = critical.length + breakGroups.size;

  const sections = [
    COMMENT_MARKER,
    text.markdownTitle,
    text.patrol(summary.fileCount, summary.changedLineCount),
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
  sections.push(criticalCount > 0 ? text.alarmTotal(criticalCount) : text.allQuiet);
  sections.push(text.markdownFooter);
  return sections.join("\n\n");
}
