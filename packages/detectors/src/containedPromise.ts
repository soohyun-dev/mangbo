import ts from "typescript";
import { calleeName, isFunctionLiteral, lineOf, visitWithinFunction } from "./ast.ts";
import type { Signal } from "./signal.ts";
import { findPromiseSiteTargets } from "./sites/promiseSites.ts";

/**
 * "이 promise는 reject하지 않는다"를 구조로 증명한다. 증명하지 못하면 모른다(false)로 둔다.
 *
 * 범위: 명시적 throw와 처리되지 않은 비동기 실패(await, then 체인)만 따진다.
 * 호출한 함수가 동기적으로 던지는 프로그래밍 오류는 이 룰의 대상이 아니다.
 *
 * 증명되는 것:
 * - 오류를 삼키는 체인: `.catch(h)`, `.then(ok, h)`에서 h가 다시 던지지 않음
 * - `Promise.allSettled`, reject 인자를 받지 않는 `new Promise(resolve => ...)`
 * - 본문의 모든 throw와 await가 다시 던지지 않는 try 안에 있거나, await 대상이 증명된 함수
 * - 정의를 따라가 위 조건을 만족하는 함수의 호출 (다른 파일 포함, 깊이 제한)
 */
const MAX_DEPTH = 4;
const CALLBACK_WRAPPERS = new Set(["useCallback", "useMemo", "useEffectEvent", "useEvent"]);

type FunctionLike = ts.FunctionLikeDeclaration;

class ContainmentProver {
  private readonly checker: ts.TypeChecker;
  private readonly visiting = new Set<ts.Node>();

  constructor(checker: ts.TypeChecker) {
    this.checker = checker;
  }

  /** 이 식을 평가한 promise가 reject하지 않는가 */
  expression(node: ts.Expression, depth: number): boolean {
    const expression = unwrap(node);
    if (isPlainValue(expression)) return true;
    if (ts.isConditionalExpression(expression)) {
      return this.expression(expression.whenTrue, depth) && this.expression(expression.whenFalse, depth);
    }
    if (ts.isIdentifier(expression)) return this.identifier(expression, depth);
    if (ts.isNewExpression(expression)) return this.newPromise(expression, depth);
    if (ts.isCallExpression(expression)) return this.call(expression, depth);
    return false;
  }

  /** 이 함수를 호출한 결과가 reject하지 않는가 (async가 아니면 반환값이 reject하지 않는가) */
  function(fn: FunctionLike, depth: number): boolean {
    if (depth > MAX_DEPTH || !fn.body || this.visiting.has(fn)) return false;
    this.visiting.add(fn);
    try {
      if (!ts.isBlock(fn.body)) return this.returnedValue(fn.body, depth);
      return this.block(fn.body, depth);
    } finally {
      this.visiting.delete(fn);
    }
  }

  private block(body: ts.Block, depth: number): boolean {
    let contained = true;
    visitWithinFunction(body, (node) => {
      if (!contained || isProtectedByTry(node, body)) return;
      if (ts.isThrowStatement(node)) contained = false;
      else if (ts.isAwaitExpression(node)) contained = this.expression(node.expression, depth);
      else if (ts.isReturnStatement(node) && node.expression) contained = this.returnedValue(node.expression, depth);
    });
    return contained;
  }

  /** 반환값: promise가 아닌 값이거나, reject하지 않는 promise */
  private returnedValue(value: ts.Expression, depth: number): boolean {
    return this.isNotPromise(value) || this.expression(value, depth);
  }

  private isNotPromise(value: ts.Expression): boolean {
    const type = this.checker.getTypeAtLocation(value);
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return false;
    const parts = type.isUnion() ? type.types : [type];
    return parts.every((part) => !part.getProperty("then"));
  }

  private identifier(identifier: ts.Identifier, depth: number): boolean {
    const declaration = this.declarationOf(identifier);
    if (!declaration) return false;
    if (ts.isVariableDeclaration(declaration) && declaration.initializer && isConst(declaration)) {
      return this.expression(declaration.initializer, depth + 1);
    }
    return false;
  }

