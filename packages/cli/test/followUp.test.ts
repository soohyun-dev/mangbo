import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blockingKeys, comparePatrols, issueKey, readKey, readState, stateComment } from "../src/followUp.ts";
import { failureReason, fixedThreads, INLINE_MARKER, inlineComments } from "../src/inline.ts";
import { formatMarkdown } from "../src/markdown.ts";
import type { FileAlarm, ReviewSummary } from "../src/report.ts";

function alarm(file: string, line: number, severity: "critical" | "minor" = "critical"): FileAlarm {
  return {
    file,
    assessment: {
      site: { ruleId: "unhandled-promise", startLine: line, endLine: line, question: "" },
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

describe("다시 push했을 때 지난 순찰과 견주기", () => {
  it("같은 코드면 줄이 밀려도 같은 문제로 본다 (공백 무시)", () => {
    assert.equal(issueKey("a.ts", "r", "  save().then(done)"), issueKey("a.ts", "r", "save().then( done )"));
    assert.notEqual(issueKey("a.ts", "r", "save()"), issueKey("b.ts", "r", "save()"));
  });

  it("막는 문제만 열쇠가 된다 (경미한 경보는 빼고, 흐름 점검은 넣는다)", () => {
    const run = summary([alarm("a.ts", 3), alarm("a.ts", 9, "minor")]);
    run.burrowBreaks = [{ file: "b.ts", line: 1, message: "type break", cause: "a.ts" }];
    assert.equal(blockingKeys(run, () => "save()").length, 2);
  });

  it("상태는 코멘트에 숨겨 두었다가 다시 읽는다. 깨졌으면 없는 것으로", () => {
    const record = { head: "abc1234def", keys: ["unhandled-promise:1"] };
    assert.deepEqual(readState(`intro\n\n${stateComment(record)}`), record);
    assert.equal(readState("<!-- mangbo-state:not-base64!! -->"), undefined);
    assert.equal(readState("no state"), undefined);
  });

  it("고쳐진 것과 새로 생긴 것을 센다. 같은 커밋이면 견주지 않는다", () => {
    const before = { head: "old", keys: ["k1", "k2"] };
    assert.deepEqual(comparePatrols(before, { head: "new", keys: ["k2", "k3"] }), { since: "old", resolved: 1, added: 1 });
    assert.equal(comparePatrols(before, { head: "old", keys: [] }), undefined);
    assert.equal(comparePatrols(undefined, { head: "new", keys: [] }), undefined);
  });

  it("요약 코멘트에 변화 한 줄과 숨긴 상태가 붙는다", () => {
    const body = formatMarkdown(summary([]), undefined, { language: "en", change: { since: "abc1234def", resolved: 2, added: 0 }, state: { head: "fff", keys: [] } });
    assert.match(body, /🔁 Since the last patrol \(abc1234\): ✅ 2 fixed/);
    assert.deepEqual(readState(body), { head: "fff", keys: [] });
  });
});

describe("고쳐진 경보의 줄 코멘트 닫기", () => {
  it("줄 코멘트에 열쇠가 숨어 있다", () => {
    const [comment] = inlineComments(summary([alarm("a.ts", 3)]), new Map([["a.ts", [{ start: 3, end: 3 }]]]), "en", () => "save()");
    assert.equal(readKey(comment.body), issueKey("a.ts", "unhandled-promise", "save()"));
  });

  it("이번에 안 나온 열쇠의 열린 스레드만 닫는다 (사람 코멘트·닫힌 것·열쇠 없는 옛 코멘트·이미 답한 것은 그대로)", () => {
    const thread = (id: string, body: string, isResolved = false, lastBody = body) => ({ id, isResolved, first: { nodes: [{ body }] }, last: { nodes: [{ body: lastBody }] } });
    const withKey = (key: string) => `${INLINE_MARKER}\n<!-- mangbo-key:${key} -->\nbody`;
    const threads = [
      thread("fixed", withKey("gone")),
      thread("still", withKey("here")),
      thread("closed", withKey("gone"), true),
      thread("human", "<!-- mangbo-key:gone --> looks wrong"),
      thread("old", `${INLINE_MARKER}\nbody`),
      // 지난번에 "고쳐졌다"고 답했지만 닫지 못한 스레드: 다시 답하지 않는다
      thread("answered", withKey("gone"), false, "<!-- mangbo-fixed -->\n✅ fixed"),
    ];
    assert.deepEqual(fixedThreads(threads, new Set(["here"])), ["fixed"]);
  });
});

describe("gh 실패 이유", () => {
  it("명령줄 대신 GitHub이 돌려준 마지막 줄을 보여 준다", () => {
    const error = Object.assign(new Error("Command failed: gh api graphql -f query=…"), { stderr: "gh: Resource not accessible by integration\n" });
    assert.equal(failureReason(error), "gh: Resource not accessible by integration");
    assert.equal(failureReason(new Error("boom\nmore")), "boom");
  });
});
