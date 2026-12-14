import ts from "typescript";
import { calleeName, isFunctionLiteral, lineOf, visitDescendants } from "../ast.ts";
import type { Site } from "./site.ts";

/** 이 이름의 함수를 거친 값이나 이 이름의 검사로 막은 값은 검증된 것으로 본다 (isSafeRedirect, sanitizeRedirectTo, …) */
const VALIDATOR = /safe|valid|saniti[sz]|allow|internal|relative|trusted|whitelist/i;
/** 사용자가 정하는 값이 들어 있는 곳: URL 쿼리, 폼 */
const USER_INPUT = /(^|\.)(searchParams|query)$|^(formData|searchParamsObj)$/;
/** 값을 그대로 넘기는 변환 */
const PASS_THROUGH = new Set(["String", "decodeURIComponent", "decodeURI", "toString", "trim", "toLowerCase"]);
const MAX_DEPTH = 5;

/** 리다이렉트 대상이 되는 값 */
function redirectTarget(node: ts.Node): ts.Expression | undefined {
  if (ts.isCallExpression(node)) {
    const name = calleeName(node);
    const callee = node.expression;
    if (ts.isIdentifier(callee) && (name === "redirect" || name === "permanentRedirect")) return node.arguments[0];
    if (!ts.isPropertyAccessExpression(callee)) return undefined;
    const receiver = callee.expression.getText();
    if (name === "redirect" && /^(NextResponse|Response)$/.test(receiver)) return node.arguments[0];
    if ((name === "push" || name === "replace") && /router$/i.test(receiver)) return node.arguments[0];
    if ((name === "assign" || name === "replace") && /(^|\.)location$/.test(receiver)) return node.arguments[0];
    return undefined;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    if (/^((window|document|globalThis)\.)?location(\.href)?$/.test(node.left.getText())) return node.right;
  }
  return undefined;
}

/** 이름이 가리키는 가장 가까운 선언 (같은 파일, 바깥 범위로 올라가며) */
function declarationOf(identifier: ts.Identifier): ts.VariableDeclaration | ts.BindingElement | ts.ParameterDeclaration | undefined {
  const name = identifier.text;
  for (let scope: ts.Node | undefined = identifier.parent; scope; scope = scope.parent) {
    if (!(ts.isBlock(scope) || ts.isSourceFile(scope) || ts.isFunctionLike(scope))) continue;
    let found: ts.VariableDeclaration | ts.BindingElement | ts.ParameterDeclaration | undefined;
    visitDescendants(scope, (node) => {
      if (found || node.pos > identifier.pos) return;
      if ((ts.isVariableDeclaration(node) || ts.isBindingElement(node) || ts.isParameter(node)) && ts.isIdentifier(node.name) && node.name.text === name) {
        found = node;
      }
    });
    if (found) return found;
  }
  return undefined;
}

/** `let` 변수라면 쓰이는 곳 앞의 마지막 대입 값, 아니면 초기값 (`x = isValid(x) ? x : undefined`를 따라간다) */
function latestValue(declaration: ts.VariableDeclaration, use: ts.Identifier): ts.Expression | undefined {
  const scope = declaration.parent?.parent?.parent;
  if (!scope || !ts.isIdentifier(declaration.name)) return declaration.initializer;
  const name = declaration.name.text;
  let latest: ts.Expression | undefined = declaration.initializer;
  visitDescendants(scope, (node) => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      node.left.text === name &&
      node.end <= use.pos
    ) {
      latest = node.right;
    }
  });
  return latest;
}

/** 리터럴 앞부분이 같은 사이트의 경로로 고정되는가: "/app/…"는 고정, "/"나 ""는 뒤에 "//evil.com"이 붙을 수 있다 */
function fixesPath(prefix: string): boolean {
  return /^\/[^/\\]/.test(prefix) || /^https?:\/\/[^/]+\//.test(prefix);
}

/**
 * 값이 사용자가 정한 입력에서 그대로 오는가. 그렇다면 그 입력 식을 돌려준다.
 * 검증 함수를 거치거나, 경로가 고정된 템플릿에 들어가거나, URL의 pathname만 쓰면 따라가지 않는다.
 */
