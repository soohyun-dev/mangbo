import ts from "typescript";
import { calleeName, isFunctionLiteral, lineOf, visitWithinFunction } from "./ast.ts";
import {
  CalleeResolver,
  type FunctionLike,
  isAsync,
  isConst,
  isProtectedByTry,
  MAX_DEPTH,
  unwrap,
} from "./calleeResolver.ts";
import type { Signal } from "./signal.ts";
import { findPromiseSiteTargets } from "./sites/promiseSites.ts";

/**
 * "이 promise가 reject할 수 있는 경로"를 코드에서 찾는다. 찾지 못하면 묻지 않는다.
 *
 * 저오탐 원칙: catch가 없다는 사실만으로는 경보하지 않는다. 실패가 실제로 나올 곳을 보여야 한다.
 * - try 밖의 명시적 throw, Promise.reject, reject를 부르는 new Promise
 * - 외부 비동기 API 호출 (표준 라이브러리·패키지 선언: fetch, response.json, clipboard 등)
 * - 위 경로를 가진 함수의 호출 (정의를 다른 파일까지 따라감, 깊이 제한)
 * 정의를 모르는 호출(any, 본문 없는 props 타입)은 경로로 치지 않는다.
 */
/** reject가 나올 수 있는 곳 하나 */
export interface RejectionOrigin {
  /** 외부 API 호출 식(`navigator.clipboard.writeText`), `throw`, `import()` 등 */
  source: string;
  /** 표준 라이브러리·패키지 선언에서 온 외부 API인가 */
  external: boolean;
}

class RejectionPathFinder {
  private readonly resolver: CalleeResolver;
  private readonly visiting = new Set<ts.Node>();
  /** 지금 따라가는 호출에서 매개변수에 넘어온 인자: `runBusy("k", async () => …)`의 `work` → 화살표 함수 */
  private readonly arguments = new Map<ts.Declaration, ts.Expression>();
  private readonly origins: RejectionOrigin[] = [];

  constructor(checker: ts.TypeChecker) {
    this.resolver = new CalleeResolver(checker);
  }

  /** 이 식에서 reject가 나올 수 있는 곳을 모두 모은다 (첫 경로에서 멈추지 않는다: 심각도는 모든 경로로 정한다) */
  originsOf(node: ts.Expression): RejectionOrigin[] {
    this.origins.length = 0;
    this.expression(node, 0);
    return [...this.origins];
  }

  private found(source: string, external = false): void {
    this.origins.push({ source, external });
  }

  private expression(node: ts.Expression, depth: number): void {
    if (depth > MAX_DEPTH) return;
    const expression = unwrap(node);
    if (ts.isConditionalExpression(expression)) {
      this.expression(expression.whenTrue, depth);
      this.expression(expression.whenFalse, depth);
    } else if (ts.isBinaryExpression(expression)) {
      this.expression(expression.left, depth);
      this.expression(expression.right, depth);
    } else if (ts.isIdentifier(expression)) this.identifier(expression, depth);
    else if (ts.isNewExpression(expression)) this.newPromise(expression, depth);
    else if (ts.isCallExpression(expression)) this.call(expression, depth);
  }

  /** 이 함수를 호출하면 reject(async)하거나 reject하는 promise를 돌려주는 곳 */
  private function(fn: FunctionLike, depth: number): void {
    if (depth > MAX_DEPTH || !fn.body || this.visiting.has(fn)) return;
    this.visiting.add(fn);
    try {
      if (!ts.isBlock(fn.body)) this.expression(fn.body, depth);
      else this.block(fn.body, isAsync(fn), depth);
    } finally {
      this.visiting.delete(fn);
    }
  }

  private block(body: ts.Block, async: boolean, depth: number): void {
    visitWithinFunction(body, (node) => {
      if (isProtectedByTry(node, body)) return;
      // async 함수의 throw는 reject가 된다. 동기 함수의 throw는 이 룰(비동기 실패)의 대상이 아니다.
      if (async && ts.isThrowStatement(node)) this.found("throw");
      else if (ts.isAwaitExpression(node)) this.expression(node.expression, depth);
      else if (ts.isReturnStatement(node) && node.expression) this.expression(node.expression, depth);
    });
  }

