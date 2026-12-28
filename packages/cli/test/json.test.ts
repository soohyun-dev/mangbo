import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { JSON_SCHEMA, type JsonReport } from "../src/json.ts";
import { SETTINGS_PATH, SKILL_PATH, SKILL_TEXT, STOP_HOOK_COMMAND, withStopHook } from "../src/agent.ts";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const dirs: string[] = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function git(dir: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: dir, stdio: "ignore" });
}

/** main 위에 커밋하지 않은 변경을 둔 저장소 */
function repo(base: Record<string, string>, changes: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-json-")));
  dirs.push(dir);
  const write = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
  };
  git(dir, "init", "-q", "-b", "main");
  write(base);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  write(changes);
  return dir;
}

function patrol(dir: string): { status: number | null; report: JsonReport; stderr: string } {
  const run = spawnSync(process.execPath, [MAIN, "review", "--json", "--no-model", "--no-cache", "--untracked", "--lang=en"], { cwd: dir, encoding: "utf8" });
  return { status: run.status, report: JSON.parse(run.stdout) as JsonReport, stderr: run.stderr };
}

const CONFIG = JSON.stringify({ compilerOptions: { strict: true, noEmit: true, jsx: "preserve" } });

describe("review --json: 에이전트가 읽는 출력", () => {
  it("표준 출력은 JSON 하나: 구조로 확정한 경보와 막는지 여부, 종료 코드 1", () => {
    const dir = repo(
      { "tsconfig.json": CONFIG, "src/date.ts": "export const isInvalidDate = (d: Date) => Number.isNaN(d.getTime());\n" },
      {
        "src/age.ts": `import { isInvalidDate } from "./date";
export function age(date: Date) {
  if (!isInvalidDate(date)) {
    return null;
  }
  return Date.now() - date.getTime();
}
`,
      },
    );
    const { status, report, stderr } = patrol(dir);
    assert.equal(status, 1);
    assert.equal(report.schema, JSON_SCHEMA);
    assert.equal(report.blocked, true);
    assert.deepEqual(
      report.alarms.map(({ file, line, rule, kind, severity, decidedBy }) => ({ file, line, rule, kind, severity, decidedBy })),
      [{ file: "src/age.ts", line: 3, rule: "inverted-guard", kind: "ground", severity: "critical", decidedBy: "structure" }],
    );
    assert.match(report.alarms[0]!.message, /Drop the `!`/);
    assert.equal(stderr, "");
  });

  it("경보가 없으면 blocked false, 종료 코드 0", () => {
    const dir = repo({ "tsconfig.json": CONFIG, "src/a.ts": "export const a = 1;\n" }, { "src/a.ts": "export const a = 2;\n" });
    const { status, report } = patrol(dir);
    assert.equal(status, 0);
    assert.equal(report.blocked, false);
    assert.deepEqual(report.alarms, []);
    assert.deepEqual(report.breaks, []);
    assert.equal(report.files, 1);
  });
});

describe("review --untracked: 아직 git에 넣지 않은 새 파일", () => {
  it("없으면 새 파일을 보지 않고(push 전 훅), 있으면 통째로 본다", () => {
    const dir = repo(
      { "tsconfig.json": CONFIG, "src/date.ts": "export const isInvalidDate = (d: Date) => Number.isNaN(d.getTime());\n" },
      { "src/age.ts": 'import { isInvalidDate } from "./date";\nexport function age(date: Date) {\n  if (!isInvalidDate(date)) return null;\n  return date.getTime();\n}\n' },
    );
    const without = spawnSync(process.execPath, [MAIN, "review", "--json", "--no-model", "--no-cache"], { cwd: dir, encoding: "utf8" });
    assert.equal((JSON.parse(without.stdout) as JsonReport).files, 0);
    const { report } = patrol(dir);
    assert.deepEqual(report.alarms.map(({ file, line }) => `${file}:${line}`), ["src/age.ts:3"]);
  });
});