function userInputOf(value: ts.Expression, depth = 0): ts.Expression | undefined {
  if (depth > MAX_DEPTH) return undefined;
  const next = (expression: ts.Expression | undefined) => (expression ? userInputOf(expression, depth + 1) : undefined);

  if (ts.isParenthesizedExpression(value) || ts.isAsExpression(value) || ts.isNonNullExpression(value) || ts.isAwaitExpression(value)) {
    return next(value.expression);
  }
  if (ts.isBinaryExpression(value)) {
    const operator = value.operatorToken.kind;
    if (operator === ts.SyntaxKind.QuestionQuestionToken || operator === ts.SyntaxKind.BarBarToken) return next(value.left) ?? next(value.right);
    if (operator === ts.SyntaxKind.PlusToken) {
      const left = ts.isStringLiteralLike(value.left) ? value.left.text : undefined;
      return left !== undefined && fixesPath(left) ? undefined : next(value.left) ?? next(value.right);
    }
    return undefined;
  }
  if (ts.isConditionalExpression(value)) return next(value.whenTrue) ?? next(value.whenFalse);
  if (ts.isTemplateExpression(value)) {
    if (fixesPath(value.head.text)) return undefined;
    return value.templateSpans.length > 0 ? next(value.templateSpans[0].expression) : undefined;
  }
  if (ts.isNewExpression(value) && value.expression.getText() === "URL") return next(value.arguments?.[0]);
  if (ts.isCallExpression(value)) {
    const name = calleeName(value) ?? "";
    if (VALIDATOR.test(name)) return undefined;
    const callee = value.expression;
    if (name === "get" && ts.isPropertyAccessExpression(callee) && isUserInputObject(callee.expression)) return value;
    if (name === "get" && ts.isPropertyAccessExpression(callee) && ts.isNewExpression(callee.expression) && callee.expression.expression.getText() === "URLSearchParams") {
      return value;
    }
    if (PASS_THROUGH.has(name)) return ts.isPropertyAccessExpression(callee) ? next(callee.expression) : next(value.arguments[0]);
    return undefined;
  }
  if (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) {
    if (ts.isPropertyAccessExpression(value) && value.name.text === "pathname") return undefined;
    if (ts.isPropertyAccessExpression(value) && value.name.text === "href") return next(value.expression);
    return isUserInputObject(value.expression) ? value : next(value.expression);
  }
  if (ts.isIdentifier(value)) {
    const declaration = declarationOf(value);
    if (!declaration) return undefined;
    if (ts.isParameter(declaration)) return value.text === "searchParams" ? value : undefined;
    if (ts.isVariableDeclaration(declaration)) return next(latestValue(declaration, value));
    // `const [{ callbackUrl }] = useQueryStates(parsers)`, `const [next] = useQueryState("next")` (nuqs: URL 쿼리 상태)
    if (fromQueryState(declaration)) return value;
    // `const { next } = searchParams` → searchParams.next
    const pattern = declaration.parent;
    const holder = pattern.parent;
    if (ts.isVariableDeclaration(holder) && holder.initializer) {
      return isUserInputObject(holder.initializer) || next(holder.initializer) ? value : undefined;
    }
    // `function Page({ searchParams: { next } })`
    if (ts.isBindingElement(holder) && (holder.propertyName ?? holder.name).getText() === "searchParams") return value;
    return undefined;
  }
  return undefined;
}

/** nuqs `useQueryState(s)`가 돌려준 [값, setter]의 값 쪽에서 구조 분해한 이름인가 */
function fromQueryState(element: ts.BindingElement): boolean {
  let node: ts.Node = element;
  while (ts.isBindingElement(node) || ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) {
    const parent: ts.Node = node.parent;
    if (ts.isArrayBindingPattern(parent) && ts.isBindingElement(node) && parent.elements.indexOf(node) !== 0) return false;
    node = parent;
  }
  if (!ts.isVariableDeclaration(node) || !node.initializer || !ts.isArrayBindingPattern(node.name)) return false;
  const call = node.initializer;
  return ts.isCallExpression(call) && /^useQueryStates?$/.test(calleeName(call) ?? "");
}