  private identifier(identifier: ts.Identifier, depth: number): void {
    const declaration = this.resolver.declarationOf(identifier);
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && isConst(declaration)) {
      this.expression(declaration.initializer, depth + 1);
    }
  }

  /** `new Promise((resolve, reject) => ... reject(...))`, 또는 async 실행기 안의 경로 */
  private newPromise(expression: ts.NewExpression, depth: number): void {
    const executor = expression.arguments?.[0];
    if (expression.expression.getText() !== "Promise" || !executor || !isFunctionLiteral(executor)) return;
    const rejectParameter = executor.parameters[1]?.name.getText();
    if (rejectParameter && callsName(executor, rejectParameter)) this.found("reject()");
    if (isAsync(executor)) this.function(executor, depth + 1);
  }

  private call(call: ts.CallExpression, depth: number): void {
    const name = calleeName(call);
    const receiver = ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : undefined;
    const [first, second] = call.arguments;

    if (receiver && name === "catch") return this.callback(first, depth);
    if (receiver && name === "then") {
      this.callback(first, depth);
      if (second) this.callback(second, depth);
      else this.expression(receiver, depth);
      return;
    }
    if (receiver && name === "finally") {
      this.expression(receiver, depth);
      return this.callback(first, depth);
    }
    if (receiver?.getText() === "Promise") return this.promiseStatic(name, first, depth);

    // 동적 import는 청크·데이터 로딩이 실패하면 reject한다
    if (call.expression.kind === ts.SyntaxKind.ImportKeyword) return this.found("import()");
    // 이 호출에서 넘겨받은 콜백을 부르는 곳: 타입 계약이 아니라 실제로 넘긴 함수를 따라간다
    const passed = this.passedArgument(call.expression);
    if (passed) return this.passedCallback(passed, depth);
    if (this.resolver.isExternalAsyncApi(call.expression)) {
      return this.found(normalizeCallee(call.expression), this.resolver.isLibraryDeclared(call.expression));
    }
    const fn = this.resolver.functionOf(call.expression);
    if (fn) this.withArguments(fn, call.arguments, () => this.function(fn, depth + 1));
  }

  /** 매개변수 이름으로 부른 함수에, 지금 따라가는 호출이 넘긴 인자 */
  private passedArgument(callee: ts.Expression): ts.Expression | undefined {
    const target = unwrap(callee);
    if (!ts.isIdentifier(target)) return undefined;
    const declaration = this.resolver.declarationOf(target);
    return declaration && ts.isParameter(declaration) ? this.arguments.get(declaration) : undefined;
  }

  /** 넘겨받은 콜백: 구현이 보이면 그 본문을, 안 보이면 타입 계약대로(promise면 경로) */
  private passedCallback(argument: ts.Expression, depth: number): void {
    if (depth > MAX_DEPTH) return;
    // 넘긴 쪽도 넘겨받은 콜백을 그대로 넘겼다: `run(k, work)` 안의 `work`
    const outer = this.passedArgument(argument);
    if (outer && outer !== argument) return this.passedCallback(outer, depth + 1);
    const fn = this.resolver.functionOf(argument);
    if (fn) return this.function(fn, depth + 1);
    if (this.resolver.isExternalAsyncApi(argument)) this.found(normalizeCallee(argument), this.resolver.isLibraryDeclared(argument));
  }

  /** fn을 따라가는 동안 매개변수를 이 호출의 인자에 묶어 둔다 */
  private withArguments(fn: FunctionLike, args: ts.NodeArray<ts.Expression>, visit: () => void): void {
    const bound: ts.Declaration[] = [];
    fn.parameters.forEach((parameter, index) => {
      const argument = args[index];
      if (!argument || parameter.dotDotDotToken || !ts.isIdentifier(parameter.name)) return;
      this.arguments.set(parameter, argument);
      bound.push(parameter);
    });
    try {
      visit();
    } finally {
      for (const parameter of bound) this.arguments.delete(parameter);
    }
  }

  private promiseStatic(name: string | undefined, argument: ts.Expression | undefined, depth: number): void {
    if (name === "reject") return this.found("Promise.reject");
    if (name === "allSettled" || !argument) return;
    if (ts.isArrayLiteralExpression(argument)) {
      for (const element of argument.elements) this.expression(element as ts.Expression, depth);
    } else if (ts.isCallExpression(argument) && calleeName(argument) === "map") {
      // `items.map(item => load(item))`
      this.callback(argument.arguments[0], depth);
    }
  }

  /** then·catch·finally 콜백 안에서 reject가 나오는 곳 (콜백 안의 throw는 체인을 reject한다) */
  private callback(callback: ts.Expression | undefined, depth: number): void {
    if (!callback) return;
    const fn = isFunctionLiteral(callback) ? callback : this.resolver.functionOf(callback);
    if (!fn?.body) return;
    if (!ts.isBlock(fn.body)) this.expression(fn.body, depth + 1);
    else this.block(fn.body, true, depth + 1);
  }
}

