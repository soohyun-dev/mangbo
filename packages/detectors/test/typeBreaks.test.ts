import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { findTypeBreaks } from "../src/burrow/typeBreaks.ts";

const TSCONFIG = JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: "esnext", moduleResolution: "bundler" }, include: ["src"] });

/** 지금(변경 후) 파일들을 디스크에 쓰고, 기준 시점의 내용은 따로 넘긴다 */
function project(head: Record<string, string>) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-burrow-")));
  writeFileSync(join(dir, "tsconfig.json"), TSCONFIG);
  for (const [file, content] of Object.entries(head)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

describe("흐름 점검: diff 밖에서 새로 깨진 파일", () => {
  const dirs: string[] = [];
  after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  function breaks(head: Record<string, string>, base: Record<string, string | undefined>) {
    const dir = project(head);
    dirs.push(dir);
    const changedFiles = Object.keys(base).map((file) => join(dir, file));
    const result = findTypeBreaks({
      projectDir: dir,
      changedFiles,
      baseContent: (file) => base[file.slice(dir.length + 1)],
    });
    return result.map((item) => ({
      ...item,
      file: item.file.slice(dir.length + 1),
      cause: item.cause.slice(dir.length + 1),
      path: item.path.map((file) => file.slice(dir.length + 1)),
    }));
  }

  it("타입 필드 이름을 바꾸면 그 타입을 쓰는 다른 파일이 깨진다", () => {
    const result = breaks(
      {
        "src/draws.ts": "export interface Draw { drawNo: number }\nexport const latest: Draw = { drawNo: 1 };\n",
        "src/page.ts": 'import { latest } from "./draws";\nexport const title = `${latest.round}회`;\n',
      },
      { "src/draws.ts": "export interface Draw { round: number }\nexport const latest: Draw = { round: 1 };\n" },
    );
    assert.equal(result.length, 1);
    assert.equal(result[0].file, "src/page.ts");
    assert.equal(result[0].line, 2);
    assert.equal(result[0].cause, "src/draws.ts");
    assert.match(result[0].message, /round/);
  });

  it("테스트·스토리 파일이 깨지는 것은 앱이 깨지는 것이 아니다", () => {
    const result = breaks(
      {
        "src/draws.ts": "export interface Draw { drawNo: number }\nexport const latest: Draw = { drawNo: 1 };\n",
        "src/draws.test.ts": 'import { latest } from "./draws";\nexport const n: number = latest.round;\n',
        "src/__tests__/page.ts": 'import { latest } from "../draws";\nexport const n: number = latest.round;\n',
        "src/tests/helpers/ui.ts": 'import { latest } from "../../draws";\nexport const n: number = latest.round;\n',
        "src/test-utils.ts": 'import { latest } from "./draws";\nexport const n: number = latest.round;\n',
        "src/page.ts": 'import { latest } from "./draws";\nexport const title = `${latest.round}회`;\n',
      },
      { "src/draws.ts": "export interface Draw { round: number }\nexport const latest: Draw = { round: 1 };\n" },
    );
    assert.deepEqual(
      result.map((item) => item.file),
      ["src/page.ts"],
    );
  });

  it("간접 import(page → format → draws)도 따라간다", () => {
    const result = breaks(
      {
        "src/draws.ts": "export function loadDraw(id: number, strict: boolean) { return { id, strict }; }\n",
        "src/format.ts": 'export { loadDraw } from "./draws";\n',
        "src/page.ts": 'import { loadDraw } from "./format";\nexport const draw = loadDraw(1);\n',
      },
      { "src/draws.ts": "export function loadDraw(id: number) { return { id }; }\n" },
    );
    assert.equal(result.length, 1);
    assert.equal(result[0].file, "src/page.ts");
    assert.equal(result[0].cause, "src/draws.ts");
    assert.deepEqual(result[0].path, ["src/draws.ts", "src/format.ts", "src/page.ts"]);
  });

  it("원래부터 있던 에러는 이번 변경 탓이 아니다", () => {
    const result = breaks(
      {
        "src/draws.ts": "export const count = 1;\nexport const label = 'a';\n",
        "src/page.ts": 'import { count } from "./draws";\nexport const broken: string = count;\n',
      },
      { "src/draws.ts": "export const count = 1;\n" },
    );
    assert.deepEqual(result, []);
  });

  it("바뀐 파일 자체의 에러는 흐름 점검 대상이 아니다 (편집기가 이미 보여 준다)", () => {
    const result = breaks(
      { "src/draws.ts": "export const count: string = 1;\n" },
      { "src/draws.ts": "export const count = 1;\n" },
    );
    assert.deepEqual(result, []);
  });

  it("export를 지운 파일을 import하는 곳이 깨진다", () => {
    const result = breaks(
      {
        "src/api.ts": "export const fetchUser = () => 1;\n",
        "src/profile.ts": 'import { fetchProfile } from "./api";\nexport const value = fetchProfile();\n',
      },
      { "src/api.ts": "export const fetchUser = () => 1;\nexport const fetchProfile = () => 2;\n" },
    );
    assert.equal(result.length, 1);
    assert.equal(result[0].file, "src/profile.ts");
  });
});
