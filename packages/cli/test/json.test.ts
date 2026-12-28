import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { JSON_SCHEMA, type JsonReport } from "../src/json.ts";
import { SKILL_PATH, SKILL_TEXT } from "../src/skill.ts";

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

describe("init --skill: 에이전트 스킬", () => {
  it("스킬을 쓰고, 다시 쓰면 갱신하고, 남이 쓴 파일은 건드리지 않는다", () => {
    const dir = repo({ "a.ts": "" }, {});
    const init = () => spawnSync(process.execPath, [MAIN, "init", "--skill", "--lang=en"], { cwd: dir, encoding: "utf8" });
    assert.match(init().stdout, /Wrote the agent skill: \.claude\/skills\/mangbo\/SKILL\.md/);
    const path = join(dir, SKILL_PATH);
    assert.equal(readFileSync(path, "utf8"), SKILL_TEXT);
    assert.match(SKILL_TEXT, /^---\nname: mangbo\ndescription: .+\n---\n/);
    assert.match(init().stdout, /Rewrote/);
    writeFileSync(path, "my own skill");
    assert.match(init().stdout, /left alone/);
    assert.equal(readFileSync(path, "utf8"), "my own skill");
  });
});
