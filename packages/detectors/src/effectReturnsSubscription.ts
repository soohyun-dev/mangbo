import ts from "typescript";
import { calleeName, isFunctionLiteral, lineOf, visitDescendants, visitWithinFunction } from "./ast.ts";
import type { Signal } from "./signal.ts";

const EFFECT_HOOKS = new Set(["useEffect", "useLayoutEffect"]);
const SUBSCRIBE_NAMES = /^(subscribe|listen|watch|on[A-Z]\w*)$/;
const REGISTRATION_NAMES = /^(addEventListener|setInterval|setTimeout|subscribe|listen|watch|on[A-Z]\w*)$/;

function registrationCalls(body: ts.Block): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  visitWithinFunction(body, (node) => {
    if (ts.isCallExpression(node) && REGISTRATION_NAMES.test(calleeName(node) ?? "")) {
      calls.push(node);
    }
  });
  return calls;
}

/** effect 본문 맨 바깥에서 무조건 실행되는 `return subscribe(...)`를 찾는다. */
function unconditionalSubscribeReturn(body: ts.Block): ts.CallExpression | undefined {
  for (const statement of body.statements) {
    if (!ts.isReturnStatement(statement) || !statement.expression) continue;
    const returned = statement.expression;
    if (ts.isCallExpression(returned) && SUBSCRIBE_NAMES.test(calleeName(returned) ?? "")) {
      return returned;
    }
  }
  return undefined;
}

/**
 * `useEffect(() => { return store.subscribe(fn); })`는 subscribe가 돌려준 해제 함수를
 * 그대로 cleanup으로 반환하므로 안전하다. 작은 모델이 자주 오판하는 패턴이라 미리 걸러 준다.
 * effect 안의 다른 등록(리스너, 타이머 등)이 하나라도 있으면 판단하지 않는다.
 * 전제: subscribe 계열 API는 해제 함수를 반환한다 (Redux, Zustand, nanostores 등의 관례).
 */
export function detectEffectReturnsSubscription(sourceFile: ts.SourceFile): Signal[] {
  const signals: Signal[] = [];

  visitDescendants(sourceFile, (node) => {
    if (!ts.isCallExpression(node) || !EFFECT_HOOKS.has(calleeName(node) ?? "")) return;
    const callback = node.arguments[0];
    if (!isFunctionLiteral(callback) || !ts.isBlock(callback.body)) return;

    const returned = unconditionalSubscribeReturn(callback.body);
    if (!returned) return;
    const otherRegistrations = registrationCalls(callback.body).filter((call) => call !== returned);
    if (otherRegistrations.length > 0) return;

    signals.push({
      detectorId: "effect-returns-subscription",
      ruleId: "effect-cleanup",
      kind: "safe",
      line: lineOf(sourceFile, returned),
      message: "subscribe가 돌려준 해제 함수를 그대로 cleanup으로 반환합니다.",
    });
  });

  return signals;
}
