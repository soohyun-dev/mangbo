import ts from "typescript";
import { isFunctionLiteral, lineOf, visitDescendants, visitWithinFunction } from "../ast.ts";
import { isUnhandledThenChain } from "../promiseChain.ts";
import type { Site } from "./site.ts";

const EVENT_PROP = /^on[A-Z]/;

/** 이벤트 핸들러 속성(onClick 등)의 값인가 */
function isEventHandlerValue(node: ts.Node): boolean {
  const container = node.parent;
  if (!container || !ts.isJsxExpression(container)) return false;
  const attribute = container.parent;
  return ts.isJsxAttribute(attribute) && EVENT_PROP.test(attribute.name.getText());
}

/**
 * 결과가 버려지는 식인가. 반환하거나 변수에 담거나 await하면 다른 곳에서 처리할 수 있으므로
 * 묻지 않는다(호출부의 책임).
 */
function isDiscarded(expression: ts.Expression): boolean {
  const parent = expression.parent;
  if (ts.isExpressionStatement(parent) || ts.isVoidExpression(parent)) return true;
  return ts.isArrowFunction(parent) && parent.body === expression && isEventHandlerValue(parent);
}

function isOutermostCall(call: ts.CallExpression): boolean {
  const parent = call.parent;
  return !(ts.isPropertyAccessExpression(parent) && parent.expression === call);
}

function isInsideTry(node: ts.Node, boundary: ts.Node): boolean {
  for (let current = node.parent; current && current !== boundary; current = current.parent) {
    if (ts.isTryStatement(current) && current.tryBlock.pos <= node.pos && node.end <= current.tryBlock.end) {
      return true;
    }
  }
  return false;
}

type AsyncFunction = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

/** 같은 파일에서 이름으로 선언된 async 함수를 찾는다. */
function findAsyncFunction(sourceFile: ts.SourceFile, name: string): AsyncFunction | undefined {
  let found: AsyncFunction | undefined;
  visitDescendants(sourceFile, (node) => {
    if (found) return;
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node;
    if (ts.isVariableDeclaration(node) && node.name.getText() === name && isFunctionLiteral(node.initializer)) {
      found = node.initializer;
    }
  });
  const isAsync = found?.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);
  return isAsync ? found : undefined;
}

/** 이벤트 핸들러로 넘긴 async 함수 안에서 try 밖에 있는 첫 await */
function unguardedAwaitInHandler(sourceFile: ts.SourceFile, handler: ts.Expression): ts.AwaitExpression | undefined {
  const target = ts.isIdentifier(handler) ? findAsyncFunction(sourceFile, handler.text) : handler;
  if (!target || !isFunctionLiteral(target) && !ts.isFunctionDeclaration(target)) return undefined;
  if (!target.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) || !target.body) {
    return undefined;
  }

  let found: ts.AwaitExpression | undefined;
  visitWithinFunction(target.body, (node) => {
    if (!found && ts.isAwaitExpression(node) && !isInsideTry(node, target)) found = node;
  });
  return found;
}

function promiseSite(sourceFile: ts.SourceFile, node: ts.Node, description: string): Site {
  const line = lineOf(sourceFile, node);
  return {
    ruleId: "unhandled-promise",
    startLine: line,
    endLine: line,
    question: `At line ${line}: ${description}
\`${node.getText(sourceFile)}\`
If this promise rejects, is the rejection left completely unhandled (it escapes as an unhandled
rejection, or the UI never leaves its loading/pending state)?`,
  };
}

/**
 * promise의 실패가 처리되지 않을 수 있는 지점.
 * - 결과를 버리는 then 체인 (catch·두 번째 인자 없음)
 * - void로 버리는 호출
 * - 이벤트 핸들러로 넘긴 async 함수 안의 try 밖 await
 */
export function findPromiseSites(sourceFile: ts.SourceFile): Site[] {
  const sites: Site[] = [];

  visitDescendants(sourceFile, (node) => {
    if (ts.isCallExpression(node) && isOutermostCall(node) && isUnhandledThenChain(node) && isDiscarded(node)) {
      sites.push(promiseSite(sourceFile, node, "the result of this promise chain is discarded."));
    }
    if (ts.isVoidExpression(node) && ts.isCallExpression(node.expression)) {
      sites.push(promiseSite(sourceFile, node, "`void` discards the returned promise."));
    }
    if (ts.isJsxExpression(node) && node.expression && isEventHandlerValue(node.expression)) {
      const unguarded = unguardedAwaitInHandler(sourceFile, node.expression);
      if (unguarded) {
        sites.push(promiseSite(sourceFile, unguarded, "this await is in an event handler, outside any try/catch."));
      }
    }
  });

  return sites;
}
