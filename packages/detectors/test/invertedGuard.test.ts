import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSource } from "../src/ast.ts";
import { detectInvertedGuards, findInvertedGuardSites } from "../src/invertedGuard.ts";

function alarmLines(code: string): number[] {
  const sourceFile = parseSource(code, "components/a.tsx");
  const lines = detectInvertedGuards(sourceFile).map((signal) => signal.line);
  assert.deepEqual(findInvertedGuardSites(sourceFile).map((site) => site.startLine), lines);
  return lines;
}

describe("inverted-guard: 잘못된 값 검사를 거꾸로 부정했는가", () => {
  it("올바른 값일 때 나가고 아래에서 그 값을 쓰면 경보 (umami af958b6 이전)", () => {
    const code = `export function DateDistance({ date }: { date: Date }) {
  const { dateLocale } = useLocale();

  if (!isInvalidDate(date)) {
    return null;
  }

  return <Text>{formatDistanceToNow(date, { addSuffix: true, locale: dateLocale })}</Text>;
}`;
    assert.deepEqual(alarmLines(code), [4]);
  });

  it("경보 문장은 `!`를 빼라고 한다", () => {
    const [signal] = detectInvertedGuards(parseSource(`function f(url) { if (!utils.isNotValidUrl(url)) return; open(url); }`));
    assert.match((signal!.message as { en: string }).en, /Drop the `!`/);
  });

  it("바른 검사, 에러 종류 검사, 값을 안 쓰는 경우, else가 있는 경우는 조용하다", () => {
    const code = `function a(date) { if (isInvalidDate(date)) return null; return format(date); }
function b(error) { if (!isInvalidGrantError(error)) return; logger.warn(error.message); }
function c(date) { if (!isInvalidDate(date)) return null; return <Empty />; }
function d(date) { if (!isInvalidDate(date)) { return null; } else { show(date); } }
function e(date) { if (!isInvalidDate(date)) { track(date); return null; } return format(date); }
function f(date) { if (!isValidDate(date)) return null; return format(date); }
function g(input) { if (!isInvalidDate(input, strict)) return null; return format(input); }`;
    assert.deepEqual(alarmLines(code), []);
  });
});