function normalizeCallee(callee: ts.Expression): string {
  return callee.getText().replace(/\?\./g, ".").replace(/!/g, "").replace(/\s+/g, "");
}

/**
 * 실패해도 사용자 피드백만 빠지는 브라우저 API: 복사·공유·진동·전체화면·미디어 재생·화면 꺼짐 방지.
 * 데이터 손실이나 멈춘 화면으로 이어지지 않는다.
 */
const MINOR_BROWSER_APIS = /(^|\.)(clipboard\.(writeText|write|readText|read)|share|vibrate|requestFullscreen|exitFullscreen|play|wakeLock\.request)$/;

export type Severity = "critical" | "minor";

/** 경로가 모두 경미한 브라우저 API에서만 나오면 경미, 아니면 크리티컬 */
export function severityOf(origins: RejectionOrigin[]): Severity {
  const allMinor =
    origins.length > 0 && origins.every((origin) => origin.external && MINOR_BROWSER_APIS.test(origin.source));
  return allMinor ? "minor" : "critical";
}

function callsName(fn: FunctionLike, name: string): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) found = true;
    node.forEachChild(visit);
  };
  if (fn.body) visit(fn.body);
  return found;
}

/**
 * 결과를 버리는 promise에서 reject 경로를 찾지 못하면 안전 신호(LLM에 묻지 않음).
 * 정의를 따라가야 하므로 타입 정보(Program)가 있을 때만 동작한다.
 */
export function detectMissingRejectionPaths(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  if (!checker) return [];
  const finder = new RejectionPathFinder(checker);
  return findPromiseSiteTargets(sourceFile)
    .filter((target) => finder.originsOf(target.promise).length === 0)
    .map((target) => ({
      detectorId: "no-rejection-path",
      ruleId: "unhandled-promise",
      kind: "safe" as const,
      line: lineOf(sourceFile, target.node),
      message: {
        en: "Following the called functions found no path that rejects (external API, throw).",
        ko: "호출되는 함수를 따라가도 reject할 경로(외부 API, throw)를 찾지 못했다.",
      },
    }));
}

/** 식 하나에서 reject 경로가 보이는가 (테스트·디버깅용) */
export function hasRejectionPath(expression: ts.Expression, checker: ts.TypeChecker): boolean {
  return new RejectionPathFinder(checker).originsOf(expression).length > 0;
}

/**
 * then 체인 지점의 심각도. 같은 줄의 promise 지점을 찾아 reject 경로의 출처로 정한다.
 * 타입 정보가 없거나 경로를 못 찾으면 크리티컬(기본값)로 둔다.
 */
