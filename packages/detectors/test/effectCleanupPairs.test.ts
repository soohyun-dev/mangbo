import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectEffectCleanupPairs } from "../src/effectCleanupPairs.ts";
import { findSites, parseSource, typedSnippet } from "../src/index.ts";

function kinds(code: string): string[] {
  return detectEffectCleanupPairs(parseSource(code)).map((signal) => signal.kind);
}

describe("effect 등록·해제 짝", () => {
  it("조기 반환 뒤 등록하고 cleanup에서 해제하면 안전", () => {
    const code = `useEffect(() => {
      if (!node) return undefined;
      const observer = new ResizeObserver(update);
      observer.observe(node);
      node.addEventListener("scroll", onScroll);
      return () => {
        observer.disconnect();
        node.removeEventListener("scroll", onScroll);
      };
    }, [node]);`;
    assert.deepEqual(kinds(code), ["safe"]);
  });

  it("세미콜론 없는 코드도 같은 판정 (shadcn ResizeObserver)", () => {
    const code = `useEffect(() => {
      const container = containerRef.current
      if (!container) return
      const resizeObserver = new ResizeObserver(() => {
        lastWidthRef.current = container.getBoundingClientRect().width
      })
      resizeObserver.observe(container)
      return () => resizeObserver.disconnect()
    }, [])`;
    assert.deepEqual(kinds(code), ["safe"]);
  });

  it("세미콜론 없는 코드에서 해제 전에 빠져나가는 길이 있으면 안전이 아니다", () => {
    const code = `useEffect(() => {
      window.addEventListener("resize", onResize)
      if (disabled) return
      return () => window.removeEventListener("resize", onResize)
    }, [])`;
    assert.deepEqual(kinds(code), []);
  });

  it("간결한 cleanup 화살표도 해제로 본다", () => {
    const code = `useEffect(() => {
      document.fonts.addEventListener("loadingdone", onLoad);
      return () => document.fonts.removeEventListener("loadingdone", onLoad);
    }, []);`;
    assert.deepEqual(kinds(code), ["safe"]);
  });

  it("setInterval 핸들을 clearInterval하면 안전", () => {
    const code = `useEffect(() => {
      const id = setInterval(tick, 1000);
      return () => clearInterval(id);
    }, []);`;
    assert.deepEqual(kinds(code), ["safe"]);
  });

  it("다른 이벤트나 다른 핸들러를 해제하면 안전이 아니다", () => {
    const wrongEvent = `useEffect(() => {
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("scroll", onResize);
    }, []);`;
    const wrongHandler = `useEffect(() => {
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onOther);
    }, []);`;
    assert.deepEqual(kinds(wrongEvent), []);
    assert.deepEqual(kinds(wrongHandler), []);
  });

  it("bind나 인라인 함수 핸들러는 같은 글자로 해제해도 다른 함수라 안전이 아니다", () => {
    const code = `useEffect(() => {
      window.addEventListener("resize", this.onResize.bind(this));
      return () => window.removeEventListener("resize", this.onResize.bind(this));
    }, []);`;
    assert.deepEqual(kinds(code), []);
  });

  it("등록과 cleanup 사이에 빠져나가는 반환이 있으면 안전이 아니다", () => {
    const code = `useEffect(() => {
      node.addEventListener("scroll", onScroll);
      if (disabled) return;
      return () => node.removeEventListener("scroll", onScroll);
    }, []);`;
    assert.deepEqual(kinds(code), []);
  });

  it("핸들러가 나중에 얻은 자원을 cleanup이 다루지 않으면 안전이 아니다", () => {
    const code = `useEffect(() => {
      const handleScroll = () => {
        if (!removeRef.current) removeRef.current = addScrollListener(viewport, onChange);
      };
      viewport.addEventListener("scroll", handleScroll);
      return () => viewport.removeEventListener("scroll", handleScroll);
    }, []);`;
    assert.deepEqual(kinds(code), []);
  });

  it("핸들러 안의 값 계산은 자원이 아니다", () => {
    const code = `useEffect(() => {
      const observer = new ResizeObserver(() => { sizeRef.current = getRootFontSize(); });
      observer.observe(node);
      return () => observer.disconnect();
    }, []);`;
    assert.deepEqual(kinds(code), ["safe"]);
  });

  it("window 리스너나 setInterval에 cleanup이 아예 없으면 경보", () => {
    const listener = `useEffect(() => { window.addEventListener("resize", onResize); }, []);`;
    const interval = `useEffect(() => { setInterval(tick, 1000); }, []);`;
    assert.deepEqual(kinds(listener), ["alarm"]);
    assert.deepEqual(kinds(interval), ["alarm"]);
  });

  it("컴포넌트 소유 요소의 리스너는 cleanup이 없어도 경보하지 않는다 (LLM에 맡김)", () => {
    const code = `useEffect(() => { ref.current.addEventListener("click", onClick); }, []);`;
    assert.deepEqual(kinds(code), []);
  });

  it("값만 넘기는 on* 콜백 prop 호출은 등록이 아니라 지점도 아니다", () => {
    const code = `useEffect(() => {
      onEnabledChange(true);
      return () => onEnabledChange(false);
    }, [onEnabledChange]);`;
    assert.deepEqual(kinds(code), []);
    assert.equal(findSites(parseSource(code)).length, 0);
  });
});

