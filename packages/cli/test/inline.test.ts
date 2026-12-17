import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { commentLine, INLINE_MARKER, inlineComments } from "../src/inline.ts";
import type { FileAlarm, ReviewSummary } from "../src/report.ts";

function alarm(file: string, startLine: number, endLine: number, severity: "critical" | "minor" = "critical"): FileAlarm {
  return {
    file,
    assessment: {
      site: { ruleId: "unhandled-promise", startLine, endLine, question: "" },
      alarm: "ground",
      confirmed: true,
      votesCast: 3,
      failureScenario: "If the request fails, the screen stays loading.",
      elapsedMs: 0,
      decidedBy: "model",
      severity,
    },
  };
}

function summary(alarms: FileAlarm[]): ReviewSummary {
  return { fileCount: 1, changedLineCount: 1, siteCount: alarms.length, alarms, burrowBreaks: [], elapsedMs: 0 };
}

describe("PR 줄 코멘트", () => {
  const changed = new Map([["src/a.tsx", [{ start: 10, end: 12 }, { start: 40, end: 40 }]]]);

  it("지점 범위 안에서 PR이 바꾼 첫 줄에 단다", () => {
    assert.equal(commentLine(alarm("src/a.tsx", 11, 11), changed), 11);
    assert.equal(commentLine(alarm("src/a.tsx", 5, 30), changed), 10);
    assert.equal(commentLine(alarm("src/a.tsx", 30, 45), changed), 40);
  });

  it("바꾼 줄이 지점 안에 없거나 다른 파일이면 달지 않는다 (diff 밖에는 코멘트를 달 수 없다)", () => {
    assert.equal(commentLine(alarm("src/a.tsx", 20, 30), changed), undefined);
    assert.equal(commentLine(alarm("src/b.tsx", 11, 11), changed), undefined);
  });

  it("크리티컬만, 표시·규칙·끄는 법과 함께", () => {
    const comments = inlineComments(summary([alarm("src/a.tsx", 11, 11), alarm("src/a.tsx", 40, 40, "minor")]), changed, "en");
    assert.equal(comments.length, 1);
    assert.equal(comments[0].path, "src/a.tsx");
    assert.equal(comments[0].line, 11);
    assert.ok(comments[0].body.startsWith(INLINE_MARKER));
    assert.match(comments[0].body, /\*\*🐍 Ground alarm\*\* · `unhandled-promise` · 3\/3 votes/);
    assert.match(comments[0].body, /mangbo-ignore unhandled-promise/);
  });
});

describe("리뷰 의견 줄 코멘트", () => {
  const changed = new Map([["src/a.tsx", [{ start: 10, end: 12 }]]]);
  const review = {
    overview: "o",
    files: [],
    dropped: 0, commented: true,
    skippedFiles: [],
    elapsedMs: 0,
    comments: [
      { file: "src/a.tsx", line: 11, category: "bug" as const, importance: "high" as const, body: "Whitespace-only input is sent.", suggestion: "  if (!input.trim()) return;" },
      { file: "src/a.tsx", line: 30, category: "bug" as const, importance: "high" as const, body: "Outside the diff." },
    ],
  };

  it("바뀐 줄의 의견만, GitHub 제안 블록과 함께", () => {
    const comments = inlineComments({ ...summary([]), review }, changed, "en");
    assert.equal(comments.length, 1);
    assert.equal(comments[0].line, 11);
    assert.match(comments[0].body, /💬 \*\*Bug\*\* · high/);
    assert.match(comments[0].body, /```suggestion\n  if \(!input\.trim\(\)\) return;\n```/);
  });
});
