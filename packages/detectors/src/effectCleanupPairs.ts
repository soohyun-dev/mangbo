import ts from "typescript";
import { calleeName, isFunctionLiteral, lineOf, visitWithinFunction } from "./ast.ts";
import {
  asRegistration,
  isGlobalRegistration,
  normalizeReference,
  type Registration,
  releases,
} from "./registrations.ts";
import type { Localized, Signal } from "./signal.ts";

const EFFECT_HOOKS = new Set(["useEffect", "useLayoutEffect"]);

function directRegistrations(body: ts.Block): Registration[] {
  const registrations: Registration[] = [];
  visitWithinFunction(body, (node) => {
    const registration = ts.isCallExpression(node) ? asRegistration(node) : undefined;
    if (registration) registrations.push(registration);
  });
  return registrations;
}

/** effect 안의 중첩 함수(핸들러 등)에서 하는 등록 */
function nestedRegistrations(body: ts.Block, direct: Registration[]): Registration[] {
  const directCalls = new Set(direct.map((registration) => registration.call));
  const nested: Registration[] = [];
  const visit = (node: ts.Node): void => {
    const registration = ts.isCallExpression(node) ? asRegistration(node) : undefined;
    if (registration && !directCalls.has(registration.call)) nested.push(registration);
    node.forEachChild(visit);
  };
  body.forEachChild(visit);
  return nested;
}

/** `{ once: true }`로 등록한 리스너는 한 번 실행되면 스스로 해제된다 */
function isOnceListener(registration: Registration): boolean {
  if (registration.kind !== "listener") return false;
  const options = registration.call.arguments[2];
  return (
    options !== undefined &&
    ts.isObjectLiteralExpression(options) &&
    options.properties.some(
      (property) =>
        ts.isPropertyAssignment(property) &&
        property.name.getText() === "once" &&
        property.initializer.kind === ts.SyntaxKind.TrueKeyword,
    )
  );
}

/**
 * 중첩 함수 안의 등록은 언제 몇 번 될지 구조만으로는 모른다. 다만 다음은 횟수와 상관없이 정리된다.
 * - observer.observe(...): cleanup의 observer.disconnect()가 모든 관찰을 한 번에 끊는다
 * - once 리스너: 스스로 해제된다
 */
function isReleasedRegardlessOfCount(registration: Registration, cleanups: ts.Node[]): boolean {
  if (isOnceListener(registration)) return true;
  if (registration.kind !== "observer") return false;
  return cleanups.some((cleanup) => {
    let disconnects = false;
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        calleeName(node) === "disconnect" &&
        ts.isPropertyAccessExpression(node.expression) &&
        normalizeReference(node.expression.expression.getText()) === registration.target
      ) {
        disconnects = true;
      }
      node.forEachChild(visit);
    };
    visit(cleanup);
    return disconnects;
  });
}

/**
 * `return api.onStateChange(selector, callback)`: 구독 호출의 결과(해제 함수)를 그대로 cleanup으로 돌려준다.
 * RxJS subscribe처럼 객체를 돌려주는 API도 있으므로, 타입 정보로 결과가 함수임을 확인할 때만 해제로 본다.
 */
function returnsOwnUnsubscribe(registration: Registration, checker?: ts.TypeChecker): boolean {
  if (registration.kind !== "subscription" || !checker) return false;
  const parent = registration.call.parent;
  if (!ts.isReturnStatement(parent)) return false;
  const type = checker.getTypeAtLocation(registration.call);
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return false;
  return type.getCallSignatures().length > 0;
}

function returnStatements(body: ts.Block): ts.ReturnStatement[] {
  const returns: ts.ReturnStatement[] = [];
  visitWithinFunction(body, (node) => {
    if (ts.isReturnStatement(node)) returns.push(node);
  });
  return returns;
}

/** 정리할 것을 돌려주는 호출: 타이머·프레임 요청, 등록·구독·생성 계열. `getSize()` 같은 값 계산은 아니다. */
const ACQUIRING_CALL = /^(setTimeout|setInterval|requestAnimationFrame|requestIdleCallback|(add|start|create|subscribe|listen|watch|observe|register|open|connect)[A-Z]?\w*)$/;

function isAcquiringCall(node: ts.Expression): boolean {
  return ts.isCallExpression(node) && ACQUIRING_CALL.test(calleeName(node) ?? "");
}

/** 함수 안에서 자원을 얻는 호출로 초기화한 지역 이름: `const listener = addListener(...)` */
function callResultNames(fn: ts.Node): Set<string> {
  const names = new Set<string>();
  visitWithinFunction(fn, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isAcquiringCall(node.initializer)) {
      names.add(node.name.text);
    }
  });
  return names;
}

/**
 * effect 안의 중첩 함수(핸들러 등)가 나중에 얻은 자원 핸들을 바깥 변수나 ref에 담는 곳.
 * 예: `hideTimer = setTimeout(...)`, `ref.current = startLoop(...)`.
 * cleanup이 이 이름을 다루지 않으면 그 자원은 정리되지 않는다.
 */