describe("init --agent: 에이전트 스킬과 Claude Code Stop 훅", () => {
  it("스킬과 훅을 쓰고, 다시 쓰면 갱신하고, 남이 쓴 스킬은 건드리지 않는다", () => {
    const dir = repo({ "a.ts": "" }, {});
    const init = () => spawnSync(process.execPath, [MAIN, "init", "--agent", "--lang=en"], { cwd: dir, encoding: "utf8" }).stdout;
    const first = init();
    assert.match(first, /Wrote the agent skill: \.claude\/skills\/mangbo\/SKILL\.md/);
    assert.match(first, /Added the Claude Code Stop hook to \.claude\/settings\.json/);
    assert.equal(readFileSync(join(dir, SKILL_PATH), "utf8"), SKILL_TEXT);
    assert.match(SKILL_TEXT, /^---\nname: mangbo\ndescription: .+\n---\n/);
    const second = init();
    assert.match(second, /Rewrote/);
    assert.match(second, /already in/);
    const settings = JSON.parse(readFileSync(join(dir, SETTINGS_PATH), "utf8"));
    assert.equal(settings.hooks.Stop.length, 1);
    writeFileSync(join(dir, SKILL_PATH), "my own skill");
    assert.match(init(), /left alone/);
    assert.equal(readFileSync(join(dir, SKILL_PATH), "utf8"), "my own skill");
  });

  it("다른 설정과 다른 훅은 그대로 두고 Stop 훅만 더한다. JSON이 아니면 건드리지 않는다", () => {
    const existing = JSON.stringify({ permissions: { allow: ["Bash(npm test)"] }, hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }], PreToolUse: [] } });
    const merged = JSON.parse(withStopHook(existing) as string);
    assert.deepEqual(merged.permissions, { allow: ["Bash(npm test)"] });
    assert.deepEqual(merged.hooks.PreToolUse, []);
    assert.deepEqual(merged.hooks.Stop.map((group: { hooks: { command: string }[] }) => group.hooks[0]!.command), ["say done", STOP_HOOK_COMMAND]);
    assert.equal(withStopHook(JSON.stringify(merged)), undefined);
    assert.equal(withStopHook("{ not json"), "invalid");
    assert.equal(withStopHook("[]"), "invalid");
  });
});

describe("stop-hook: 에이전트가 끝내려 할 때", () => {
  const hook = (dir: string, input: object) =>
    spawnSync(process.execPath, [MAIN, "stop-hook", "--no-model", "--lang=en"], { cwd: dir, input: JSON.stringify({ cwd: dir, ...input }), encoding: "utf8" });
  const buggy = () =>
    repo(
      { "tsconfig.json": CONFIG, "src/date.ts": "export const isInvalidDate = (d: Date) => Number.isNaN(d.getTime());\n" },
      { "src/age.ts": 'import { isInvalidDate } from "./date";\nexport function age(date: Date) {\n  if (!isInvalidDate(date)) return null;\n  return date.getTime();\n}\n' },
    );

  it("막는 경보가 있으면 종료 코드 2와 표준 에러로 돌려준다 (새 파일도 본다)", () => {
    const run = hook(buggy(), {});
    assert.equal(run.status, 2);
    assert.match(run.stderr, /^Mangbo found blocking problems/);
    assert.match(run.stderr, /- src\/age\.ts:3 \[inverted-guard\]/);
    assert.equal(run.stdout, "");
  });

  it("이미 한 번 돌려보냈으면(stop_hook_active) 다시 붙잡지 않는다", () => {
    assert.equal(hook(buggy(), { stop_hook_active: true }).status, 0);
  });

  it("경보가 없거나 망보가 돌지 못하면 조용히 끝낸다", () => {
    const clean = repo({ "tsconfig.json": CONFIG, "src/a.ts": "export const a = 1;\n" }, { "src/a.ts": "export const a = 2;\n" });
    assert.deepEqual([hook(clean, {}).status, hook(clean, {}).stderr], [0, ""]);
    assert.equal(spawnSync(process.execPath, [MAIN, "stop-hook", "--no-model", "--base=nowhere"], { cwd: clean, input: "{}", encoding: "utf8" }).status, 0);
  });
});

describe("기준 브랜치", () => {
  it("로컬에 main이 없으면 origin/main으로, 둘 다 없으면 알리고 종료 코드 2", () => {
    const origin = repo({ "tsconfig.json": CONFIG, "src/a.ts": "export const a = 1;\n" }, {});
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-clone-")));
    dirs.push(dir);
    execFileSync("git", ["clone", "-q", origin, dir], { stdio: "ignore" });
    git(dir, "checkout", "-q", "-b", "feature");
    git(dir, "branch", "-q", "-D", "main");
    writeFileSync(join(dir, "src/a.ts"), "export const a = 2;\n");
    const run = spawnSync(process.execPath, [MAIN, "review", "--json", "--no-model"], { cwd: dir, encoding: "utf8" });
    assert.equal(run.status, 0);
    assert.equal((JSON.parse(run.stdout) as JsonReport).files, 1);
    const missing = spawnSync(process.execPath, [MAIN, "review", "--json", "--no-model", "--base=nowhere", "--lang=en"], { cwd: dir, encoding: "utf8" });
    assert.equal(missing.status, 2);
    assert.match((JSON.parse(missing.stdout) as { error: string }).error, /Could not find the base `nowhere`/);
  });
});