  /** `new Promise(resolve => ...)`: reject 인자를 받지 않고, async 실행기라면 그 본문도 증명된다 */
  private newPromise(expression: ts.NewExpression, depth: number): boolean {
    const executor = expression.arguments?.[0];
    if (expression.expression.getText() !== "Promise" || !executor || !isFunctionLiteral(executor)) return false;
    if (executor.parameters.length >= 2) return false;
    return !isAsync(executor) || this.function(executor, depth + 1);
  }

  private call(call: ts.CallExpression, depth: number): boolean {
    const name = calleeName(call);
    const receiver = ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : undefined;
    const [first, second] = call.arguments;

    if (receiver && name === "catch") return first !== undefined && this.handlerDoesNotThrow(first, depth);
    if (receiver && name === "then") {
      if (second) return this.callback(first, depth) && this.handlerDoesNotThrow(second, depth);
      return this.expression(receiver, depth) && this.callback(first, depth);
    }
    if (receiver && name === "finally") return this.expression(receiver, depth) && this.callback(first, depth);
    if (receiver?.getText() === "Promise") return this.promiseStatic(name, first, depth);

    const fn = this.functionOf(call.expression);
    return fn !== undefined && this.function(fn, depth + 1);
  }

  private promiseStatic(name: string | undefined, argument: ts.Expression | undefined, depth: number): boolean {
    if (name === "allSettled") return true;
    if (name === "resolve") return argument === undefined || this.expression(argument, depth);
    if (name !== "all" || !argument) return false;
    if (ts.isArrayLiteralExpression(argument)) {
      return argument.elements.every((element) => this.expression(element as ts.Expression, depth));
    }
    // `items.map(item => contained(item))`
    if (ts.isCallExpression(argument) && calleeName(argument) === "map") {
      return this.callback(argument.arguments[0], depth);
    }
    return false;
  }

  /** then·finally 콜백: 없으면 통과, 있으면 그 함수가 증명되어야 한다 */
  private callback(callback: ts.Expression | undefined, depth: number): boolean {
    if (!callback) return true;
    const fn = isFunctionLiteral(callback) ? callback : this.functionOf(callback);
    return fn !== undefined && this.function(fn, depth + 1);
  }

  /** 실패 처리기가 다시 던지지 않는가 */
  private handlerDoesNotThrow(handler: ts.Expression, depth: number): boolean {
    return this.callback(handler, depth);
  }

  /**
   * 호출 대상 식의 함수 정의를 찾는다: 같은 파일, import, 속성, 구조 분해, useCallback 감싸기.
   * 선언으로 못 찾으면 타입의 유일한 호출 시그니처가 가리키는 구현을 쓴다
   * (props로 넘어온 함수의 타입이 구현에서 왔을 때).
   */
  private functionOf(callee: ts.Expression, hops = 0): FunctionLike | undefined {
    if (hops > MAX_DEPTH) return undefined;
    const target = unwrap(callee);
    if (isFunctionLiteral(target)) return target;
    return this.functionFromDeclaration(target, hops) ?? this.functionFromSignature(target);
  }

  private functionFromSignature(target: ts.Expression): FunctionLike | undefined {
    const signatures = this.checker.getTypeAtLocation(target).getCallSignatures();
    if (signatures.length !== 1) return undefined;
    const declaration = signatures[0].getDeclaration();
    return declaration && ts.isFunctionLike(declaration) && "body" in declaration && declaration.body
      ? (declaration as FunctionLike)
      : undefined;
  }

