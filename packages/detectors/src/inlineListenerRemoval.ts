import type ts from "typescript";
import { findCalls, isFunctionLiteral, lineOf } from "./ast.ts";
import type { Signal } from "./signal.ts";

/**
 * `removeEventListener(type, () => ...)`처럼 해제할 때 새 함수를 넘기면
 * 등록된 리스너와 참조가 달라 아무것도 해제되지 않는다. 구조만으로 확실한 버그다.
 */
export function detectInlineListenerRemoval(sourceFile: ts.SourceFile): Signal[] {
  return findCalls(sourceFile, "removeEventListener")
    .filter((call) => isFunctionLiteral(call.arguments[1]))
    .map((call) => ({
      detectorId: "inline-listener-removal",
      ruleId: "effect-cleanup",
      kind: "alarm",
      line: lineOf(sourceFile, call),
      message: {
        en: "`removeEventListener` receives a newly created function, so the registered listener is never removed.",
        ko: "`removeEventListener`에 새로 만든 함수를 넘겨 등록한 리스너가 해제되지 않는다.",
      },
    }));
}
