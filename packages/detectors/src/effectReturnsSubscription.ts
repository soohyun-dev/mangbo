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

/** 반환값의 타입이 호출 가능한 함수인가 (undefined일 수 있어도). 타입을 모르면(any 포함) 함수로 보지 않는다. */
function returnsFunction(call: ts.CallExpression, checker: ts.TypeChecker): boolean {
  const type = checker.getTypeAtLocation(call);
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return false;
  // `app?.onShown?.(fn)`은 함수 | undefined: effect가 undefined를 돌려주는 것은 정리할 게 없다는 뜻이라 괜찮다
  return checker.getNonNullableType(type).getCallSignatures().length > 0;
}

/**
 * `useEffect(() => { return store.subscribe(fn); })`가 subscribe가 돌려준 해제 함수를
 * 그대로 cleanup으로 반환하면 안전하다. 작은 모델이 자주 오판하는 패턴이라 미리 걸러 준다.
 * 이름만으로는 판단할 수 없다(RxJS subscribe는 함수가 아닌 Subscription 객체를 반환한다).
 * 그래서 타입 정보로 반환값이 함수임을 확인할 수 있을 때만 신호를 낸다.
 * effect 안의 다른 등록(리스너, 타이머 등)이 하나라도 있으면 판단하지 않는다.
 */
export function detectEffectReturnsSubscription(
  sourceFile: ts.SourceFile,
  checker?: ts.TypeChecker,
): Signal[] {
  if (!checker) return [];
  const signals: Signal[] = [];

  visitDescendants(sourceFile, (node) => {
    if (!ts.isCallExpression(node) || !EFFECT_HOOKS.has(calleeName(node) ?? "")) return;
    const callback = node.arguments[0];
    if (!isFunctionLiteral(callback) || !ts.isBlock(callback.body)) return;

    const returned = unconditionalSubscribeReturn(callback.body);
    if (!returned || !returnsFunction(returned, checker)) return;
    const otherRegistrations = registrationCalls(callback.body).filter((call) => call !== returned);
    if (otherRegistrations.length > 0) return;

    signals.push({
      detectorId: "effect-returns-subscription",
      ruleId: "effect-cleanup",
      kind: "safe",
      line: lineOf(sourceFile, returned),
      message: {
        en: "The effect returns the unsubscribe function from subscribe as its cleanup.",
        ko: "subscribe가 돌려준 해제 함수를 그대로 cleanup으로 반환한다.",
      },
    });
  });

  return signals;
}
