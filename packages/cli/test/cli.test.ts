import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parseUnifiedDiff } from "../src/diff.ts";
import { readConfig } from "../src/config.ts";
import { systemLanguage } from "../src/messages.ts";
import { HOOK_MARKER, hookScript, planHook } from "../src/hook.ts";
import { installCommand, planWorkflow, WORKFLOW_MARKER, workflowYaml } from "../src/workflow.ts";
import { recordPatrol } from "../src/streak.ts";
import { blobLink, COMMENT_MARKER, formatMarkdown, plainLocation } from "../src/markdown.ts";
import { blocksPush, breakLocation, type BurrowBreak, type FileAlarm, formatReport, groupBreaksByCause } from "../src/report.ts";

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
    const report = formatReport({ fileCount: 3, changedLineCount: 40, siteCount: 2, alarms: [], burrowBreaks: [], elapsedMs: 4200 });
    assert.match(report, /망보 근무 이상 무/);
    assert.doesNotMatch(report, /경보 \d+건/);
  });

  it("경보는 룰별 아이콘과 위치, 시나리오를 보여준다", () => {
    const report = formatReport({
      fileCount: 1,
      changedLineCount: 12,
      siteCount: 1,
      burrowBreaks: [],
      elapsedMs: 0,
      alarms: [
        {
          file: "src/useDraws.ts",
          assessment: {
            site: { ruleId: "unhandled-promise", startLine: 12, endLine: 12, question: "" },
            alarm: "ground",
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
      burrowBreaks: [],
      elapsedMs: 0,
      alarms: [
        {
          file: "src/CopyButton.tsx",
          assessment: {
            site: { ruleId: "unhandled-promise", startLine: 12, endLine: 12, question: "" },
            alarm: "ground",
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

describe("흐름 점검 리포트", () => {
  it("diff 밖에서 깨진 파일을 원인 파일과 함께 크리티컬로 보여 준다", () => {
    const summary = {
      fileCount: 1,
      changedLineCount: 3,
      siteCount: 0,
      alarms: [],
      burrowBreaks: [
        { file: "src/page.ts", line: 2, message: "Property 'round' does not exist on type 'Draw'.", cause: "src/draws.ts" },
      ],
      elapsedMs: 0,
    };
    const report = formatReport(summary);
    assert.match(report, /🐍 땅 경보 — src\/draws\.ts  \(흐름 점검\)/);
    assert.match(report, /· src\/page\.ts:2/);
    assert.match(report, /경보 1건/);
    assert.equal(blocksPush(summary), true);
  });
});

describe("흐름 점검 묶기", () => {
  it("원인 파일 하나가 여러 곳을 깨뜨려도 경보는 하나, 같은 줄 같은 메시지는 한 번", () => {
    const at = (file: string, line: number) => ({ file, line, message: "Property 'bonus' does not exist.", cause: "src/types.ts" });
    const breaks = [at("src/a.ts", 1), at("src/a.ts", 1), at("src/b.ts", 2), ...[3, 4, 5, 6, 7].map((line) => at("src/c.ts", line))];
    const groups = groupBreaksByCause(breaks);
    assert.equal(groups.size, 1);
    assert.equal(groups.get("src/types.ts")!.length, 7);
    const report = formatReport({ fileCount: 1, changedLineCount: 1, siteCount: 0, alarms: [], burrowBreaks: breaks, elapsedMs: 0 });
    assert.match(report, /파일 3개, 7곳이 깨진다/);
    assert.match(report, /외 2곳/);
    assert.match(report, /경보 1건/);
  });
});

describe("PR 코멘트", () => {
  const summary = (alarms: FileAlarm[], burrowBreaks: BurrowBreak[] = []) => ({
    fileCount: 2,
    changedLineCount: 30,
    siteCount: 2,
    alarms,
    burrowBreaks,
    elapsedMs: 0,
  });
  const alarm = (severity: "critical" | "minor", file: string): FileAlarm => ({
    file,
    assessment: {
      site: { ruleId: "unhandled-promise", startLine: 12, endLine: 12, question: "" },
      alarm: "ground",
      confirmed: true,
      votesCast: 3,
      failureScenario: "실패하면 로딩 상태에 멈춘다.",
      elapsedMs: 0,
      decidedBy: "model",
      severity,
    },
  });

  it("표시로 시작하고, 경보가 없으면 근무 이상 무", () => {
    const body = formatMarkdown(summary([]));
    assert.ok(body.startsWith(COMMENT_MARKER));
    assert.match(body, /망보 근무 이상 무/);
  });

  it("크리티컬은 펼치고 경미는 접으며, 위치는 PR 커밋의 코드로 링크한다", () => {
    const body = formatMarkdown(
      summary([alarm("critical", "src/useDraws.ts"), alarm("minor", "src/Copy.tsx")]),
      blobLink("https://github.com/o/r", "abc123"),
    );
    assert.match(body, /\*\*🐍 땅 경보\*\* — \[`src\/useDraws\.ts:12`\]\(https:\/\/github\.com\/o\/r\/blob\/abc123\/src\/useDraws\.ts#L12\)/);
    assert.match(body, /<details><summary>📝 경미 1건/);
    assert.match(body, /경보 1건/);
  });

  it("결과 단계에 맞는 망보 그림을 붙인다: 크리티컬은 경보, 경미만 있으면 미세경고, 없으면 안전", () => {
    const image = (body: string) => /assets\/states\/(\w+)\.png/.exec(body)?.[1];
    assert.equal(image(formatMarkdown(summary([alarm("critical", "a.ts"), alarm("minor", "b.ts")]))), "alert");
    assert.equal(image(formatMarkdown(summary([alarm("minor", "b.ts")]))), "warning");
    assert.equal(image(formatMarkdown(summary([]))), "safe");
    const breaks = [{ file: "src/page.ts", line: 1, message: "x", cause: "src/types.ts" }];
    assert.equal(image(formatMarkdown(summary([], breaks))), "alert");
  });

  it("persona를 끄면 그림 없이 글만", () => {
    assert.doesNotMatch(formatMarkdown(summary([]), undefined, { persona: false }), /<img/);
  });

  it("흐름 점검 경보는 원인 파일별로 묶는다", () => {
    const breaks = [1, 2].map((line) => ({ file: "src/page.ts", line, message: "Property 'bonus' does not exist.", cause: "src/types.ts" }));
    const body = formatMarkdown(summary([], breaks));
    assert.match(body, /흐름 점검\)\*\* — `src\/types\.ts`/);
    assert.match(body, /파일 1개, 2곳이 깨진다/);
  });
});

describe("설정과 연속 기록", () => {
  const empty = { fileCount: 1, changedLineCount: 5, siteCount: 0, alarms: [], burrowBreaks: [], elapsedMs: 0 };

  it("무경보면 연속 기록을 함께 보여 준다", () => {
    assert.match(formatReport(empty, { persona: true, streak: 12 }), /무경보 12번째 순찰/);
  });

  it("페르소나를 끄면 아이콘 없이 담백하게", () => {
    const report = formatReport(empty, { persona: false });
    assert.doesNotMatch(report, /[🌅🌙🚨]/u);
    assert.match(report, /크리티컬 없음/);
  });

  it("연속 기록은 경보가 나면 0으로, 같은 커밋은 한 번만 센다", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-streak-")));
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
    git("init", "-q");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "a");
    assert.equal(recordPatrol(dir, true), 1);
    assert.equal(recordPatrol(dir, true), 1);
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "b");
    assert.equal(recordPatrol(dir, true), 2);
    assert.equal(recordPatrol(dir, false), 0);
    rmSync(dir, { recursive: true, force: true });
  });

  it("설정 파일이 없으면 기본값, 있으면 읽는다", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-config-")));
    assert.deepEqual(readConfig(dir), { persona: true, plugins: [], disabledRules: [], ignore: [], flows: [], review: { pr: true, local: false, comments: false, maxComments: 10 } });
    mkdirSync(join(dir, ".mangbo"));
    writeFileSync(
      join(dir, ".mangbo", "config.json"),
      JSON.stringify({
        persona: false,
        model: "qwen3:14b",
        plugins: ["./rules.mjs"],
        disabledRules: ["html-injection", 3],
        ignore: ["src/generated/**", 7],
        review: { pr: false, maxComments: 3, model: "qwen3:14b" },
        flows: [{ name: "로그인", steps: ["src/a.ts#login", "src/b.ts#save"] }, { name: "한 단계", steps: ["src/a.ts#x"] }],
      }),
    );
    assert.deepEqual(readConfig(dir), {
      persona: false,
      model: "qwen3:14b",
      server: undefined,
      base: undefined,
      plugins: ["./rules.mjs"],
      disabledRules: ["html-injection"],
      ignore: ["src/generated/**"],
      flows: [{ name: "로그인", steps: ["src/a.ts#login", "src/b.ts#save"] }],
      language: undefined,
      review: { pr: false, local: false, comments: false, maxComments: 3, model: "qwen3:14b" },
    });
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("연쇄 경보", () => {
  it("거쳐 온 파일이 있으면 깨진 곳에서 원인 쪽으로 보여 준다", () => {
    const chained = { file: "src/page.ts", line: 2, message: "Expected 2 arguments.", cause: "src/draws.ts", via: ["src/format.ts", "src/index.ts"] };
    assert.equal(breakLocation(chained), "src/page.ts:2  ← src/index.ts ← src/format.ts");
    assert.equal(breakLocation({ ...chained, via: [] }), "src/page.ts:2");
    const body = formatMarkdown({ fileCount: 1, changedLineCount: 1, siteCount: 0, alarms: [], burrowBreaks: [chained], elapsedMs: 0 });
    assert.match(body, /`src\/page\.ts:2` ← `src\/index\.ts` ← `src\/format\.ts`/);
  });
});

describe("영어 보고", () => {
  const summary = {
    fileCount: 1,
    changedLineCount: 3,
    siteCount: 1,
    burrowBreaks: [{ file: "src/page.ts", line: 2, message: "Property 'bonus' does not exist.", cause: "src/types.ts" }],
    elapsedMs: 0,
    alarms: [
      {
        file: "src/useDraws.ts",
        assessment: {
          site: { ruleId: "unhandled-promise", startLine: 12, endLine: 12, question: "" },
          alarm: "ground" as const,
          confirmed: true,
          votesCast: 3,
          failureScenario: "If the import fails, the screen stays loading.",
          elapsedMs: 0,
          decidedBy: "model" as const,
          severity: "critical" as const,
        },
      },
    ],
  };

  it("터미널 보고를 영어로", () => {
    const report = formatReport(summary, { persona: true, language: "en" });
    assert.match(report, /Shift started\. Patrolled 1 file, 3 changed lines\./);
    assert.match(report, /🐍 Ground alarm — src\/useDraws\.ts:12  \(3\/3 votes\)/);
    assert.match(report, /\(Burrow Map\)/);
    assert.match(report, /🚨 2 alarms\./);
    assert.doesNotMatch(report, /[가-힣]/);
  });

  it("PR 코멘트와 담백한 보고도 영어로", () => {
    assert.doesNotMatch(formatMarkdown(summary, undefined, { language: "en" }), /[가-힣]/);
    assert.doesNotMatch(formatReport(summary, { persona: false, language: "en" }), /[가-힣]/);
  });

  it("설정이 없으면 시스템 언어를 따른다", () => {
    assert.equal(systemLanguage({ LANG: "ko_KR.UTF-8" }), "ko");
    assert.equal(systemLanguage({ LANG: "en_US.UTF-8" }), "en");
    assert.equal(systemLanguage({ LC_ALL: "ko_KR.UTF-8", LANG: "en_US.UTF-8" }), "ko");
  });
});

describe("mangbo init --github: PR 순찰 워크플로", () => {
  it("self-hosted mangbo 러너에서 PR마다 돌고, 결과를 코멘트로 남긴다", () => {
    const yaml = workflowYaml("npm ci --ignore-scripts --no-audit --no-fund", "ko");
    assert.ok(yaml.startsWith(WORKFLOW_MARKER));
    assert.match(yaml, /runs-on: \[self-hosted, mangbo\]/);
    assert.match(yaml, /pull-requests: write/);
    assert.match(yaml, /- run: npm ci --ignore-scripts/);
    assert.match(yaml, /npx --yes mangbo@latest pr \$\{\{ github\.event\.pull_request\.number \}\} --post --lang=ko/);
    assert.match(yaml, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  });

  it("--hosted: GitHub 기본 러너에서 Node를 준비하고 모델 없이 돈다", () => {
    const yaml = workflowYaml("npm ci --ignore-scripts --no-audit --no-fund", "en", true);
    assert.match(yaml, /runs-on: ubuntu-latest/);
    assert.doesNotMatch(yaml, /runs-on: \[self-hosted/);
    assert.match(yaml, /actions\/setup-node@v4/);
    assert.match(yaml, /--post --lang=en --no-model/);
    assert.ok(yaml.indexOf("setup-node") < yaml.indexOf("npm ci"));
  });

  it("package.json이 없으면 설치 단계를 넣지 않는다", () => {
    assert.doesNotMatch(workflowYaml(undefined, "en"), /install|npm ci/);
  });

  it("lockfile에 맞는 설치 명령을 고른다", () => {
    const dir = mkdtempSync(join(tmpdir(), "mangbo-wf-"));
    try {
      assert.equal(installCommand(dir), undefined);
      writeFileSync(join(dir, "package.json"), "{}");
      assert.match(installCommand(dir)!, /^npm install/);
      writeFileSync(join(dir, "package-lock.json"), "{}");
      assert.match(installCommand(dir)!, /^npm ci/);
      writeFileSync(join(dir, "yarn.lock"), "");
      assert.match(installCommand(dir)!, /^corepack yarn/);
      writeFileSync(join(dir, "pnpm-lock.yaml"), "");
      assert.match(installCommand(dir)!, /^corepack pnpm install --frozen-lockfile --ignore-scripts/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("망보가 쓴 파일만 새로 쓰고, 다른 워크플로는 덮어쓰지 않는다", () => {
    assert.deepEqual(planWorkflow("/r/w.yml", undefined), { action: "write", path: "/r/w.yml", updated: false });
    assert.deepEqual(planWorkflow("/r/w.yml", `${WORKFLOW_MARKER}\nname: mangbo\n`), { action: "write", path: "/r/w.yml", updated: true });
    assert.deepEqual(planWorkflow("/r/w.yml", "name: deploy\n"), { action: "skip", path: "/r/w.yml" });
  });
});

describe("PR 코멘트: 전반 리뷰", () => {
  it("요약·파일 표·리뷰 의견을 담고, 의견이 없으면 그렇다고 쓴다", () => {
    const base = { fileCount: 1, changedLineCount: 3, siteCount: 0, alarms: [], burrowBreaks: [], elapsedMs: 0 };
    const review = {
      overview: "Adds empty-message guard.",
      files: [{ file: "src/a|b.ts", change: "Guards | input.", added: 2, removed: 1 }],
      comments: [{ file: "src/a.ts", line: 2, category: "bug" as const, importance: "high" as const, body: "Whitespace passes." }],
      dropped: 0,
      commented: true,
      skippedFiles: [],
      elapsedMs: 0,
    };
    const body = formatMarkdown({ ...base, review }, plainLocation, { language: "en", persona: false });
    assert.match(body, /### 📋 Summary\nAdds empty-message guard\./);
    assert.match(body, /\| `src\/a\\\|b\.ts` <sub>\+2 −1<\/sub> \| Guards \\\| input\. \|/);
    assert.match(body, /### 💬 1 review comment\n- `src\/a\.ts:2` \*\*Bug\*\* · high — Whitespace passes\./);
    assert.match(formatMarkdown({ ...base, review: { ...review, comments: [] } }, plainLocation, { language: "en" }), /💬 No review comments\./);
    // 의견을 묻지 않았으면(기본) 의견 칸도, "의견 없음"도, 생략 표시도 없다
    const summaryOnly = formatMarkdown({ ...base, review: { ...review, comments: [], commented: false } }, plainLocation, { language: "en" });
    assert.doesNotMatch(summaryOnly, /review comment|No review comments|too large/);
  });
});
