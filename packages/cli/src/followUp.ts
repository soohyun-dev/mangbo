import { createHash } from "node:crypto";
import { criticalAlarms, type ReviewSummary } from "./report.ts";

/**
 * 다시 push했을 때 지난 순찰과 비교한다: 무엇이 고쳐졌고 무엇이 새로 생겼나.
 * 지난 순찰의 상태는 요약 코멘트 안에 숨겨 둔다 (따로 저장소가 필요 없다).
 */

const STATE_PREFIX = "<!-- mangbo-state:";
const KEY_PREFIX = "<!-- mangbo-key:";

/** 요약 코멘트에 숨겨 두는 지난 순찰 */
export interface PatrolRecord {
  /** 순찰한 커밋 */
  head: string;
  /** 그때 막고 있던 문제들 */
  keys: string[];
}

export interface PatrolChange {
  since: string;
  resolved: number;
  added: number;
}

/**
 * 막는 문제 하나를 가리키는 열쇠. 줄 번호는 위쪽을 고치면 밀리므로 쓰지 않는다:
 * 파일, 규칙, 그 줄의 코드(공백 무시)로 정한다. 같은 코드가 남아 있으면 같은 문제다.
 */
export function issueKey(file: string, kind: string, code: string): string {
  const digest = createHash("sha256").update(`${file}\n${kind}\n${code.replace(/\s+/g, "")}`).digest("hex").slice(0, 16);
  return `${kind}:${digest}`;
}

/** 이번 순찰에서 막는 문제들의 열쇠. lineText(file, line)는 순찰한 커밋의 그 줄 */
export function blockingKeys(summary: ReviewSummary, lineText: (file: string, line: number) => string): string[] {
  const keys = criticalAlarms(summary).map((alarm) =>
    issueKey(alarm.file, alarm.assessment.site.ruleId, lineText(alarm.file, alarm.assessment.site.startLine)),
  );
  for (const typeBreak of summary.burrowBreaks) keys.push(issueKey(typeBreak.file, "burrow-map", typeBreak.message));
  return [...new Set(keys)];
}

export function stateComment(state: PatrolRecord): string {
  return `${STATE_PREFIX}${Buffer.from(JSON.stringify(state)).toString("base64")} -->`;
}

/** 코멘트 본문에서 지난 순찰을 꺼낸다. 없거나 깨졌으면 undefined */
export function readState(body: string): PatrolRecord | undefined {
  const start = body.indexOf(STATE_PREFIX);
  if (start < 0) return undefined;
  const end = body.indexOf(" -->", start);
  try {
    const state = JSON.parse(Buffer.from(body.slice(start + STATE_PREFIX.length, end), "base64").toString("utf8")) as PatrolRecord;
    return typeof state.head === "string" && Array.isArray(state.keys) ? state : undefined;
  } catch {
    return undefined;
  }
}

/** 지난 순찰과 견준 결과. 같은 커밋을 다시 순찰했으면 견줄 것이 없다 */
export function comparePatrols(previous: PatrolRecord | undefined, current: PatrolRecord): PatrolChange | undefined {
  if (!previous || previous.head === current.head) return undefined;
  const now = new Set(current.keys);
  const before = new Set(previous.keys);
  return {
    since: previous.head,
    resolved: previous.keys.filter((key) => !now.has(key)).length,
    added: current.keys.filter((key) => !before.has(key)).length,
  };
}

/** 줄 코멘트에 숨겨 두는 열쇠: 다음 순찰에서 고쳐졌는지 알아본다 */
export function keyComment(key: string): string {
  return `${KEY_PREFIX}${key} -->`;
}

export function readKey(body: string): string | undefined {
  const start = body.indexOf(KEY_PREFIX);
  if (start < 0) return undefined;
  return body.slice(start + KEY_PREFIX.length, body.indexOf(" -->", start)).trim() || undefined;
}