function isUserInputObject(expression: ts.Expression): boolean {
  let current = expression;
  while (ts.isParenthesizedExpression(current) || ts.isAwaitExpression(current) || ts.isNonNullExpression(current)) {
    current = current.expression;
  }
  if (USER_INPUT.test(current.getText())) return true;
  if (ts.isCallExpression(current) && calleeName(current) === "useSearchParams") return true;
  if (ts.isIdentifier(current)) {
    const declaration = declarationOf(current);
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer) return isUserInputObject(declaration.initializer);
  }
  return false;
}

/** 이름이 같은 식별자를 검증 함수에 넘기는 조건인가 */
function validates(condition: ts.Expression, names: Set<string>): boolean {
  let found = false;
  const check = (node: ts.Node) => {
    if (found || !ts.isCallExpression(node) || !VALIDATOR.test(calleeName(node) ?? "")) return;
    found = node.arguments.some((argument) => {
      let mentions = false;
      visitDescendants(argument, (inner) => {
        if (ts.isIdentifier(inner) && names.has(inner.text)) mentions = true;
      });
      return mentions || (ts.isIdentifier(argument) && names.has(argument.text));
    });
  };
  check(condition);
  visitDescendants(condition, check);
  return found;
}

function exits(statement: ts.Statement): boolean {
  const last = ts.isBlock(statement) ? statement.statements.at(-1) : statement;
  if (!last) return false;
  if (ts.isReturnStatement(last) || ts.isThrowStatement(last)) return true;
  return ts.isExpressionStatement(last) && ts.isCallExpression(last.expression) && /^(redirect|notFound|permanentRedirect)$/.test(calleeName(last.expression) ?? "");
}

/**
 * 리다이렉트가 검증으로 막혀 있는가.
 * - `if (isSafe(next)) redirect(next)` 안에 있다
 * - 앞에서 `if (!isSafe(next)) return …`으로 빠져나간다
 */
function isGuarded(sink: ts.Node, value: ts.Expression): boolean {
  const names = new Set<string>();
  visitDescendants(value, (node) => {
    if (ts.isIdentifier(node)) names.add(node.text);
  });
  if (ts.isIdentifier(value)) names.add(value.text);
  for (let current: ts.Node = sink; current.parent && !isFunctionLiteral(current) && !ts.isFunctionDeclaration(current); current = current.parent) {
    const parent = current.parent;
    if (ts.isIfStatement(parent) && parent.thenStatement === current && validates(parent.expression, names)) return true;
    if (ts.isBlock(parent) || ts.isSourceFile(parent)) {
      const index = parent.statements.indexOf(current as ts.Statement);
      const guarded = parent.statements
        .slice(0, index)
        .some((statement) => ts.isIfStatement(statement) && exits(statement.thenStatement) && validates(statement.expression, names));
      if (guarded) return true;
    }
  }
  return false;
}

export interface RedirectTarget {
  node: ts.Node;
  /** 리다이렉트 대상 값 */
  value: ts.Expression;
  /** 그 값이 온 사용자 입력 */
  input: ts.Expression;
}

/** 사용자가 정한 값으로, 검증 없이 리다이렉트하는 곳 */
export function findRedirectTargets(sourceFile: ts.SourceFile): RedirectTarget[] {
  const targets: RedirectTarget[] = [];
  visitDescendants(sourceFile, (node) => {
    const value = redirectTarget(node);
    if (!value) return;
    const input = userInputOf(value);
    if (input && !isGuarded(node, value)) targets.push({ node, value, input });
  });
  return targets;
}

export function findRedirectSites(sourceFile: ts.SourceFile): Site[] {
  return findRedirectTargets(sourceFile).map(({ node, input }) => {
    const line = lineOf(sourceFile, node);
    return {
      ruleId: "open-redirect",
      startLine: line,
      endLine: line,
      question: `At line ${line}: the redirect target comes from user input \`${input.getText(sourceFile)}\`.
\`${node.getText(sourceFile)}\`
Can a user make this navigate to another site (an absolute URL like https://evil.example or one starting with //)?
Answer yes only if the value reaches the redirect without being checked to be a same-site path.`,
    };
  });
}
