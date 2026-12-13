import type ts from "typescript";
import { calleeName, methodChain } from "./ast.ts";

/** `.then(onFulfilled)`로 끝나고 실패 처리(`.catch`, `.then`의 두 번째 인자)가 없는 체인인가 */
export function isUnhandledThenChain(expression: ts.Expression): boolean {
  const chain = methodChain(expression);
  const thenCalls = chain.filter((call) => calleeName(call) === "then");
  const hasCatch = chain.some((call) => calleeName(call) === "catch");
  const hasRejectionHandler = thenCalls.some((call) => call.arguments.length >= 2);
  return thenCalls.length > 0 && !hasCatch && !hasRejectionHandler;
}
