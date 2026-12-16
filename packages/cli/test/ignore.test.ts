import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isIgnored } from "../src/ignore.ts";

describe("경보 끄기 주석 (mangbo-ignore)", () => {
  it("경보 줄 끝의 주석은 그 줄의 모든 규칙을 끈다", () => {
    const text = "a();\nsave(); // mangbo-ignore\nb();\n";
    assert.equal(isIgnored(text, 2, "unhandled-promise"), true);
    assert.equal(isIgnored(text, 3, "unhandled-promise"), false);
  });

  it("바로 윗줄의 주석도 되고, 규칙 id를 적으면 그 규칙만 끈다", () => {
    const text = "// mangbo-ignore unhandled-promise -- 다음 폴링에서 다시 시도한다\nsave();\n";
    assert.equal(isIgnored(text, 2, "unhandled-promise"), true);
    assert.equal(isIgnored(text, 2, "html-injection"), false);
  });

  it("여러 규칙을 쉼표로, JSX 주석도 된다", () => {
    const text = "{/* mangbo-ignore html-injection, open-redirect */}\n<div dangerouslySetInnerHTML={{ __html: x }} />\n";
    assert.equal(isIgnored(text, 2, "open-redirect"), true);
    assert.equal(isIgnored(text, 2, "effect-cleanup"), false);
  });

  it("윗줄이 코드면 그 줄 자기 것이지 다음 줄 것이 아니다", () => {
    const text = "save(); // mangbo-ignore\nload();\n";
    assert.equal(isIgnored(text, 2, "unhandled-promise"), false);
  });

  it("두 줄 위의 주석은 닿지 않는다", () => {
    const text = "// mangbo-ignore\n\nsave();\n";
    assert.equal(isIgnored(text, 3, "unhandled-promise"), false);
  });

  it("파일 단위: mangbo-ignore-file", () => {
    assert.equal(isIgnored("// mangbo-ignore-file\na();\nb();\n", 3, "effect-cleanup"), true);
    const only = "// mangbo-ignore-file html-injection\na();\n";
    assert.equal(isIgnored(only, 2, "html-injection"), true);
    assert.equal(isIgnored(only, 2, "unhandled-promise"), false);
  });

  it("흐름 점검은 burrow-map으로 끈다", () => {
    const text = "const t = draw.bonus; // mangbo-ignore burrow-map\n";
    assert.equal(isIgnored(text, 1, "burrow-map"), true);
    assert.equal(isIgnored(text, 1, "unhandled-promise"), false);
  });
});
