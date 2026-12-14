import ts from "typescript";
import { calleeName, isFunctionLiteral, lineOf, visitDescendants, visitWithinFunction } from "./ast.ts";
import { CalleeResolver, isConst, MAX_DEPTH, unwrap } from "./calleeResolver.ts";
import type { Signal } from "./signal.ts";
import { findHtmlSinkTargets } from "./sites/htmlSinkSites.ts";

/**
 * 입력을 이스케이프하거나 정화해서 HTML을 만드는 라이브러리 함수.
 * 패키지 이름과 함수 이름이 모두 맞아야 한다 (이름만 같은 프로젝트 함수는 아니다).
 */
const ESCAPING_PRODUCERS: { packages: RegExp; names: Set<string> }[] = [
  // 코드 하이라이터: 코드를 이스케이프한 뒤 색을 입힌 HTML을 만든다
  { packages: /\/node_modules\/(shiki|@shikijs\/[^/]+)\//, names: new Set(["codeToHtml"]) },
  { packages: /\/node_modules\/prismjs\//, names: new Set(["highlight"]) },
  { packages: /\/node_modules\/katex\//, names: new Set(["renderToString"]) },
  // HTML 정화
  { packages: /\/node_modules\/(dompurify|isomorphic-dompurify)\//, names: new Set(["sanitize"]) },
  { packages: /\/node_modules\/sanitize-html\//, names: new Set(["sanitizeHtml", "default"]) },
  // React가 만든 마크업: 텍스트를 이스케이프한다
  { packages: /\/node_modules\/react-dom\//, names: new Set(["renderToString", "renderToStaticMarkup"]) },
];

/** highlight.js: `hljs.highlight(code, …).value` */
const HIGHLIGHT_JS = /\/node_modules\/highlight\.js\//;
const HIGHLIGHT_JS_CALLS = new Set(["highlight", "highlightAuto"]);

const STATE_HOOKS = new Set(["useState"]);

/** 배열 원소를 콜백 첫 인자로 넘기는 메서드 */
const ELEMENT_CALLBACKS = new Set(["map", "forEach", "filter", "find", "findLast", "some", "every", "flatMap"]);
/** 배열 원소 하나를 돌려주는 메서드 */
const ELEMENT_PICKERS = new Set(["find", "findLast", "at"]);

/**
 * HTML로 넣는 값이 이스케이프·정화된 라이브러리 출력에서만 오는지 따라간다.
 * - 직접 호출, const, `await`, `Promise.all([...])`
 * - 프로젝트 함수: 모든 return이 그런 값
 * - `then(([light, dark]) => …)`의 매개변수: then을 건 promise가 그런 값
 * - `useState`: 초기값과 모든 setter 호출 인자가 그런 값
 * - 코드에 고정된 배열의 원소 속성: `BASES.map((item) => item.meta.logo)`에서 모든 원소의 그 속성이 문자열 상수
 * 하나라도 모르면 모른다(false)로 둔다.
 */
class EscapedHtmlProver {
  private readonly checker: ts.TypeChecker;
  private readonly resolver: CalleeResolver;
  private readonly sourceFile: ts.SourceFile;
  private readonly visiting = new Set<ts.Node>();

  constructor(sourceFile: ts.SourceFile, checker: ts.TypeChecker) {
    this.sourceFile = sourceFile;
    this.checker = checker;
    this.resolver = new CalleeResolver(checker);
  }

  value(node: ts.Expression, depth: number): boolean {
    if (depth > MAX_DEPTH) return false;
    const expression = unwrap(node);
    if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) return true;
    if (ts.isConditionalExpression(expression)) {
      return this.value(expression.whenTrue, depth) && this.value(expression.whenFalse, depth);
    }
    if (ts.isBinaryExpression(expression) && FALLBACK_OPERATORS.has(expression.operatorToken.kind)) {
      return this.value(expression.left, depth) && this.value(expression.right, depth);
    }
    if (ts.isPropertyAccessExpression(expression)) {
      if (expression.name.text === "value" && this.isHighlightJsCall(unwrap(expression.expression))) return true;
      return this.constantProperty(expression);
    }
    if (ts.isCallExpression(expression)) return this.call(expression, depth);
    if (ts.isIdentifier(expression)) return this.identifier(expression, depth);
    return false;
  }

  private call(call: ts.CallExpression, depth: number): boolean {
    if (this.isProducer(call.expression)) return true;
    if (call.expression.getText() === "Promise.all") {
      const [items] = call.arguments;
      return !!items && ts.isArrayLiteralExpression(items) && items.elements.every((item) => this.value(item as ts.Expression, depth));
    }
    const fn = this.resolver.functionOf(call.expression);
    return fn !== undefined && this.returns(fn, depth + 1);
  }

  /** 함수의 모든 반환값이 이스케이프된 HTML인가 */
  private returns(fn: ts.FunctionLikeDeclaration, depth: number): boolean {
    if (!fn.body || this.visiting.has(fn)) return false;
    if (!ts.isBlock(fn.body)) return this.value(fn.body, depth);
    this.visiting.add(fn);
    try {
      const returned: ts.Expression[] = [];
      let unknown = false;
      visitWithinFunction(fn.body, (node) => {
        if (ts.isReturnStatement(node)) {
          if (node.expression) returned.push(node.expression);
          else unknown = true;
        }
      });
      return !unknown && returned.length > 0 && returned.every((value) => this.value(value, depth));
    } finally {
      this.visiting.delete(fn);
    }
  }

  private identifier(identifier: ts.Identifier, depth: number): boolean {
    const declaration = this.resolver.declarationOf(identifier);
    if (!declaration || this.visiting.has(declaration)) return false;
    this.visiting.add(declaration);
    try {
      if (ts.isVariableDeclaration(declaration)) {
        return isConst(declaration) && !!declaration.initializer && this.value(declaration.initializer, depth + 1);
      }
      if (ts.isParameter(declaration)) return this.callbackArgument(declaration, depth);
      if (ts.isBindingElement(declaration) && ts.isArrayBindingPattern(declaration.parent)) {
        return this.arrayElement(declaration, depth);
      }
      return false;
    } finally {
      this.visiting.delete(declaration);
    }
  }

  /** `[a, b] = …`의 한 원소 */
  private arrayElement(element: ts.BindingElement, depth: number): boolean {
    const pattern = element.parent as ts.ArrayBindingPattern;
    const owner = pattern.parent;
    if (ts.isParameter(owner)) return this.callbackArgument(owner, depth);
    if (!ts.isVariableDeclaration(owner) || !owner.initializer || !isConst(owner)) return false;

    const initializer = unwrap(owner.initializer);
    if (ts.isCallExpression(initializer) && STATE_HOOKS.has(calleeName(initializer) ?? "")) {
      return pattern.elements.indexOf(element) === 0 && this.state(initializer, pattern, depth);
    }
    // `const [light, dark] = await Promise.all([...])`
    return this.value(owner.initializer, depth + 1);
  }

  /** `then(cb)` 콜백의 첫 매개변수: then을 건 promise가 이스케이프된 값으로 끝나는가 */
  private callbackArgument(parameter: ts.ParameterDeclaration, depth: number): boolean {
    const fn = parameter.parent;
    if (!isFunctionLiteral(fn as ts.Expression) || fn.parameters[0] !== parameter) return false;
    const call = fn.parent;
    if (!ts.isCallExpression(call) || call.arguments[0] !== fn || calleeName(call) !== "then") return false;
    return ts.isPropertyAccessExpression(call.expression) && this.value(call.expression.expression, depth + 1);
  }

  /** useState 값: 초기값과 setter에 넘기는 모든 값이 이스케이프된 HTML */
  private state(hook: ts.CallExpression, pattern: ts.ArrayBindingPattern, depth: number): boolean {
    const [initial] = hook.arguments;
    if (initial && !this.value(initial, depth + 1)) return false;
    const setter = pattern.elements[1];
    if (!setter || !ts.isBindingElement(setter) || !ts.isIdentifier(setter.name)) return false;
    const setterSymbol = this.checker.getSymbolAtLocation(setter.name);
    if (!setterSymbol) return false;

    const values: (ts.Expression | undefined)[] = [];
    visitDescendants(this.sourceFile, (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        if (this.checker.getSymbolAtLocation(node.expression) === setterSymbol) values.push(node.arguments[0]);
      }
    });
    return values.every((value) => value !== undefined && !isFunctionLiteral(value) && this.value(value, depth + 1));
  }

  /** `item.meta.logo`: item이 코드에 고정된 배열의 원소이고, 모든 원소에서 그 속성이 문자열 상수 */
  private constantProperty(access: ts.PropertyAccessExpression): boolean {
    const path: string[] = [];
    let current: ts.Expression = access;
    while (ts.isPropertyAccessExpression(current)) {
      path.unshift(current.name.text);
      current = unwrap(current.expression);
    }
    if (!ts.isIdentifier(current)) return false;
    const elements = this.elementSource(current);
    return elements !== undefined && elements.every((element) => literalAt(element, path));
  }

  /** 이 이름이 코드에 고정된 배열의 원소라면 그 배열의 원소들 */
  private elementSource(identifier: ts.Identifier): ts.Expression[] | undefined {
    // 구조 분해한 매개변수(`{ base }`)는 그 매개변수로 본다
    const raw = this.checker.getSymbolAtLocation(identifier)?.declarations?.[0];
    const declaration =
      raw && ts.isBindingElement(raw) && ts.isObjectBindingPattern(raw.parent) && ts.isParameter(raw.parent.parent)
        ? raw.parent.parent
        : this.resolver.declarationOf(identifier);
    if (!declaration) return undefined;

    // `const base = BASES.find(...)`
    if (ts.isVariableDeclaration(declaration) && isConst(declaration) && declaration.initializer) {
      const initializer = unwrap(declaration.initializer);
      if (!ts.isCallExpression(initializer) || !ELEMENT_PICKERS.has(calleeName(initializer) ?? "")) return undefined;
      return ts.isPropertyAccessExpression(initializer.expression) ? this.constantArray(initializer.expression.expression) : undefined;
    }
    if (!ts.isParameter(declaration)) return undefined;

    // `BASES.map((item) => ...)`
    const fn = declaration.parent;
    const call = fn.parent;
    if (
      isFunctionLiteral(fn as ts.Expression) &&
      fn.parameters[0] === declaration &&
      ts.isCallExpression(call) &&
      call.arguments[0] === fn &&
      ELEMENT_CALLBACKS.has(calleeName(call) ?? "") &&
      ts.isPropertyAccessExpression(call.expression)
    ) {
      return this.constantArray(call.expression.expression);
    }

    // `{ base }: { base: (typeof BASES)[number] }` 또는 `base: (typeof BASES)[number]`
    const type = parameterType(declaration, identifier.text);
    if (!type || !ts.isIndexedAccessTypeNode(type) || type.indexType.kind !== ts.SyntaxKind.NumberKeyword) return undefined;
    let array = type.objectType;
    while (ts.isParenthesizedTypeNode(array)) array = array.type;
    if (ts.isTypeQueryNode(array) && ts.isIdentifier(array.exprName)) return this.constantArray(array.exprName);
    return undefined;
  }

  /** `const BASES = [ {...}, {...} ]`의 원소들 */
  private constantArray(expression: ts.Expression): ts.Expression[] | undefined {
    const target = unwrap(expression);
    if (!ts.isIdentifier(target)) return undefined;
    const declaration = this.resolver.declarationOf(target);
    if (!declaration || !ts.isVariableDeclaration(declaration) || !isConst(declaration) || !declaration.initializer) return undefined;
    const array = unwrap(declaration.initializer);
    return ts.isArrayLiteralExpression(array) ? [...array.elements] : undefined;
  }

  private isProducer(callee: ts.Expression): boolean {
    const target = unwrap(callee);
    const name = ts.isIdentifier(target) ? target.text : ts.isPropertyAccessExpression(target) ? target.name.text : "";
    const file = this.resolver.declarationOf(target)?.getSourceFile().fileName ?? "";
    return ESCAPING_PRODUCERS.some((producer) => producer.packages.test(file) && producer.names.has(name));
  }

  private isHighlightJsCall(expression: ts.Expression): boolean {
    if (!ts.isCallExpression(expression) || !HIGHLIGHT_JS_CALLS.has(calleeName(expression) ?? "")) return false;
    const file = this.resolver.declarationOf(unwrap(expression.expression))?.getSourceFile().fileName ?? "";
    return HIGHLIGHT_JS.test(file);
  }
}

const FALLBACK_OPERATORS = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken]);

/**
 * 객체 상수에서 경로를 따라간 값이 문자열 상수인가.
 * 속성이 없으면 undefined라 HTML이 들어가지 않으므로 통과. 펼치기·계산된 값은 모른다.
 */
function literalAt(element: ts.Expression, path: string[]): boolean {
  let current = unwrap(element);
  for (const key of path) {
    if (!ts.isObjectLiteralExpression(current)) return false;
    if (current.properties.some((property) => ts.isSpreadAssignment(property))) return false;
    const property = current.properties.find((candidate) => candidate.name?.getText() === key);
    if (!property) return true;
    if (!ts.isPropertyAssignment(property)) return false;
    current = unwrap(property.initializer);
  }
  return ts.isStringLiteral(current) || ts.isNoSubstitutionTemplateLiteral(current);
}

/** 매개변수(또는 구조 분해한 매개변수 안의 이름)의 타입 표기 */
function parameterType(parameter: ts.ParameterDeclaration, name: string): ts.TypeNode | undefined {
  if (ts.isIdentifier(parameter.name)) return parameter.type;
  if (!ts.isObjectBindingPattern(parameter.name) || !parameter.type || !ts.isTypeLiteralNode(parameter.type)) return undefined;
  const member = parameter.type.members.find((candidate) => candidate.name?.getText() === name);
  return member && ts.isPropertySignature(member) ? member.type : undefined;
}

/** HTML로 넣는 값이 하이라이터·정화 라이브러리의 출력에서만 오면 안전 신호 (타입 정보 필요) */
export function detectEscapedHtml(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  if (!checker) return [];
  const prover = new EscapedHtmlProver(sourceFile, checker);
  return findHtmlSinkTargets(sourceFile)
    .filter((target) => prover.value(target.value, 0))
    .map((target) => ({
      detectorId: "escaped-html",
      ruleId: "html-injection",
      kind: "safe" as const,
      line: lineOf(sourceFile, target.node),
      message: {
        en: "The HTML comes only from fixed strings in the code or a library that escapes its input.",
        ko: "코드에 고정된 문자열이나 입력을 이스케이프하는 라이브러리가 만든 HTML만 들어간다.",
      },
    }));
}
