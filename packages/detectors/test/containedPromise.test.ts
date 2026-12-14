import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HOLDOUT_CASES } from "../../eval/holdout/cases.ts";
import { CASES } from "../../eval/m0/cases.ts";
import { REAL_CASES } from "../../eval/real/cases.ts";
import { detectContainedPromises } from "../src/containedPromise.ts";
import { typedSnippet } from "../src/index.ts";

function provenSafe(code: string): boolean {
  const { sourceFile, checker } = typedSnippet(code);
  return detectContainedPromises(sourceFile, checker).length > 0;
}

describe("호출 대상을 따라가 reject하지 않음을 증명", () => {
  it("본문 전체를 다시 던지지 않는 try로 감싼 async 함수", () => {
    const code = `
      async function load(): Promise<string | null> {
        try {
          const response = await fetch("/a");
          return await response.text();
        } catch (error) {
          console.error(error);
          return null;
        }
      }
      function f() { load().then((text) => console.log(text)); }`;
    assert.equal(provenSafe(code), true);
  });

  it("반환 타입을 인터페이스로 적은 훅도 실제로 돌려주는 함수를 따라간다 (dub useApiMutation)", () => {
    const hook = (body: string) => `
      declare function useCallback<T>(f: T, deps: unknown[]): T;
      declare function toast(message: string): void;
      interface Mutation { isSubmitting: boolean; makeRequest: (endpoint: string) => Promise<void> }
      function useApiMutation(): Mutation {
        const makeRequest = useCallback(async (endpoint: string) => { ${body} }, []);
        return { isSubmitting: false, makeRequest };
      }
      export function Settings() {
        const { makeRequest: updateGroup } = useApiMutation();
        const save = async () => { await updateGroup("/api/groups/1"); };
        return <button onClick={save} />;
      }`;
    assert.equal(provenSafe(hook(`try { await fetch(endpoint); } catch (error) { toast("Failed"); }`)), true);
    assert.equal(provenSafe(hook(`await fetch(endpoint);`)), false);
  });

  it("catch에서 다시 던지면 증명되지 않는다", () => {
    const code = `
      async function load() {
        try { return await fetch("/a"); } catch (error) { throw new Error("wrapped"); }
      }
      function f() { load().then((r) => console.log(r)); }`;
    assert.equal(provenSafe(code), false);
  });

  it("try 밖의 await나 throw가 있으면 증명되지 않는다", () => {
    const outsideAwait = `
      async function load() { const r = await fetch("/a"); return r.status; }
      function f() { void load(); }`;
    const outsideThrow = `
      async function load(ok: boolean) { if (!ok) throw new Error("x"); return 1; }
      function f() { void load(false); }`;
    assert.equal(provenSafe(outsideAwait), false);
    assert.equal(provenSafe(outsideThrow), false);
  });

  it("then 콜백이 던지면 증명되지 않는다", () => {
    const code = `
      async function load() { try { return await fetch("/a"); } catch { return null; } }
      function f() { load().then((r) => { if (!r) throw new Error("empty"); }); }`;
    assert.equal(provenSafe(code), false);
  });

  it("오류를 삼키는 catch로 끝나는 체인을 await하는 함수", () => {
    const code = `
      declare function exportCanvas(): Promise<string>;
      const onExport = async () => {
        await exportCanvas().catch((error: Error) => { console.error(error); });
      };
      function f() { void onExport(); }`;
    assert.equal(provenSafe(code), true);
  });

  it("reject 인자를 받지 않는 new Promise", () => {
    const code = `
      function latest(): Promise<number> {
        return new Promise(async (resolve) => {
          try { resolve(await compute()); } catch { resolve(0); }
        });
      }
      declare function compute(): Promise<number>;
      function f() { void latest(); }`;
    assert.equal(provenSafe(code), true);
  });

  it("정의를 모르는 함수(선언만 있음)는 증명되지 않는다", () => {
    const code = `
      declare function load(): Promise<void>;
      function f() { load().then(() => console.log("done")); }`;
    assert.equal(provenSafe(code), false);
  });

  it("let 변수에 담긴 promise는 바뀔 수 있어 증명하지 않는다", () => {
    const code = `
      async function safe() { try { await fetch("/a"); } catch {} }
      let pending = safe();
      function f() { pending.then(() => console.log("done")); }`;
    assert.equal(provenSafe(code), false);
  });

  it("평가 케이스의 버그 코드는 하나도 안전으로 증명되지 않는다", () => {
    const buggy = [...CASES, ...HOLDOUT_CASES, ...REAL_CASES].filter(
      (testCase) => testCase.ruleId === "unhandled-promise" && testCase.buggy,
    );
    assert.ok(buggy.length > 0);
    for (const testCase of buggy) {
      assert.equal(provenSafe(testCase.code), false, `${testCase.id}가 안전으로 증명됨`);
    }
  });
});
