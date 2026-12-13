import ts from "typescript";
import { calleeName, lineOf, methodChain, visitDescendants, visitWithinFunction } from "./ast.ts";
import type { Signal } from "./signal.ts";

/** `.then(onFulfilled)`로 끝나고 실패 처리(`.catch`, `.then`의 두 번째 인자)가 없는 체인인가 */
function isUnhandledThenChain(expression: ts.Expression): boolean {
  const chain = methodChain(expression);
  const thenCalls = chain.filter((call) => calleeName(call) === "then");
  const hasCatch = chain.some((call) => calleeName(call) === "catch");
  const hasRejectionHandler = thenCalls.some((call) => call.arguments.length >= 2);
  return thenCalls.length > 0 && !hasCatch && !hasRejectionHandler;
}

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
        message: "try/catch는 await하지 않은 promise의 reject를 잡지 못합니다.",
      });
    });
  });

  return signals;
}
