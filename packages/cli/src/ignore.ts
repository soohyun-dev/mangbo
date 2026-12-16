/**
 * 경보 끄기 주석. 오탐이거나 일부러 둔 코드에서 그 자리의 경보만 끈다.
 *
 *   doSomething(); // mangbo-ignore
 *   // mangbo-ignore unhandled-promise -- 실패해도 다음 폴링에서 다시 시도한다
 *   // mangbo-ignore-file html-injection
 *
 * - 줄 단위: 경보 줄의 끝, 또는 바로 윗줄(주석만 있는 줄)
 * - 파일 단위: `mangbo-ignore-file`이 파일 어디에든 있으면
 * - 규칙 id를 적으면 그 규칙만, 없으면 모든 규칙. 흐름 점검은 `burrow-map`
 * - `--` 뒤는 이유: 망보는 읽지 않는다
 */

/** 흐름 점검 경보를 끌 때 쓰는 id */
export const BURROW_MAP_RULE_ID = "burrow-map";

const LINE_DIRECTIVE = /mangbo-ignore(?!-file)(?:\s+([a-z][\w-]*(?:\s*,\s*[a-z][\w-]*)*))?/;
const FILE_DIRECTIVE = /mangbo-ignore-file(?:\s+([a-z][\w-]*(?:\s*,\s*[a-z][\w-]*)*))?/;
/** 주석만 있는 줄: `//`, `/*`, `*`, JSX의 `{/*` */
const COMMENT_ONLY = /^\s*(\/\/|\/\*|\*|\{\s*\/\*)/;

/** 지시가 이 규칙을 가리키는가: 규칙 id가 없으면 모든 규칙 */
function covers(match: RegExpExecArray | null, ruleId: string): boolean {
  if (!match) return false;
  const ids = match[1]?.split(",").map((id) => id.trim());
  return !ids || ids.includes(ruleId);
}

/** 이 파일의 line(1부터)에서 난 ruleId 경보를 꺼 두었는가 */
export function isIgnored(text: string, line: number, ruleId: string): boolean {
  if (!text.includes("mangbo-ignore")) return false;
  const lines = text.split("\n");
  for (const candidate of lines) {
    if (covers(FILE_DIRECTIVE.exec(candidate), ruleId)) return true;
  }
  const own = lines[line - 1] ?? "";
  if (covers(LINE_DIRECTIVE.exec(own), ruleId)) return true;
  const above = lines[line - 2] ?? "";
  return COMMENT_ONLY.test(above) && covers(LINE_DIRECTIVE.exec(above), ruleId);
}
