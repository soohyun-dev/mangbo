import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { HOLDOUT_CASES } from "../../eval/holdout/cases.ts";
import { CASES } from "../../eval/m0/cases.ts";
import { REAL_CASES } from "../../eval/real/cases.ts";
import { detectContainedPromises } from "../src/containedPromise.ts";
import { projectProgram, typedSnippet } from "../src/index.ts";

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

describe("실패를 내부에서 처리하는 라이브러리 호출", () => {
  const dirs: string[] = [];
  after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  /** 가짜 swr·react-hook-form 선언이 있는 프로젝트에서 page.tsx의 안전 신호 줄 */
  function safeLines(code: string): number[] {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-library-")));
    dirs.push(dir);
    const files: Record<string, string> = {
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, jsx: "preserve", module: "esnext", moduleResolution: "bundler", types: [] } }),
      "node_modules/swr/package.json": JSON.stringify({ name: "swr", types: "index.d.ts" }),
      "node_modules/swr/index.d.ts":
        "export type KeyedMutator<Data> = (data?: Data | Promise<Data>) => Promise<Data | undefined>;\nexport default function useSWR<Data>(key: string): { data?: Data; mutate: KeyedMutator<Data> };\n",
      "node_modules/react-hook-form/package.json": JSON.stringify({ name: "react-hook-form", types: "index.d.ts" }),
      "node_modules/react-hook-form/index.d.ts":
        "export type UseFormTrigger = (name?: string) => Promise<boolean>;\nexport declare function useForm(): { trigger: UseFormTrigger };\n",
      "node_modules/nuqs/package.json": JSON.stringify({ name: "nuqs", types: "index.d.ts" }),
      "node_modules/nuqs/index.d.ts":
        "type SetValues<T> = (values: Partial<T> | null, options?: object) => Promise<URLSearchParams>;\nexport declare function useQueryStates<T>(keys: T): [T, SetValues<T>];\n",
      "node_modules/react-call/package.json": JSON.stringify({ name: "react-call", types: "index.d.ts" }),
      "node_modules/react-call/index.d.ts":
        "declare type CallFunction<Props, Response> = (props: Props) => Promise<Response>;\nexport declare function createCallable<Props, Response>(component: unknown): { call: CallFunction<Props, Response> };\n",
      "node_modules/next/package.json": JSON.stringify({ name: "next" }),
      "node_modules/next/router.d.ts": 'export { useRouter } from "./dist/shared/lib/router/router";\n',
      "node_modules/next/dist/shared/lib/router/router.d.ts":
        "export default class Router { push(url: string, as?: string, options?: object): Promise<boolean>; }\nexport declare function useRouter(): Router;\n",
      "node_modules/@tanstack/query-core/package.json": JSON.stringify({ name: "@tanstack/query-core", types: "index.d.ts" }),
      "node_modules/@tanstack/query-core/index.d.ts":
        "export interface QueryObserverResult { error: unknown }\nexport interface UseQueryResult { refetch: (options?: { throwOnError?: boolean }) => Promise<QueryObserverResult> }\nexport declare function useQuery(options: object): UseQueryResult;\n",
      "page.tsx": code,
    };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    const program = projectProgram(dir, [join(dir, "page.tsx")]);
    const sourceFile = program.getSourceFile(join(dir, "page.tsx"))!;
    return detectContainedPromises(sourceFile, program.getTypeChecker()).map((signal) => signal.line);
  }

  it("SWR의 인자 없는 mutate()는 이름을 바꿔 받아도 reject하지 않는다", () => {
    const code = `import useSWR from "swr";
export function Page() {
  const { mutate } = useSWR<number>("/a");
  const { mutate: refreshCount } = useSWR<number>("/count");
  return <button onClick={async () => {
    await Promise.all([mutate(), refreshCount()]);
  }} />;
}`;
    assert.deepEqual(safeLines(code), [6]);
  });

  it("데이터를 넘기는 mutate(data)는 그 실패를 다시 던지므로 모른다", () => {
    const code = `import useSWR from "swr";
declare function save(): Promise<number>;
export function Page() {
  const { mutate } = useSWR<number>("/a");
  return <button onClick={async () => {
    await mutate(save());
  }} />;
}`;
    assert.deepEqual(safeLines(code), []);
  });

  it("nuqs setter와 react-call의 call()은 reject하지 않는다", () => {
    const code = `import { useQueryStates } from "nuqs";
import { createCallable } from "react-call";
const UploadDialog = createCallable<{ formId: string }, string | null>(null);
export function Page() {
  const [filters, setFilters] = useQueryStates({ page: 1 });
  return <button onClick={() => {
    void setFilters({ page: 2 });
    void UploadDialog.call({ formId: "a" });
  }} />;
}`;
    assert.deepEqual(safeLines(code), [7, 8]);
  });

  it("Next.js Pages Router의 router.push는 reject하지 않는다 (papermark)", () => {
    const code = `import { useRouter } from "next/router";
export function Page() {
  const router = useRouter();
  return <button onClick={() => {
    void router.push("/documents/1");
  }} />;
}`;
    assert.deepEqual(safeLines(code), [5]);
  });

  it("TanStack Query refetch()는 reject하지 않고, throwOnError를 넘기면 모른다 (formbricks)", () => {
    const code = `import { useQuery } from "@tanstack/query-core";
export function Preview() {
  const preview = useQuery({});
  return <button onClick={() => {
    void preview.refetch();
    void preview.refetch({ throwOnError: true });
  }} />;
}`;
    assert.deepEqual(safeLines(code), [5]);
  });

  it("react-hook-form trigger()는 검증 실패를 false로 돌려준다", () => {
    const code = `import { useForm } from "react-hook-form";
export function Page() {
  const form = useForm();
  return <button onClick={async () => {
    if (!(await form.trigger("email"))) return;
  }} />;
}`;
    assert.deepEqual(safeLines(code), [5]);
  });
});
