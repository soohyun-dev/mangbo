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
class RejectionPathFinder {
  private readonly resolver: CalleeResolver;
  private readonly visiting = new Set<ts.Node>();

  constructor(checker: ts.TypeChecker) {
    this.resolver = new CalleeResolver(checker);
  }

  /** 이 식을 평가한 promise가 reject할 수 있는 경로가 보이는가 */
  expression(node: ts.Expression, depth: number): boolean {
    if (depth > MAX_DEPTH) return false;
    const expression = unwrap(node);
    if (ts.isConditionalExpression(expression)) {
      return this.expression(expression.whenTrue, depth) || this.expression(expression.whenFalse, depth);
    }
    if (ts.isBinaryExpression(expression)) {
      return this.expression(expression.left, depth) || this.expression(expression.right, depth);
    }
    if (ts.isIdentifier(expression)) return this.identifier(expression, depth);
    if (ts.isNewExpression(expression)) return this.newPromise(expression, depth);
    if (ts.isCallExpression(expression)) return this.call(expression, depth);
    return false;
  }

  /** 이 함수를 호출하면 reject(async) 또는 reject하는 promise 반환 경로가 보이는가 */
  function(fn: FunctionLike, depth: number): boolean {
    if (depth > MAX_DEPTH || !fn.body || this.visiting.has(fn)) return false;
    this.visiting.add(fn);
    try {
      if (!ts.isBlock(fn.body)) return this.expression(fn.body, depth);
      return this.block(fn.body, isAsync(fn), depth);
    } finally {
      this.visiting.delete(fn);
    }
  }

  private block(body: ts.Block, async: boolean, depth: number): boolean {
    let found = false;
    visitWithinFunction(body, (node) => {
      if (found || isProtectedByTry(node, body)) return;
      // async 함수의 throw는 reject가 된다. 동기 함수의 throw는 이 룰(비동기 실패)의 대상이 아니다.
      if (async && ts.isThrowStatement(node)) found = true;
      else if (ts.isAwaitExpression(node)) found = this.expression(node.expression, depth);
      else if (ts.isReturnStatement(node) && node.expression) found = this.expression(node.expression, depth);
    });
    return found;
  }

  private identifier(identifier: ts.Identifier, depth: number): boolean {
    const declaration = this.resolver.declarationOf(identifier);
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && isConst(declaration)) {
      return this.expression(declaration.initializer, depth + 1);
    }
    return false;
  }

  /** `new Promise((resolve, reject) => ... reject(...))`, 또는 async 실행기 안의 경로 */
  private newPromise(expression: ts.NewExpression, depth: number): boolean {
    const executor = expression.arguments?.[0];
    if (expression.expression.getText() !== "Promise" || !executor || !isFunctionLiteral(executor)) return false;
    const rejectParameter = executor.parameters[1]?.name.getText();
    if (rejectParameter && callsName(executor, rejectParameter)) return true;
    return isAsync(executor) && this.function(executor, depth + 1);
  }

  private call(call: ts.CallExpression, depth: number): boolean {
    const name = calleeName(call);
    const receiver = ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : undefined;
    const [first, second] = call.arguments;

    if (receiver && name === "catch") return this.callback(first, depth);
    if (receiver && name === "then") {
      const fulfilled = this.callback(first, depth);
      return second ? fulfilled || this.callback(second, depth) : fulfilled || this.expression(receiver, depth);
    }
    if (receiver && name === "finally") return this.expression(receiver, depth) || this.callback(first, depth);
    if (receiver?.getText() === "Promise") return this.promiseStatic(name, first, depth);

    // 동적 import는 청크·데이터 로딩이 실패하면 reject한다
    if (call.expression.kind === ts.SyntaxKind.ImportKeyword) return true;
    if (this.resolver.isExternalAsyncApi(call.expression)) return true;
    const fn = this.resolver.functionOf(call.expression);
    return fn !== undefined && this.function(fn, depth + 1);
  }

  private promiseStatic(name: string | undefined, argument: ts.Expression | undefined, depth: number): boolean {
    if (name === "reject") return true;
    if (name === "allSettled" || !argument) return false;
    if (ts.isArrayLiteralExpression(argument)) {
      return argument.elements.some((element) => this.expression(element as ts.Expression, depth));
    }
    // `items.map(item => load(item))`
    if (ts.isCallExpression(argument) && calleeName(argument) === "map") {
      return this.callback(argument.arguments[0], depth);
    }
    return false;
  }

  /** then·catch·finally 콜백 안에서 reject 경로가 보이는가 (콜백 안의 throw는 체인을 reject한다) */
  private callback(callback: ts.Expression | undefined, depth: number): boolean {
    if (!callback) return false;
    const fn = isFunctionLiteral(callback) ? callback : this.resolver.functionOf(callback);
    if (!fn?.body) return false;
    if (!ts.isBlock(fn.body)) return this.expression(fn.body, depth + 1);
    return this.block(fn.body, true, depth + 1);
  }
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
    .filter((target) => !finder.expression(target.promise, 0))
    .map((target) => ({
      detectorId: "no-rejection-path",
      ruleId: "unhandled-promise",
      kind: "safe" as const,
      line: lineOf(sourceFile, target.node),
      message: "호출되는 함수를 따라가도 reject할 경로(외부 API, throw)를 찾지 못했습니다.",
    }));
}

/** 식 하나에서 reject 경로가 보이는가 (테스트·디버깅용) */
export function hasRejectionPath(expression: ts.Expression, checker: ts.TypeChecker): boolean {
  return new RejectionPathFinder(checker).expression(expression, 0);
}