export function promiseSiteSeverity(sourceFile: ts.SourceFile, line: number, checker?: ts.TypeChecker): Severity {
  const target = findPromiseSiteTargets(sourceFile).find((candidate) => lineOf(sourceFile, candidate.node) === line);
  if (target?.droppedCall) return "minor";
  if (!checker || !target) return "critical";
  if (notifiesUserOnFailure(target.promise, checker)) return "minor";
  return severityOf(new RejectionPathFinder(checker).originsOf(target.promise));
}

/** 사용자에게 실패를 알리는 호출: toast, toast.error, notifications.show, message.error, setError … */
const USER_FEEDBACK = /^(toast|notify|alert|enqueueSnackbar|showToast|showError|setError)$|^(toast|notifications?)\.\w+$|(^|\.)message\.error$/;

function notifiesUser(block: ts.Node): boolean {
  let found = false;
  visitWithinFunction(block, (node) => {
    if (ts.isCallExpression(node) && USER_FEEDBACK.test(node.expression.getText())) found = true;
  });
  return found;
}

/**
 * 실패하면 사용자에게 알리고 나서 다시 던지는 호출인가. rejection은 남지만 화면은 실패를 알려 주므로 경미로 둔다.
 * - 본문 전체를 감싼 try의 catch가 알린다 (`catch (err) { toast(…); throw err }`)
 * - `useMutation({ onError })`의 `mutateAsync`
 */
function notifiesUserOnFailure(promise: ts.Expression, checker: ts.TypeChecker): boolean {
  const call = unwrap(promise);
  if (!ts.isCallExpression(call)) return false;
  const mutation = mutationOf(call.expression, checker);
  if (mutation) return hasOnError(mutation);
  const fn = new CalleeResolver(checker).functionOf(call.expression);
  if (!fn?.body || !ts.isBlock(fn.body)) return false;
  const statements = fn.body.statements;
  const tryStatement = statements.find(ts.isTryStatement);
  const awaitsOutside = statements.some((statement) => statement !== tryStatement && containsAwait(statement));
  return tryStatement?.catchClause !== undefined && !awaitsOutside && notifiesUser(tryStatement.catchClause.block);
}

function containsAwait(node: ts.Node): boolean {
  let found = ts.isAwaitExpression(node);
  visitWithinFunction(node, (child) => {
    if (ts.isAwaitExpression(child)) found = true;
  });
  return found;
}

/** `mutateAsync`(이름을 바꿔 받아도)가 나온 `useMutation(...)` 호출 */
function mutationOf(callee: ts.Expression, checker: ts.TypeChecker): ts.CallExpression | undefined {
  // `mutation.mutateAsync(...)`
  if (ts.isPropertyAccessExpression(callee) && callee.name.text === "mutateAsync") {
    const declaration = checker.getSymbolAtLocation(callee.expression)?.declarations?.[0];
    const initializer = declaration && ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
    return initializer && isUseMutation(initializer) ? (unwrap(initializer) as ts.CallExpression) : undefined;
  }
  // `const { mutateAsync: save } = useMutation(...)`
  if (!ts.isIdentifier(callee)) return undefined;
  const declaration = checker.getSymbolAtLocation(callee)?.declarations?.[0];
  if (!declaration || !ts.isBindingElement(declaration) || (declaration.propertyName ?? declaration.name).getText() !== "mutateAsync") {
    return undefined;
  }
  const holder = declaration.parent.parent;
  const initializer = ts.isVariableDeclaration(holder) ? holder.initializer : undefined;
  return initializer && isUseMutation(initializer) ? (unwrap(initializer) as ts.CallExpression) : undefined;
}

function isUseMutation(expression: ts.Expression): boolean {
  const call = unwrap(expression);
  return ts.isCallExpression(call) && calleeName(call) === "useMutation";
}

function hasOnError(mutation: ts.CallExpression): boolean {
  return mutation.arguments.some(
    (argument) => ts.isObjectLiteralExpression(argument) && argument.properties.some((property) => property.name?.getText() === "onError"),
  );
}