  private functionFromDeclaration(target: ts.Expression, hops: number): FunctionLike | undefined {
    const declaration = this.declarationOf(target);
    if (!declaration) return undefined;

    if (ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration)) return declaration;
    const initializer = initializerOf(declaration);
    if (!initializer) return undefined;
    const value = unwrap(initializer);
    if (isFunctionLiteral(value)) return value;
    if (ts.isCallExpression(value) && CALLBACK_WRAPPERS.has(calleeName(value) ?? "")) {
      const wrapped = value.arguments[0];
      return wrapped && isFunctionLiteral(wrapped) ? wrapped : undefined;
    }
    if (ts.isIdentifier(value) || ts.isPropertyAccessExpression(value)) return this.functionOf(value, hops + 1);
    return undefined;
  }

  private declarationOf(node: ts.Expression): ts.Declaration | undefined {
    const location = ts.isPropertyAccessExpression(node) ? node.name : node;
    let symbol = this.checker.getSymbolAtLocation(location);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = this.checker.getAliasedSymbol(symbol);
    const declaration = symbol?.declarations?.[0];
    if (!declaration) return undefined;

    // `return { load }` → `const load = ...`
    if (ts.isShorthandPropertyAssignment(declaration)) {
      return this.checker.getShorthandAssignmentValueSymbol(declaration)?.declarations?.[0];
    }
    // `const { onGenerate } = useTextGeneration()` → 반환 객체의 onGenerate
    if (ts.isBindingElement(declaration) && ts.isObjectBindingPattern(declaration.parent)) {
      const source = declaration.parent.parent;
      if (!ts.isVariableDeclaration(source) || !source.initializer) return undefined;
      const property = this.checker
        .getTypeAtLocation(source.initializer)
        .getProperty((declaration.propertyName ?? declaration.name).getText());
      const propertyDeclaration = property?.declarations?.[0];
      if (propertyDeclaration && ts.isShorthandPropertyAssignment(propertyDeclaration)) {
        return this.checker.getShorthandAssignmentValueSymbol(propertyDeclaration)?.declarations?.[0];
      }
      return propertyDeclaration;
    }
    return declaration;
  }
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isAwaitExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function isPlainValue(node: ts.Expression): boolean {
  return (
    ts.isLiteralExpression(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    (ts.isIdentifier(node) && node.text === "undefined")
  );
}

function isAsync(fn: ts.FunctionLikeDeclaration): boolean {
  return fn.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
}

function isConst(declaration: ts.VariableDeclaration): boolean {
  return ts.isVariableDeclarationList(declaration.parent) && (declaration.parent.flags & ts.NodeFlags.Const) !== 0;
}

function initializerOf(declaration: ts.Declaration): ts.Expression | undefined {
  if (
    ts.isVariableDeclaration(declaration) ||
    ts.isPropertyDeclaration(declaration) ||
    ts.isPropertyAssignment(declaration)
  ) {
    return declaration.initializer;
  }
  return undefined;
}

/** catch 블록(과 finally)이 다시 던지지 않는 try의 try 블록 안에 있는가 */
function isProtectedByTry(node: ts.Node, boundary: ts.Node): boolean {
  for (let current = node.parent; current && current !== boundary; current = current.parent) {
    if (!ts.isTryStatement(current) || !current.catchClause) continue;
    const insideTryBlock = current.tryBlock.pos <= node.pos && node.end <= current.tryBlock.end;
    if (insideTryBlock && !rethrows(current.catchClause.block) && !(current.finallyBlock && rethrows(current.finallyBlock))) {
      return true;
    }
  }
  return false;
}

function rethrows(block: ts.Block): boolean {
  let found = false;
  visitWithinFunction(block, (node) => {
    if (ts.isThrowStatement(node)) found = true;
  });
  return found;
}

/**
 * 결과를 버리는 promise가 reject하지 않음을 증명하면 안전 신호.
 * 정의를 따라가야 하므로 타입 정보(Program)가 있을 때만 동작한다.
 */
export function detectContainedPromises(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  if (!checker) return [];
  const prover = new ContainmentProver(checker);
  return findPromiseSiteTargets(sourceFile)
    .filter((target) => prover.expression(target.promise, 0))
    .map((target) => ({
      detectorId: "contained-promise",
      ruleId: "unhandled-promise",
      kind: "safe" as const,
      line: lineOf(sourceFile, target.node),
      message: "호출되는 함수를 따라가 보니 실패를 내부에서 처리해 reject하지 않습니다.",
    }));
}

/** 식 하나가 reject하지 않음을 증명할 수 있는가 (테스트·디버깅용) */
export function isContainedPromise(expression: ts.Expression, checker: ts.TypeChecker): boolean {
  return new ContainmentProver(checker).expression(expression, 0);
}
