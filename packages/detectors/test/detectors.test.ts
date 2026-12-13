import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CASES } from "../../eval/m0/cases.ts";
import { detect, type Signal } from "../src/index.ts";

function signalsFor(caseId: string): Signal[] {
  const evalCase = CASES.find((candidate) => candidate.id === caseId);
  if (!evalCase) throw new Error(`케이스 없음: ${caseId}`);
  return detect(evalCase.code).filter((signal) => signal.ruleId === evalCase.ruleId);
}

describe("결정론 탐지기", () => {
  it("해제할 때 새 함수를 넘기면 경보한다 (A3)", () => {
    const [signal] = signalsFor("A3");
    assert.equal(signal?.detectorId, "inline-listener-removal");
    assert.equal(signal?.kind, "alarm");
  });

  it("try 안의 await 없는 then 체인을 경보한다 (C3)", () => {
    const [signal] = signalsFor("C3");
    assert.equal(signal?.detectorId, "unawaited-promise-in-try");
    assert.equal(signal?.kind, "alarm");
  });

  it("subscribe 반환값을 cleanup으로 돌려주면 안전으로 본다 (A8)", () => {
    const [signal] = signalsFor("A8");
    assert.equal(signal?.detectorId, "effect-returns-subscription");
    assert.equal(signal?.kind, "safe");
  });

  it("조건부로만 해제하면 안전으로 보지 않는다 (A4)", () => {
    assert.deepEqual(signalsFor("A4"), []);
  });

  it("catch가 붙은 then 체인은 경보하지 않는다", () => {
    const code = `try { load().then(setData).catch(report); } catch {}`;
    assert.deepEqual(detect(code), []);
  });

  it("두 번째 인자로 실패를 처리하는 then은 경보하지 않는다", () => {
    const code = `try { load().then(setData, report); } catch {}`;
    assert.deepEqual(detect(code), []);
  });

  it("다른 등록이 함께 있으면 안전으로 보지 않는다", () => {
    const code = `useEffect(() => {
  window.addEventListener("resize", onResize);
  return store.subscribe(update);
}, []);`;
    assert.deepEqual(detect(code), []);
  });
});

describe("탐지기는 정답을 거스르지 않는다 (M0 케이스 전체)", () => {
  for (const evalCase of CASES) {
    it(`${evalCase.id} ${evalCase.note}`, () => {
      const signals = detect(evalCase.code).filter((signal) => signal.ruleId === evalCase.ruleId);
      const contradicting = evalCase.buggy ? "safe" : "alarm";
      assert.equal(signals.filter((signal) => signal.kind === contradicting).length, 0);
    });
  }
});