function handlesAcquiredLater(body: ts.Block): string[] {
  const handles: string[] = [];
  const visit = (node: ts.Node): void => {
    if (isFunctionLiteral(node) || ts.isFunctionDeclaration(node)) {
      const fromCalls = callResultNames(node);
      visitWithinFunction(node, (child) => {
        if (!ts.isBinaryExpression(child) || child.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
        const value = child.right;
        const holdsHandle = isAcquiringCall(value) || (ts.isIdentifier(value) && fromCalls.has(value.text));
        if (holdsHandle) handles.push(normalizeReference(child.left.getText()));
      });
    }
    node.forEachChild(visit);
  };
  body.forEachChild(visit);
  return handles;
}

function returnsSomething(statement: ts.ReturnStatement): boolean {
  const value = statement.expression;
  return value !== undefined && !(ts.isIdentifier(value) && value.text === "undefined");
}

/**
 * 등록 뒤에 반드시 도달하는 cleanup 반환이 그 등록을 해제하는가.
 * - 반환문이 등록을 감싸는 블록에 있고 등록보다 뒤에 있다 (등록하면 그 반환에 도달한다)
 * - 등록과 그 반환 사이에 다른 반환이 없다 (중간에 빠져나가는 길이 없다)
 * - 반환하는 함수 안에서 같은 대상·이벤트·핸들러로 해제한다
 */
function isReleasedOnEveryPath(registration: Registration, returns: ts.ReturnStatement[]): boolean {
  const call = registration.call;
  const cleanup = returns.find((statement) => {
    const block = statement.parent;
    return (
      // pos는 앞 공백을 포함한다: 세미콜론 없는 코드에서는 앞 문장의 끝과 같다. 실제 코드 시작으로 비교한다
      statement.getStart() >= call.end &&
      isFunctionLiteral(statement.expression) &&
      ts.isBlock(block) &&
      block.pos <= call.pos &&
      call.end <= block.end
    );
  });
  if (!cleanup || !isFunctionLiteral(cleanup.expression)) return false;

  const exitsEarly = returns.some(
    (statement) => statement.getStart() >= call.end && statement.getStart() < cleanup.getStart(),
  );
  if (exitsEarly) return false;

  let released = false;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && releases(node, registration)) released = true;
    node.forEachChild(visit);
  };
  visit(cleanup.expression.body);
  return released;
}

/** 정리되지 않는 전역 등록을 망보 말투로: 무엇이 언마운트 뒤에 남는지 */
function describeLeak(registration: Registration): Localized {
  if (registration.kind === "listener") {
    return {
      en: `With no cleanup, the ${registration.eventType} listener on \`${registration.target}\` outlives the component after unmount.`,
      ko: `cleanup이 없어 \`${registration.target}\`의 ${registration.eventType} 리스너가 언마운트 뒤에도 남는다.`,
    };
  }
  return {
    en: "With no cleanup, `setInterval` keeps running after unmount.",
    ko: "cleanup이 없어 `setInterval`이 언마운트 뒤에도 계속 실행된다.",
  };
}

/**
 * useEffect의 등록과 해제가 짝을 이루는지 구조로 확인한다.
 * - 모든 등록이 모든 경로에서 해제되고(once 리스너, 해제 함수를 그대로 반환하는 구독 포함),
 *   중첩 함수 안의 등록도 횟수와 상관없이 정리되며, 핸들러가 나중에 얻은 자원 핸들도 cleanup이 다루면 안전
 *   (조기 반환 + cleanup 패턴을 작은 모델이 자주 오독한다)
 * - 전역 대상(window·document 리스너, setInterval)에 등록하고 cleanup을 아예 반환하지 않으면 경보
 * - 그 밖에는 신호를 내지 않고 LLM 판정에 맡긴다
 */
export function detectEffectCleanupPairs(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  const signals: Signal[] = [];

  const visit = (node: ts.Node): void => {
    node.forEachChild(visit);
    if (!ts.isCallExpression(node) || !EFFECT_HOOKS.has(calleeName(node) ?? "")) return;
    const callback = node.arguments[0];
    if (!isFunctionLiteral(callback) || !ts.isBlock(callback.body)) return;

    const body = callback.body;
    const registrations = directRegistrations(body);
    if (registrations.length === 0) return;

    const returns = returnStatements(body);
    const cleanups = returns.flatMap((statement) =>
      statement.expression && isFunctionLiteral(statement.expression) ? [statement.expression] : [],
    );
    const nestedReleased = nestedRegistrations(body, registrations).every((registration) =>
      isReleasedRegardlessOfCount(registration, cleanups),
    );
    if (!nestedReleased) return;
    const line = lineOf(sourceFile, node);

    const cleanupText = returns
      .filter((statement) => isFunctionLiteral(statement.expression))
      .map((statement) => normalizeReference(statement.getText()))
      .join("\n");
    const laterHandlesReleased = handlesAcquiredLater(body).every((handle) => cleanupText.includes(handle));

    const released = (registration: Registration): boolean =>
      isOnceListener(registration) ||
      returnsOwnUnsubscribe(registration, checker) ||
      isReleasedOnEveryPath(registration, returns);

    if (laterHandlesReleased && registrations.every(released)) {
      signals.push({
        detectorId: "effect-cleanup-pairs",
        ruleId: "effect-cleanup",
        kind: "safe",
        line,
        message: {
          en: "Every registration is released in cleanup with the same target and handler.",
          ko: "모든 등록이 cleanup에서 같은 대상·핸들러로 해제된다.",
        },
      });
      return;
    }

    const leaking = registrations.find(isGlobalRegistration);
    if (leaking && !returns.some(returnsSomething)) {
      signals.push({
        detectorId: "effect-cleanup-pairs",
        ruleId: "effect-cleanup",
        kind: "alarm",
        line,
        message: describeLeak(leaking),
      });
    }
  };

  visit(sourceFile);
  return signals;
}
