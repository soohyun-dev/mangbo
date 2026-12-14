import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseUnifiedDiff } from "../src/diff.ts";
import { HOOK_MARKER, hookScript, planHook } from "../src/hook.ts";
import { formatReport } from "../src/report.ts";

describe("diff 파싱", () => {
  it("파일별로 추가·수정된 줄 범위를 모은다", () => {
    const diff = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -3 +3,2 @@
-old
+new
+added
@@ -10,0 +12 @@
+inserted
diff --git a/src/b.tsx b/src/b.tsx
--- /dev/null
+++ b/src/b.tsx
@@ -0,0 +1,4 @@
+a
+b
+c
+d`;
    const changed = parseUnifiedDiff(diff);
    assert.deepEqual(changed.get("src/a.ts"), [
      { start: 3, end: 4 },
      { start: 12, end: 12 },
    ]);
    assert.deepEqual(changed.get("src/b.tsx"), [{ start: 1, end: 4 }]);
  });

  it("삭제만 된 hunk는 지금 코드에 줄이 없으므로 담지 않는다", () => {
    const diff = `+++ b/src/a.ts
@@ -5,2 +4,0 @@
-gone
-gone too`;
    assert.equal(parseUnifiedDiff(diff).get("src/a.ts"), undefined);
  });
});

describe("리포트", () => {
  it("경보가 없으면 한 줄로 끝낸다", () => {
    const report = formatReport({ fileCount: 3, changedLineCount: 40, siteCount: 2, alarms: [], elapsedMs: 4200 });
    assert.match(report, /망보 근무 이상 무/);
    assert.doesNotMatch(report, /경보 \d+건/);
  });

  it("경보는 룰별 아이콘과 위치, 시나리오를 보여준다", () => {
    const report = formatReport({
      fileCount: 1,
      changedLineCount: 12,
      siteCount: 1,
      elapsedMs: 0,
      alarms: [
        {
          file: "src/useDraws.ts",
          assessment: {
            site: { ruleId: "unhandled-promise", startLine: 12, endLine: 12, question: "" },
            confirmed: true,
            votesCast: 3,
            failureScenario: "로딩이 실패하면 화면이 계속 로딩 상태로 남는다.",
            elapsedMs: 0,
            decidedBy: "model",
            severity: "critical",
          },
        },
      ],
    });
    assert.match(report, /🐍 땅 경보 — src\/useDraws\.ts:12/);
    assert.match(report, /3표 일치/);
    assert.match(report, /변경 12줄 순찰/);
    assert.match(report, /경보 1건/);
  });

  it("경미한 경보는 따로 묶고, 크리티컬이 없으면 근무 이상 무로 끝낸다", () => {
    const report = formatReport({
      fileCount: 1,
      changedLineCount: 12,
      siteCount: 1,
      elapsedMs: 0,
      alarms: [
        {
          file: "src/CopyButton.tsx",
          assessment: {
            site: { ruleId: "unhandled-promise", startLine: 12, endLine: 12, question: "" },
            confirmed: true,
            votesCast: 3,
            failureScenario: "복사가 실패하면 피드백이 없다.",
            elapsedMs: 0,
            decidedBy: "model",
            severity: "minor",
          },
        },
      ],
    });
    assert.match(report, /📝 경미 1건/);
    assert.match(report, /src\/CopyButton\.tsx:12/);
    assert.match(report, /망보 근무 이상 무/);
    assert.doesNotMatch(report, /🚨/);
  });
});

describe("push 전 훅", () => {
  it("훅은 표시와 건너뛰기 조건, 순찰 명령을 담는다", () => {
    const script = hookScript('"node" "main.ts" review --hook --base=origin/main');
    assert.match(script, /^#!\/bin\/sh/);
    assert.ok(script.includes(HOOK_MARKER));
    assert.match(script, /MANGBO_SKIP/);
    assert.match(script, /review --hook --base=origin\/main/);
  });

  it("다른 도구가 훅 폴더를 관리하거나 다른 훅이 있으면 덮어쓰지 않는다", () => {
    assert.equal(planHook("/r/.git/hooks/pre-push", ".husky", undefined).action, "skip");
    assert.equal(planHook("/r/.git/hooks/pre-push", "", "#!/bin/sh\nnpm test\n").action, "skip");
  });

  it("훅이 없거나 망보 훅이면 쓴다", () => {
    assert.equal(planHook("/r/.git/hooks/pre-push", "", undefined).action, "write");
    assert.equal(planHook("/r/.git/hooks/pre-push", "", hookScript("x")).action, "write");
  });
});
