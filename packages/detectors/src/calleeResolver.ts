import ts from "typescript";
import { calleeName, isFunctionLiteral, visitWithinFunction } from "./ast.ts";

export type FunctionLike = ts.FunctionLikeDeclaration;

/** 정의를 따라가는 최대 단계 */
export const MAX_DEPTH = 4;
const CALLBACK_WRAPPERS = new Set(["useCallback", "useMemo", "useEffectEvent", "useEvent"]);

/** 호출 대상의 정의를 다른 파일까지 찾는다 (타입 정보 필요) */
export class CalleeResolver {
  private readonly checker: ts.TypeChecker;

  constructor(checker: ts.TypeChecker) {
    this.checker = checker;
  }

  /**
   * 호출 대상 식의 함수 정의를 찾는다: 같은 파일, import, 속성, 구조 분해, useCallback 감싸기.
   * 선언으로 못 찾으면 타입의 유일한 호출 시그니처가 가리키는 구현을 쓴다
   * (props로 넘어온 함수의 타입이 구현에서 왔을 때).
   */
  functionOf(callee: ts.Expression, hops = 0): FunctionLike | undefined {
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

  declarationOf(node: ts.Expression): ts.Declaration | undefined {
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
      const name = (declaration.propertyName ?? declaration.name).getText();
      const property = this.checker.getTypeAtLocation(source.initializer).getProperty(name);
      const propertyDeclaration = property?.declarations?.[0];
      if (propertyDeclaration && ts.isShorthandPropertyAssignment(propertyDeclaration)) {
        return this.checker.getShorthandAssignmentValueSymbol(propertyDeclaration)?.declarations?.[0];
      }
      // 반환 타입을 인터페이스로 적은 훅: 타입의 선언에는 본문이 없으니 실제로 돌려주는 객체에서 찾는다
      if (propertyDeclaration && ts.isPropertySignature(propertyDeclaration)) {
        return this.returnedProperty(source.initializer, name) ?? propertyDeclaration;
      }
      return propertyDeclaration;
    }
    return declaration;
  }

  /** `useHook()`이 돌려주는 객체 리터럴에서 이름이 같은 속성의 값 선언 (모든 return이 같은 값을 가리킬 때만) */
  private returnedProperty(initializer: ts.Expression, name: string): ts.Declaration | undefined {
    const call = unwrap(initializer);
    if (!ts.isCallExpression(call)) return undefined;
    const fn = this.functionOf(call.expression);
    if (!fn?.body || !ts.isBlock(fn.body)) return undefined;

    const found = new Set<ts.Declaration>();
    let unknown = false;
    visitWithinFunction(fn.body, (node) => {
      if (!ts.isReturnStatement(node) || !node.expression) return;
      const object = unwrap(node.expression);
      if (!ts.isObjectLiteralExpression(object)) {
        unknown = true;
        return;
      }
      const property = object.properties.find((candidate) => candidate.name?.getText() === name);
      if (property && ts.isShorthandPropertyAssignment(property)) {
        const value = this.checker.getShorthandAssignmentValueSymbol(property)?.declarations?.[0];
        if (value) found.add(value);
        else unknown = true;
      } else if (property && ts.isPropertyAssignment(property)) {
        found.add(property);
      } else {
        unknown = true;
      }
    });
    return !unknown && found.size === 1 ? [...found][0] : undefined;
  }

  /** 값의 타입이 promise가 아님을 확인할 수 있는가 (any·unknown은 모름) */
  isNotPromise(value: ts.Expression): boolean {
    const type = this.checker.getTypeAtLocation(value);
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return false;
    const parts = type.isUnion() ? type.types : [type];
    return parts.every((part) => !part.getProperty("then"));
  }

  /**
   * 구현을 볼 수 없는 비동기 API인가: 본문 없이 타입으로만 선언되고 promise를 돌려준다.
   * - 표준 라이브러리·패키지 선언 (fetch, response.json, clipboard 등): 네트워크·권한 실패
   * - 프로젝트 안의 타입 계약 (`install: () => Promise<boolean>`): 구현이 실패할 수 있다고 타입이 말한다
   * 타입이 any면 모르는 것으로 둔다.
   */
  /** 표준 라이브러리나 패키지(.d.ts)에 선언된 API인가 */
  isLibraryDeclared(callee: ts.Expression): boolean {
    return this.declarationOf(unwrap(callee))?.getSourceFile().isDeclarationFile ?? false;
  }

  isExternalAsyncApi(callee: ts.Expression): boolean {
    const declaration = this.declarationOf(unwrap(callee));
    if (!declaration) return false;
    if (!declaration.getSourceFile().isDeclarationFile && hasBody(declaration)) return false;
    const signatures = this.checker.getTypeAtLocation(callee).getCallSignatures();
    return signatures.some((signature) => !!signature.getReturnType().getProperty("then"));
  }
}

/** 구현 본문이 있는 선언인가 (함수·메서드·함수 값으로 초기화된 변수·속성) */
function hasBody(declaration: ts.Declaration): boolean {
  if (ts.isFunctionLike(declaration)) return "body" in declaration && declaration.body !== undefined;
  const initializer = initializerOf(declaration);
  return initializer !== undefined;
}

export function unwrap(node: ts.Expression): ts.Expression {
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

export function isPlainValue(node: ts.Expression): boolean {
  return (
    ts.isLiteralExpression(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    (ts.isIdentifier(node) && node.text === "undefined")
  );
}

export function isAsync(fn: ts.FunctionLikeDeclaration): boolean {
  return fn.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
}

export function isConst(declaration: ts.VariableDeclaration): boolean {
  return ts.isVariableDeclarationList(declaration.parent) && (declaration.parent.flags & ts.NodeFlags.Const) !== 0;
}

export function initializerOf(declaration: ts.Declaration): ts.Expression | undefined {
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
export function isProtectedByTry(node: ts.Node, boundary: ts.Node): boolean {
  for (let current = node.parent; current && current !== boundary; current = current.parent) {
    if (!ts.isTryStatement(current) || !current.catchClause) continue;
    const insideTryBlock = current.tryBlock.pos <= node.pos && node.end <= current.tryBlock.end;
    if (insideTryBlock && !rethrows(current.catchClause.block) && !(current.finallyBlock && rethrows(current.finallyBlock))) {
      return true;
    }
  }
  return false;
}

export function rethrows(block: ts.Block): boolean {
  let found = false;
  visitWithinFunction(block, (node) => {
    if (ts.isThrowStatement(node)) found = true;
  });
  return found;
}
