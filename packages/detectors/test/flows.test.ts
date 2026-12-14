import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, describe, it } from "node:test";
import { type Flow, findFlowBreaks } from "../src/burrow/flows.ts";
import { buildSnapshots } from "../src/burrow/typeBreaks.ts";

const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler", target: "es2022", skipLibCheck: true, types: [] },
  include: ["src"],
});

const dirs: string[] = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** 기준 시점과 지금 파일(src/ 기준)로 흐름 끊김을 찾는다 */
function check(base: Record<string, string>, head: Record<string, string>, flows: Flow[]) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-flows-")));
  dirs.push(dir);
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  write("tsconfig.json", TSCONFIG);
  for (const [file, text] of Object.entries(head)) write(`src/${file}`, text);
  const files = new Set([...Object.keys(base), ...Object.keys(head)]);
  const changed = [...files].filter((file) => base[file] !== head[file]).map((file) => join(dir, "src", file));
  const snapshots = buildSnapshots({
    projectDir: dir,
    changedFiles: changed,
    baseContent: (file) => base[relative(join(dir, "src"), file)],
  });
  const result = findFlowBreaks(snapshots, dir, flows, new Set(changed));
  return {
    breaks: result.breaks.map((item) => ({ file: relative(dir, item.file), message: item.message.ko, cause: relative(dir, item.cause) })),
    problems: result.problems.map((problem) => problem.ko),
  };
}

const TOKEN = `export function saveToken(token: string) { localStorage.setItem("token", token); }`;
const PERSIST = `import { saveToken } from "./token";\nexport function persist(token: string) { saveToken(token); }`;
const LOGIN = `import { persist } from "./persist";\nexport async function login() { const token = "t"; persist(token); }`;
const LOGIN_FLOW: Flow = { name: "로그인", steps: ["src/login.ts#login", "src/token.ts#saveToken"] };
const BASE = { "token.ts": TOKEN, "persist.ts": PERSIST, "login.ts": LOGIN };

describe("흐름 점검: 적어 둔 흐름", () => {
  it("다른 함수를 거쳐 이어지던 흐름이 중간에서 끊기면 잡고, 원인은 바뀐 파일", () => {
    const head = { ...BASE, "persist.ts": `export function persist(token: string) { console.log(token); }` };
    const { breaks } = check(BASE, head, [LOGIN_FLOW]);
    assert.equal(breaks.length, 1);
    assert.equal(breaks[0].file, "src/login.ts");
    assert.equal(breaks[0].cause, "src/persist.ts");
    assert.match(breaks[0].message, /`login`이\(가\) 더 이상 `saveToken`까지 이어지지 않는다/);
  });

  it("그대로이거나, 다른 길로 다시 이어지면 경보가 아니다", () => {
    assert.deepEqual(check(BASE, BASE, [LOGIN_FLOW]).breaks, []);
    const direct = {
      ...BASE,
      "login.ts": `import { saveToken } from "./token";\nexport async function login() { saveToken("t"); }`,
    };
    assert.deepEqual(check(BASE, direct, [LOGIN_FLOW]).breaks, []);
  });

  it("콜백으로 넘겨도 이어진 것으로 본다", () => {
    const callback = {
      ...BASE,
      "login.ts": `import { saveToken } from "./token";\nexport async function login() { await fetch("/x").then((r) => r.text()).then(saveToken); }`,
    };
    assert.deepEqual(check(callback, callback, [LOGIN_FLOW]).breaks, []);
  });

  it("단계 함수가 사라지면 잡는다", () => {
    const head = { ...BASE, "token.ts": `export function storeToken(token: string) {}`, "persist.ts": `export function persist(token: string) {}` };
    const { breaks } = check(BASE, head, [LOGIN_FLOW]);
    assert.match(breaks[0].message, /단계 `saveToken`이\(가\) 사라졌다/);
  });

  it("설정이 코드와 맞지 않으면 경보 대신 안내", () => {
    const wrong: Flow = { name: "가입", steps: ["src/login.ts#signup", "src/token.ts#saveToken"] };
    const unlinked: Flow = { name: "역방향", steps: ["src/token.ts#saveToken", "src/login.ts#login"] };
    const { breaks, problems } = check(BASE, BASE, [wrong, unlinked]);
    assert.deepEqual(breaks, []);
    assert.equal(problems.length, 2);
  });

  it("거치는 함수가 너무 많으면(4개 이상) 따라가지 않는다", () => {
    const chain = {
      "token.ts": TOKEN,
      "a.ts": `import { saveToken } from "./token";\nexport function a(t: string) { saveToken(t); }`,
      "b.ts": `import { a } from "./a";\nexport function b(t: string) { a(t); }`,
      "c.ts": `import { b } from "./b";\nexport function c(t: string) { b(t); }`,
      "d.ts": `import { c } from "./c";\nexport function d(t: string) { c(t); }`,
      "login.ts": `import { d } from "./d";\nexport function login() { d("t"); }`,
    };
    assert.match(check(chain, chain, [LOGIN_FLOW]).problems[0], /이어지지 않는다/);
  });
});
