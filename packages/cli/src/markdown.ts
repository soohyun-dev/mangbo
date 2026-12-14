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

/** 망보가 남긴 코멘트를 알아보는 표시: 다시 돌리면 새 코멘트 대신 이 코멘트를 갱신한다 */
export const COMMENT_MARKER = "<!-- mangbo-review -->";

const SHOWN_BREAK_LOCATIONS = 5;

/** 코드 위치 링크를 만든다. 저장소 주소를 모르면 위치만 쓴다. */
export type LocationLink = (file: string, line: number) => string;

export function blobLink(repositoryUrl: string, commit: string): LocationLink {
  return (file, line) => `[\`${file}:${line}\`](${repositoryUrl}/blob/${commit}/${file}#L${line})`;
}

export const plainLocation: LocationLink = (file, line) => `\`${file}:${line}\``;

function alarmBlock(alarm: FileAlarm, link: LocationLink): string {
  const { icon, label } = alarmLabel(alarm.assessment.alarm);
  return `**${icon} ${label}** — ${link(alarm.file, alarm.assessment.site.startLine)} · ${decisionBasis(alarm)}\n> ${alarm.assessment.failureScenario}`;
}

/** 거쳐 온 파일들: 깨진 곳에서 원인 쪽으로 */
function viaText(typeBreak: BurrowBreak): string {
  if (!typeBreak.via?.length) return "";
  return ` ← ${[...typeBreak.via].reverse().map((file) => `\`${file}\``).join(" ← ")}`;
}

function breakBlock(cause: string, breaks: BurrowBreak[], link: LocationLink): string {
  const fileCount = new Set(breaks.map((typeBreak) => typeBreak.file)).size;
  const shown = breaks.slice(0, SHOWN_BREAK_LOCATIONS).map((typeBreak) => `- ${link(typeBreak.file, typeBreak.line)}${viaText(typeBreak)}`);
  const rest = breaks.length - shown.length;
  return [
    `**🐍 땅 경보 (굴 지도)** — \`${cause}\``,
    `> 이번 변경으로 파일 ${fileCount}개, ${breaks.length}곳이 깨진다: ${mostCommonMessage(breaks)}`,
    "",
    ...shown,
    ...(rest > 0 ? [`- 외 ${rest}곳`] : []),
  ].join("\n");
}

/**
 * PR 코멘트용 보초 일지. 터미널 보고와 같은 순서(굴 지도 → 경보 → 경미 → 마무리)를 마크다운으로.
 * 경미한 경보는 접어 둔다.
 */
export function formatMarkdown(summary: ReviewSummary, link: LocationLink = plainLocation): string {
  const critical = criticalAlarms(summary);
  const minor = minorAlarms(summary);
  const breakGroups = groupBreaksByCause(summary.burrowBreaks);
  const criticalCount = critical.length + breakGroups.size;

  const sections = [
    COMMENT_MARKER,
    "### 망보 순찰 보고",
    `🌅 교대 완료. 파일 ${summary.fileCount}개, 변경 ${summary.changedLineCount}줄 순찰.`,
    ...(summary.notices ?? []).map((notice) => `> ⚠️ ${notice}`),
    ...[...breakGroups].map(([cause, breaks]) => breakBlock(cause, breaks, link)),
    ...critical.map((alarm) => alarmBlock(alarm, link)),
  ];
  if (minor.length > 0) {
    const items = minor.map((alarm) => `- ${link(alarm.file, alarm.assessment.site.startLine)} ${alarm.assessment.failureScenario}`);
    sections.push(
      [`<details><summary>📝 경미 ${minor.length}건 — 실패해도 피드백만 빠지는 곳</summary>`, "", ...items, "", "</details>"].join("\n"),
    );
  }
  sections.push(criticalCount > 0 ? `🚨 **경보 ${criticalCount}건.** 그 외 이상 없음.` : "🌙 망보 근무 이상 무. 굴은 안전하다.");
  sections.push("<sub>로컬 모델로 순찰했습니다. 코드는 이 머신 밖으로 나가지 않았습니다.</sub>");
  return sections.join("\n\n");
}
