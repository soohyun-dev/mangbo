import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectMissingRejectionPaths } from "../src/rejectionPath.ts";
import { siteSeverity, typedSnippet } from "../src/index.ts";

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

describe("then 체인 심각도", () => {
  function severity(code: string, line: number): string {
    const { sourceFile, checker } = typedSnippet(code);
    return siteSeverity(sourceFile, { ruleId: "unhandled-promise", startLine: line, endLine: line, question: "" }, checker);
  }

  it("결과를 버린 같은 파일의 async 호출은 경미 (TanStack persistQueryClientSave)", () => {
    const code = `async function save(props: object) {
  await fetch("/persist", { method: "POST", body: JSON.stringify(props) });
}
function subscribe(props: object) {
  save(props);
}`;
    assert.equal(severity(code, 5), "minor");
  });

  it("클립보드 복사만 실패할 수 있으면 경미", () => {
    const code = `const copy = async (text: string) => {
  await navigator.clipboard.writeText(text);
};
function f() { void copy("a"); }`;
    assert.equal(severity(code, 4), "minor");
  });

  it("실패를 toast로 알리고 다시 던지는 함수는 경미 (documenso signField)", () => {
    const code = `declare function toast(o: object): void;
async function signField(id: number) {
  try { await fetch("/sign/" + id); } catch (err) { toast({ title: "Error" }); throw err; }
}
function f() { void signField(1); }`;
    assert.equal(severity(code, 5), "minor");
  });

  it("알리지 않고 다시 던지거나 try 밖에 await가 있으면 크리티컬", () => {
    const silent = `async function signField(id: number) {
  try { await fetch("/sign/" + id); } catch (err) { console.error(err); throw err; }
}
function f() { void signField(1); }`;
    assert.equal(severity(silent, 4), "critical");
    const outside = `declare function toast(o: object): void;
async function signField(id: number) {
  await fetch("/prepare");
  try { await fetch("/sign/" + id); } catch (err) { toast({}); throw err; }
}
function f() { void signField(1); }`;
    assert.equal(severity(outside, 6), "critical");
  });

  it("onError가 있는 useMutation의 mutateAsync는 경미, 없으면 크리티컬", () => {
    const code = (options: string) => `declare function useMutation(o: object): { mutateAsync: (v: number) => Promise<void> };
declare function toast(o: object): void;
function f() {
  const { mutateAsync: resend } = useMutation({ mutationFn: (v: number) => fetch("/" + v).then(() => {}), ${options} });
  void resend(1);
}`;
    assert.equal(severity(code(`onError: () => toast({})`), 5), "minor");
    assert.equal(severity(code(""), 5), "critical");
  });

  it("데이터 로딩이 실패할 수 있으면 크리티컬", () => {
    const code = `async function load() { const r = await fetch("/a"); return r.json(); }
function f() { load().then((data) => console.log(data)); }`;
    assert.equal(severity(code, 2), "critical");
  });

  it("경미한 API와 크리티컬 경로가 섞이면 크리티컬", () => {
    const code = `async function save(text: string) {
  await navigator.clipboard.writeText(text);
  await fetch("/log", { method: "POST" });
}
function f() { void save("a"); }`;
    assert.equal(severity(code, 5), "critical");
  });

  it("프로젝트 안에서 정의한 같은 이름 메서드(play)는 경미로 보지 않는다", () => {
    const code = `type Game = { play: () => Promise<void> };
function f(game: Game) { game.play().then(() => console.log("done")); }`;
    assert.equal(severity(code, 2), "critical");
  });
});
