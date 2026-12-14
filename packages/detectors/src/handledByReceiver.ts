import ts from "typescript";
import { calleeName, isFunctionLiteral, lineOf, visitDescendants } from "./ast.ts";
import { isProtectedByTry, MAX_DEPTH, unwrap } from "./calleeResolver.ts";
import type { Signal } from "./signal.ts";
import { findPromiseSiteTargets } from "./sites/promiseSites.ts";

type ComponentFunction = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

/** JSX 속성으로 넘긴 함수라면 그 속성과 받는 요소 */
function jsxAttributeOf(fn: ts.Node): { attribute: ts.JsxAttribute; element: ts.JsxOpeningLikeElement } | undefined {
  const container = fn.parent;
  if (!container || !ts.isJsxExpression(container) || !ts.isJsxAttribute(container.parent)) return undefined;
  const attribute = container.parent;
  const element = attribute.parent.parent;
  return ts.isJsxOpeningElement(element) || ts.isJsxSelfClosingElement(element) ? { attribute, element } : undefined;
}

/** 대문자로 시작하는 태그: 직접 만든 컴포넌트 (button 같은 DOM 요소는 반환한 promise를 버린다) */
function isCustomComponent(element: ts.JsxOpeningLikeElement): boolean {
  return ts.isIdentifier(element.tagName) && /^[A-Z]/.test(element.tagName.text);
}

/**
 * 콜백 prop을 받은 컴포넌트가 그 promise의 실패를 직접 처리하는지 따라간다.
 * `<Form onSubmit={async (values) => { await save(values) }} />`에서 Form이
 * `const promise = onSubmit(values); toast.promise(promise, …); await promise;`를 try/catch로 감싸면 처리된다.
 * prop을 부르는 모든 곳이 처리해야 하고, 하나라도 모르면 모른다(false)로 둔다.
 */
class ReceiverProver {
  private readonly checker: ts.TypeChecker;

  constructor(checker: ts.TypeChecker) {
    this.checker = checker;
  }

  /** async 함수가 JSX 속성으로 넘어가고, 받는 컴포넌트가 실패를 처리하는가 */
  handlesCallback(fn: ts.Node, depth: number): boolean {
    if (depth > MAX_DEPTH) return false;
    const passed = jsxAttributeOf(fn);
    if (!passed || !isCustomComponent(passed.element)) return false;
    const component = this.componentOf(passed.element.tagName as ts.Identifier);
    if (!component) return false;
    const calls = this.propCalls(component, passed.attribute.name.getText());
    return calls !== undefined && calls.length > 0 && calls.every((call) => this.handled(call, depth));
  }

