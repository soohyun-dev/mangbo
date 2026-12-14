import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectMissingRejectionPaths } from "../src/rejectionPath.ts";
import { typedSnippet } from "../src/index.ts";

/** reject 경로를 찾았는가 (찾지 못하면 안전 신호가 나와 LLM에 묻지 않는다) */
function hasPath(code: string): boolean {
  const { sourceFile, checker } = typedSnippet(code);
  return detectMissingRejectionPaths(sourceFile, checker).length === 0;
}

describe("reject 경로 찾기", () => {
  it("fetch 같은 외부 비동기 API는 경로다", () => {
    assert.equal(hasPath(`function f() { fetch("/a").then((r) => console.log(r.status)); }`), true);
  });

  it("다른 함수 안의 try 밖 외부 API await도 경로다", () => {
    const code = `
      async function loadUser(id: string) { const r = await fetch("/u/" + id); return r.json(); }
      function f() { loadUser("1").then((user) => console.log(user)); }`;
    assert.equal(hasPath(code), true);
  });

  it("동적 import는 청크 로딩 실패로 reject할 수 있다", () => {
    const code = `
      async function loadData() { const mod = await import("./data.json"); return mod.default; }
      function f() { loadData().then((data) => console.log(data)); }`;
    assert.equal(hasPath(code), true);
  });

  it("async 함수의 try 밖 throw는 경로다", () => {
    const code = `
      async function save(ok: boolean) { if (!ok) throw new Error("invalid"); return 1; }
      function f() { void save(false); }`;
    assert.equal(hasPath(code), true);
  });

  it("then 콜백 안의 throw는 경로다", () => {
    const code = `
      async function load() { return 1; }
      function f() { load().then((value) => { if (!value) throw new Error("empty"); }); }`;
    assert.equal(hasPath(code), true);
  });

  it("Promise를 돌려준다고 명시한 타입 계약은 구현을 못 봐도 경로다", () => {
    const code = `
      type InstallMethod = { install: () => Promise<boolean> };
      function f(method: InstallMethod) { method.install().then((ok) => console.log(ok)); }`;
    assert.equal(hasPath(code), true);
  });

  it("외부 실패를 모두 try로 감싼 함수는 경로가 없다", () => {
    const code = `
      async function load() {
        try { const r = await fetch("/a"); return await r.json(); } catch { return null; }
      }
      function f() { load().then((data) => console.log(data)); }`;
    assert.equal(hasPath(code), false);
  });

  it("정의를 모르는 호출(any)은 경로로 치지 않는다", () => {
    const code = `
      declare const api: any;
      function f() { api.load().then((data: unknown) => console.log(data)); }`;
    assert.equal(hasPath(code), false);
  });

  it("Promise.allSettled는 reject하지 않는다", () => {
    const code = `function f() { Promise.allSettled([fetch("/a"), fetch("/b")]).then((r) => console.log(r)); }`;
    assert.equal(hasPath(code), false);
  });
});
