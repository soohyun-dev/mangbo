import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HOLDOUT_CASES } from "../../eval/holdout/cases.ts";
import { CASES } from "../../eval/m0/cases.ts";
import { REAL_CASES } from "../../eval/real/cases.ts";
import { detectHandledByReceiver } from "../src/handledByReceiver.ts";
import { typedSnippet } from "../src/index.ts";

function safeLines(code: string): number[] {
  const { sourceFile, checker } = typedSnippet(code);
  return detectHandledByReceiver(sourceFile, checker).map((signal) => signal.line);
}

const PRELUDE = `declare function startTransition(fn: () => Promise<void>): void;
declare const toast: { promise(p: Promise<unknown>, o: object): void; error(m: string): void };
declare function save(values: string): Promise<void>;
`;

/** openstatus 폼: 받은 onSubmit의 promise를 try 안에서 await한다 */
const HANDLING_FORM = `function Form({ onSubmit }: { onSubmit: (values: string) => Promise<void> }) {
  function submitAction(values: string) {
    startTransition(async () => {
      try {
        const promise = onSubmit(values);
        toast.promise(promise, { loading: "Saving..." });
        await promise;
      } catch (error) {
        console.error(error);
      }
    });
  }
  return <form onSubmit={() => submitAction("x")} />;
}
`;

describe("콜백을 받는 컴포넌트가 실패를 처리", () => {
  it("폼이 onSubmit의 promise를 try 안에서 await하면 안전 (openstatus)", () => {
    const code = `${PRELUDE}${HANDLING_FORM}
export function Page() {
  return <Form onSubmit={async (values) => {
    await save(values);
  }} />;
}`;
    assert.deepEqual(safeLines(code), [21]);
  });

  it("props.onSubmit으로 받아 await를 try로 감싸도 안전", () => {
    const code = `${PRELUDE}
function Form(props: { onSubmit: (values: string) => Promise<void> }) {
  const run = async () => {
    try { await props.onSubmit("x"); } catch { toast.error("Failed"); }
  };
  return <button onClick={run} />;
}
export function Page() {
  return <Form onSubmit={async (values) => {
    await save(values);
  }} />;
}`;
    assert.deepEqual(safeLines(code), [13]);
  });

  it("다른 폼으로 넘기는 시트도 따라간다 (openstatus playbook)", () => {
    const code = `${PRELUDE}${HANDLING_FORM}
function Sheet({ onSubmit }: { onSubmit: (values: string) => Promise<void> }) {
  return <Form onSubmit={async (values) => {
    await onSubmit(values);
  }} />;
}
export function Page() {
  return <Sheet onSubmit={async (values) => {
    await save(values);
  }} />;
}`;
    assert.ok(safeLines(code).includes(26));
  });

  it("받는 컴포넌트가 try 없이 await하면 안전이 아니다", () => {
    const code = `${PRELUDE}
function Form({ onSubmit }: { onSubmit: (values: string) => Promise<void> }) {
  return <button onClick={async () => { await onSubmit("x"); }} />;
}
export function Page() {
  return <Form onSubmit={async (values) => {
    await save(values);
  }} />;
}`;
    assert.deepEqual(safeLines(code), []);
  });

  it("prop을 다른 곳에 넘겨 버리면 모른다", () => {
    const code = `${PRELUDE}
declare function handleSubmit(fn: (values: string) => Promise<void>): () => void;
function Form({ onSubmit }: { onSubmit: (values: string) => Promise<void> }) {
  return <form onSubmit={handleSubmit(onSubmit)} />;
}
export function Page() {
  return <Form onSubmit={async (values) => {
    await save(values);
  }} />;
}`;
    assert.deepEqual(safeLines(code), []);
  });

  it("DOM 요소(button)는 반환한 promise를 버리므로 안전이 아니다", () => {
    const code = `${PRELUDE}
export function Page() {
  return <button onClick={async () => {
    await save("x");
  }} />;
}`;
    assert.deepEqual(safeLines(code), []);
  });

  it("평가 케이스의 버그 코드는 하나도 안전으로 보지 않는다", () => {
    const buggy = [...CASES, ...HOLDOUT_CASES, ...REAL_CASES].filter((item) => item.ruleId === "unhandled-promise" && item.buggy);
    for (const testCase of buggy) {
      const { sourceFile, checker } = typedSnippet(testCase.code);
      assert.equal(detectHandledByReceiver(sourceFile, checker).length, 0, testCase.id);
    }
  });
});
