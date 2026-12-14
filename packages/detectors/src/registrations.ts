import ts from "typescript";
import { calleeName, isFunctionLiteral } from "./ast.ts";

/**
 * effect 안에서 정리가 필요한 등록.
 * 한 번 실행하고 끝나는 타이머(setTimeout, requestAnimationFrame)는 스스로 끝나므로 넣지 않는다.
 */
export type Registration =
  | { kind: "listener"; call: ts.CallExpression; target: string; eventType: string; handler: string }
  | { kind: "observer"; call: ts.CallExpression; target: string }
  | { kind: "interval"; call: ts.CallExpression; handle?: string }
  | { kind: "subscription"; call: ts.CallExpression; handle?: string };

const SUBSCRIBE_NAMES = /^(subscribe|listen|watch|on[A-Z]\w*)$/;
const GLOBAL_TARGETS = new Set(["window", "document", "document.body", "document.documentElement", "globalThis", "self"]);

/** `a?.b!.c` → `a.b.c`: 같은 대상을 가리키는 표기 차이를 없앤다. */
export function normalizeReference(text: string): string {
  return text.replace(/\?\./g, ".").replace(/!/g, "").replace(/\s+/g, "");
}

/** 등록 결과를 담은 이름: `const id = setInterval(...)`, `ref.current = subscribe(...)` */
function resultHandle(call: ts.CallExpression): string | undefined {
  const parent = call.parent;
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    return normalizeReference(parent.left.getText());
  }
  return undefined;
}

/** 매번 같은 값을 가리키는 참조인가: 변수나 속성. 호출·함수 식은 평가할 때마다 새 값이다. */
function isStableReference(node: ts.Expression): boolean {
  return ts.isIdentifier(node) || (ts.isPropertyAccessExpression(node) && isStableReference(node.expression)) || node.kind === ts.SyntaxKind.ThisKeyword;
}

/**
 * 구독은 콜백을 받는다. `onClose(event)`처럼 값을 넘기는 호출은 콜백 prop 호출이지 구독이 아니다.
 * on* 이름은 prop 호출이 흔하므로 함수 식을 직접 받을 때만 구독으로 본다.
 */
function receivesCallback(call: ts.CallExpression, name: string): boolean {
  const isCallbackLike = (argument: ts.Expression): boolean =>
    isFunctionLiteral(argument) ||
    (!name.startsWith("on") && (ts.isIdentifier(argument) || ts.isPropertyAccessExpression(argument)));
  return call.arguments.some(isCallbackLike);
}

export function asRegistration(call: ts.CallExpression): Registration | undefined {
  const name = calleeName(call);
  const callee = call.expression;
  const target = ts.isPropertyAccessExpression(callee) ? normalizeReference(callee.expression.getText()) : undefined;

  if (name === "addEventListener" && target !== undefined) {
    const [eventType, handler] = call.arguments;
    if (!eventType || !handler) return undefined;
    // `fn.bind(x)`나 `() => ...`처럼 식으로 만든 핸들러는 해제할 때 같은 글자로 써도 다른 함수다.
    if (!isStableReference(handler)) return { kind: "listener", call, target, eventType: eventType.getText(), handler: "" };
    return { kind: "listener", call, target, eventType: eventType.getText(), handler: handler.getText() };
  }
  if (name === "observe" && target !== undefined) return { kind: "observer", call, target };
  if (name === "setInterval") return { kind: "interval", call, handle: resultHandle(call) };
  if (name && SUBSCRIBE_NAMES.test(name) && receivesCallback(call, name)) {
    return { kind: "subscription", call, handle: resultHandle(call) };
  }
  return undefined;
}

/** 컴포넌트가 사라져도 남는 대상(전역)에 대한 등록인가: 정리하지 않으면 반드시 새는 등록 */
export function isGlobalRegistration(registration: Registration): boolean {
  if (registration.kind === "interval") return true;
  return registration.kind === "listener" && GLOBAL_TARGETS.has(registration.target);
}

/** cleanup 안의 호출 하나가 이 등록을 해제하는가 */
export function releases(call: ts.CallExpression, registration: Registration): boolean {
  const name = calleeName(call);
  const callee = call.expression;
  const target = ts.isPropertyAccessExpression(callee) ? normalizeReference(callee.expression.getText()) : undefined;

  switch (registration.kind) {
    case "listener": {
      const [eventType, handler] = call.arguments;
      return (
        registration.handler !== "" &&
        name === "removeEventListener" &&
        target === registration.target &&
        eventType?.getText() === registration.eventType &&
        handler?.getText() === registration.handler
      );
    }
    case "observer":
      return (name === "disconnect" || name === "unobserve") && target === registration.target;
    case "interval": {
      const [handle] = call.arguments;
      return name === "clearInterval" && handle !== undefined && normalizeReference(handle.getText()) === registration.handle;
    }
    case "subscription":
      return (
        registration.handle !== undefined &&
        (normalizeReference(callee.getText()) === registration.handle ||
          (name === "unsubscribe" && target === registration.handle))
      );
  }
}