  private componentOf(tag: ts.Identifier): ComponentFunction | undefined {
    let symbol = this.checker.getSymbolAtLocation(tag);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = this.checker.getAliasedSymbol(symbol);
    const declaration = symbol?.declarations?.[0];
    if (!declaration) return undefined;
    if (ts.isFunctionDeclaration(declaration) && declaration.body) return declaration;
    if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
      const value = unwrap(declaration.initializer);
      if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) return value;
    }
    return undefined;
  }

  /**
   * 컴포넌트 안에서 prop을 호출하는 곳들. 호출이 아닌 다른 쓰임(다른 함수에 넘김 등)이 있으면 모른다(undefined).
   * 다른 컴포넌트의 같은 이름 prop으로 그대로 넘기는 것(`onSubmit={onSubmit}`)은 그 컴포넌트를 따라간다.
   */
  private propCalls(component: ComponentFunction, prop: string): ts.CallExpression[] | undefined {
    const parameter = component.parameters[0];
    if (!parameter || !component.body) return undefined;

    const isProp = this.propMatcher(parameter, prop);
    if (!isProp) return undefined;

    const calls: ts.CallExpression[] = [];
    let unknownUse = false;
    visitDescendants(component.body, (node) => {
      if (!isProp(node)) return;
      const parent = node.parent;
      if (ts.isCallExpression(parent) && parent.expression === node) calls.push(parent);
      // `obj.onSubmit` 읽기의 바깥 접근식은 위에서 호출로 처리된다
      else if (ts.isPropertyAccessExpression(parent) && parent.expression === node) return;
      else unknownUse = true;
    });
    return unknownUse ? undefined : calls;
  }

  /** prop을 가리키는 식인지 가려내는 함수: `{ onSubmit }` 구조 분해 또는 `props.onSubmit` */
  private propMatcher(parameter: ts.ParameterDeclaration, prop: string): ((node: ts.Node) => boolean) | undefined {
    if (ts.isObjectBindingPattern(parameter.name)) {
      const element = parameter.name.elements.find((item) => (item.propertyName ?? item.name).getText() === prop);
      if (!element || !ts.isIdentifier(element.name)) return undefined;
      const symbol = this.checker.getSymbolAtLocation(element.name);
      return (node) => ts.isIdentifier(node) && node !== element.name && this.checker.getSymbolAtLocation(node) === symbol;
    }
    if (ts.isIdentifier(parameter.name)) {
      const props = this.checker.getSymbolAtLocation(parameter.name);
      return (node) =>
        ts.isPropertyAccessExpression(node) &&
        node.name.text === prop &&
        ts.isIdentifier(node.expression) &&
        this.checker.getSymbolAtLocation(node.expression) === props;
    }
    return undefined;
  }

  /** prop 호출이 돌려준 promise의 실패가 처리되는가 */
  private handled(call: ts.CallExpression, depth: number): boolean {
    const parent = call.parent;
    // `onSubmit(values).catch(...)`
    if (ts.isPropertyAccessExpression(parent) && calleeName(parent.parent as ts.CallExpression) === "catch") return true;
    // `await onSubmit(values)`
    if (ts.isAwaitExpression(parent)) return this.awaitHandled(parent, depth);
    // `const promise = onSubmit(values); … await promise`
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
      const symbol = this.checker.getSymbolAtLocation(parent.name);
      const scope = enclosingFunction(parent);
      if (!scope || !symbol) return false;
      const awaits: ts.AwaitExpression[] = [];
      visitDescendants(scope, (node) => {
        if (ts.isAwaitExpression(node) && ts.isIdentifier(node.expression) && this.checker.getSymbolAtLocation(node.expression) === symbol) {
          awaits.push(node);
        }
      });
      return awaits.length > 0 && awaits.every((node) => this.awaitHandled(node, depth));
    }
    return false;
  }

  /** await가 다시 던지지 않는 try 안에 있거나, 그 await를 품은 함수를 받는 컴포넌트가 처리한다 */
  private awaitHandled(node: ts.AwaitExpression, depth: number): boolean {
    const fn = enclosingFunction(node);
    if (!fn) return false;
    if (isProtectedByTry(node, fn)) return true;
    return isFunctionLiteral(fn as ts.Expression) && this.handlesCallback(fn, depth + 1);
  }
}

function enclosingFunction(node: ts.Node): ts.FunctionLikeDeclaration | undefined {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionLike(current) && "body" in current) return current as ts.FunctionLikeDeclaration;
  }
  return undefined;
}

/** 직접 만든 컴포넌트에 넘긴 async 콜백의 실패를 그 컴포넌트가 처리하면 안전 신호 (타입 정보 필요) */
export function detectHandledByReceiver(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  if (!checker) return [];
  const prover = new ReceiverProver(checker);
  return findPromiseSiteTargets(sourceFile)
    .filter((target) => {
      const fn = ts.isAwaitExpression(target.node) ? enclosingFunction(target.node) : undefined;
      return fn !== undefined && prover.handlesCallback(fn, 0);
    })
    .map((target) => ({
      detectorId: "handled-by-receiver",
      ruleId: "unhandled-promise",
      kind: "safe" as const,
      line: lineOf(sourceFile, target.node),
      message: {
        en: "The component that receives this callback catches its failure.",
        ko: "이 콜백을 받는 컴포넌트가 실패를 처리한다.",
      },
    }));
}
