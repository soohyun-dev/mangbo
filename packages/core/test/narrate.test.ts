import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tidyKorean } from "../src/narrate.ts";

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