describe("핸들러 안의 콜백 prop 호출", () => {
  it("on* prop에 값을 넘기는 호출은 구독이 아니라 짝 분석을 막지 않는다", () => {
    const code = `useEffect(() => {
      if (onCloseRequest) {
        const handler = (event) => {
          if (!ref.current?.contains(event.target)) batch(() => onCloseRequest(event));
        };
        document.addEventListener("pointerdown", handler, false);
        return () => document.removeEventListener("pointerdown", handler, false);
      }
    }, [onCloseRequest]);`;
    assert.deepEqual(kinds(code), ["safe"]);
  });
});

describe("중첩 함수 안의 등록과 구독 반환", () => {
  it("중첩 함수에서 observe해도 cleanup이 그 observer를 disconnect하면 안전", () => {
    const code = `useEffect(() => {
      const observer = new ResizeObserver(update);
      observer.observe(region);
      const observeItems = () => { for (const item of items()) observer.observe(item); };
      observeItems();
      return () => observer.disconnect();
    }, []);`;
    assert.deepEqual(kinds(code), ["safe"]);
  });

  it("중첩 함수에서 리스너를 등록하면 횟수를 몰라 안전이 아니다", () => {
    const code = `useEffect(() => {
      node.addEventListener("scroll", onScroll);
      const later = () => window.addEventListener("resize", onResize);
      later();
      return () => node.removeEventListener("scroll", onScroll);
    }, []);`;
    assert.deepEqual(kinds(code), []);
  });

  it("once 리스너는 스스로 해제된다", () => {
    const code = `useEffect(() => {
      const wait = () => new Promise((resolve) => window.addEventListener("focus", () => resolve(null), { once: true }));
      wait();
      document.addEventListener("keydown", onKey);
      return () => document.removeEventListener("keydown", onKey);
    }, []);`;
    assert.deepEqual(kinds(code), ["safe"]);
  });

  it("해제 함수를 돌려주는 구독을 그대로 반환하면 타입 정보가 있을 때 안전", () => {
    const code = `
      declare const api: { onStateChange(selector: string, callback: (value: number) => void): () => void };
      declare function useEffect(effect: () => void | (() => void), deps: unknown[]): void;
      useEffect(() => {
        if (!api) return;
        return api.onStateChange("zoom", (value) => console.log(value));
      }, []);`;
    const { sourceFile, checker } = typedSnippet(code);
    assert.deepEqual(detectEffectCleanupPairs(sourceFile, checker).map((signal) => signal.kind), ["safe"]);
    assert.deepEqual(kinds(code), [], "타입 정보가 없으면 확정하지 않는다");
  });

  it("객체를 돌려주는 구독(RxJS)을 반환하면 안전이 아니다", () => {
    const code = `
      declare const source: { subscribe(callback: (value: number) => void): { unsubscribe(): void } };
      declare function useEffect(effect: () => void | (() => void), deps: unknown[]): void;
      useEffect(() => {
        return source.subscribe((value) => console.log(value));
      }, []);`;
    const { sourceFile, checker } = typedSnippet(code);
    assert.deepEqual(detectEffectCleanupPairs(sourceFile, checker), []);
  });
});
