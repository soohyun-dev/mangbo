import ts from "typescript";
import { calleeName, isFunctionLiteral, lineOf, visitWithinFunction } from "./ast.ts";
import {
  CalleeResolver,
  type FunctionLike,
  isAsync,
  isConst,
  isPlainValue,
  isProtectedByTry,
  MAX_DEPTH,
  unwrap,
} from "./calleeResolver.ts";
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
/**
 * 실패를 내부에서 처리해 reject하지 않는 라이브러리 호출. 패키지와 이름, 인자 수가 모두 맞아야 한다.
 * - SWR `mutate()`: 인자 없이 부르면 다시 가져오기만 한다. fetcher 실패는 SWR이 잡아 error 상태로 둔다
 *   (데이터나 함수를 넘기면 그 실패는 다시 던지므로 제외)
 * - react-hook-form `trigger()`: 검증 실패는 false로 돌려준다
 * - nuqs `useQueryState(s)`의 setter: URL 갱신이 끝나면 새 URLSearchParams로 풀린다
 * - react-call `Dialog.call()`: 대화상자가 닫힐 때 응답으로 풀린다 (reject 경로가 없다)
 * - Next.js Pages Router `router.push/replace`: 이동 실패는 Next가 처리하고(전체 새로고침) boolean으로 풀린다
 * - TanStack Query `refetch()`: 실패는 결과의 error로 돌려준다 (`{ throwOnError: true }`를 넘기면 던지므로 인자 없을 때만)
 */
const NEVER_REJECTING: { packages: RegExp; names: Set<string>; maxArguments: number }[] = [
  { packages: /\/node_modules\/swr\//, names: new Set(["mutate", "KeyedMutator"]), maxArguments: 0 },
  { packages: /\/node_modules\/react-hook-form\//, names: new Set(["trigger", "UseFormTrigger"]), maxArguments: 2 },
  { packages: /\/node_modules\/nuqs\//, names: new Set(["SetValues", "UseQueryStateReturn"]), maxArguments: 2 },
  { packages: /\/node_modules\/react-call\//, names: new Set(["CallFunction"]), maxArguments: 1 },
  { packages: /\/node_modules\/@tanstack\/query-core\//, names: new Set(["refetch"]), maxArguments: 0 },
  { packages: /\/node_modules\/next\/dist\/shared\/lib\/router\//, names: new Set(["push", "replace"]), maxArguments: 3 },
];

class ContainmentProver {
  private readonly checker: ts.TypeChecker;
  private readonly resolver: CalleeResolver;
  private readonly visiting = new Set<ts.Node>();

  constructor(checker: ts.TypeChecker) {
    this.checker = checker;
    this.resolver = new CalleeResolver(checker);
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
    return this.resolver.isNotPromise(value) || this.expression(value, depth);
  }

  private identifier(identifier: ts.Identifier, depth: number): boolean {
    const declaration = this.resolver.declarationOf(identifier);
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
    if (this.isNeverRejectingLibraryCall(call)) return true;

    const fn = this.resolver.functionOf(call.expression);
    return fn !== undefined && this.function(fn, depth + 1);
  }

  /** 라이브러리가 실패를 내부에서 처리해 reject하지 않는다고 알려진 호출 */
  private isNeverRejectingLibraryCall(call: ts.CallExpression): boolean {
    const names = new Set([calleeName(call) ?? ""]);
    const files = new Set<string>();
    const declaration = this.resolver.declarationOf(unwrap(call.expression));
    if (declaration) files.add(declaration.getSourceFile().fileName);
    // 이름을 바꿔 받은 함수(`const { mutate: refresh } = useSWR(...)`)는 타입의 호출 시그니처로 알아본다
    const signature = this.checker.getTypeAtLocation(call.expression).getCallSignatures()[0]?.getDeclaration();
    if (signature) {
      files.add(signature.getSourceFile().fileName);
      for (let node: ts.Node | undefined = signature; node; node = node.parent) {
        if ((ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) && node.name) names.add(node.name.text);
      }
    }
    return NEVER_REJECTING.some(
      (library) =>
        [...files].some((file) => library.packages.test(file)) &&
        [...names].some((name) => library.names.has(name)) &&
        call.arguments.length <= library.maxArguments,
    );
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
    const fn = isFunctionLiteral(callback) ? callback : this.resolver.functionOf(callback);
    return fn !== undefined && this.function(fn, depth + 1);
  }

  /** 실패 처리기가 다시 던지지 않는가 */
  private handlerDoesNotThrow(handler: ts.Expression, depth: number): boolean {
    return this.callback(handler, depth);
  }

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
      message: {
        en: "The called function handles its own failures and never rejects.",
        ko: "호출되는 함수를 따라가 보니 실패를 내부에서 처리해 reject하지 않는다.",
      },
    }));
}

/** 식 하나가 reject하지 않음을 증명할 수 있는가 (테스트·디버깅용) */
export function isContainedPromise(expression: ts.Expression, checker: ts.TypeChecker): boolean {
  return new ContainmentProver(checker).expression(expression, 0);
}
