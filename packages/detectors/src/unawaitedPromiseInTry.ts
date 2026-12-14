import ts from "typescript";
import { lineOf, visitDescendants, visitWithinFunction } from "./ast.ts";
import { isUnhandledThenChain } from "./promiseChain.ts";
import type { Signal } from "./signal.ts";

/**
 * try 블록 안에서 await 없이 promise 체인을 시작하면, reject는 catch를 지나간 뒤에 일어나
 * 잡히지 않는다. 체인 결과를 버리는 문(expression statement)만 본다: 반환하거나 대입하면
 * 다른 곳에서 처리할 수 있으므로 판단하지 않는다.
 */
export function detectUnawaitedPromiseInTry(sourceFile: ts.SourceFile): Signal[] {
  const signals: Signal[] = [];

  visitDescendants(sourceFile, (node) => {
    if (!ts.isTryStatement(node)) return;

    visitWithinFunction(node.tryBlock, (child) => {
      if (!ts.isExpressionStatement(child) || !isUnhandledThenChain(child.expression)) return;
      signals.push({
        detectorId: "unawaited-promise-in-try",
        ruleId: "unhandled-promise",
        kind: "alarm",
        line: lineOf(sourceFile, child),
        message: {
          en: "The promise is not awaited, so the surrounding try/catch cannot catch its rejection.",
          ko: "await 없이 둔 promise라 감싼 try/catch가 reject를 잡지 못한다.",
        },
      });
    });
  });

  return signals;
}
