import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inventsAcronym, tidyKorean } from "../src/narrate.ts";

describe("한국어 보고 다듬기", () => {
  it("코드·영단어 뒤 조사 앞의 띄어쓰기를 없앤다", () => {
    assert.equal(
      tidyKorean("`method.install()` 가 reject 하면 처리되지 않은 reject 가 된다."),
      "`method.install()`가 reject 하면 처리되지 않은 reject가 된다.",
    );
    assert.equal(tidyKorean("`setInterval` 이 정리되지 않는다."), "`setInterval`이 정리되지 않는다.");
  });

  it("한국어 단어 사이 띄어쓰기는 그대로 둔다", () => {
    assert.equal(tidyKorean("화면이 로딩 상태에 멈춘다."), "화면이 로딩 상태에 멈춘다.");
  });
});

describe("조사 '이나'", () => {
  it("코드 뒤 띄어쓰기를 붙인다", () => {
    assert.equal(tidyKorean("`lotto.json` 이나 `import()`가 실패한다."), "`lotto.json`이나 `import()`가 실패한다.");
  });
});

describe("지어낸 약어", () => {
  const source = "If the dynamic import fails, the unhandled rejection crashes the UI.";
  it("원문에 없는 약어를 쓰면 다시 쓴다", () => {
    assert.equal(inventsAcronym("`dynamic import`가 실패하면 UPR 오류가 발생한다.", source), true);
  });
  it("원문에 있는 약어, 백틱 안의 이름은 괜찮다", () => {
    assert.equal(inventsAcronym("UI가 멈춘다.", source), false);
    assert.equal(inventsAcronym("`JSON.parse`가 실패하면 처리되지 않은 reject가 된다.", source), false);
  });
});
