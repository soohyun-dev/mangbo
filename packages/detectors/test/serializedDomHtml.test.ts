import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HOLDOUT_CASES } from "../../eval/holdout/cases.ts";
import { CASES } from "../../eval/m0/cases.ts";
import { detectSerializedDomHtml } from "../src/serializedDomHtml.ts";
import { typedSnippet } from "../src/index.ts";

function safe(code: string): boolean {
  const { sourceFile, checker } = typedSnippet(code);
  return detectSerializedDomHtml(sourceFile, checker).length > 0;
}

describe("DOM 직렬화 HTML", () => {
  it("SVG 요소를 직렬화한 값을 넣으면 안전", () => {
    const code = `declare function exportToSvg(): Promise<SVGSVGElement>;
      async function render(node: HTMLElement) { const svg = await exportToSvg(); node.innerHTML = svg.outerHTML; }`;
    assert.equal(safe(code), true);
  });

  it("const에 담아 넘겨도 따라간다", () => {
    const code = `function copy(target: HTMLElement, source: HTMLElement) { const markup = source.innerHTML; target.innerHTML = markup; }`;
    assert.equal(safe(code), true);
  });

  it("이름만 같은 다른 객체의 outerHTML은 안전이 아니다", () => {
    const code = `function render(node: HTMLElement, data: { outerHTML: string }) { node.innerHTML = data.outerHTML; }`;
    assert.equal(safe(code), false);
  });

  it("문자열을 이어 붙인 HTML은 안전이 아니다", () => {
    const code = `function render(node: HTMLElement, name: string) { node.innerHTML = "<b>" + name + "</b>"; }`;
    assert.equal(safe(code), false);
  });

  it("평가 케이스의 버그 코드는 하나도 안전으로 보지 않는다", () => {
    for (const testCase of [...CASES, ...HOLDOUT_CASES].filter((item) => item.ruleId === "html-injection" && item.buggy)) {
      assert.equal(safe(testCase.code), false, testCase.id);
    }
  });
});
