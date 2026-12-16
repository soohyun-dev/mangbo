import ts from "typescript";
import { calleeName, isFunctionLiteral, lineOf, visitDescendants, visitWithinFunction } from "../ast.ts";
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

/**
 * 이벤트 속성 값에서 실제로 실행되는 핸들러. `onSubmit={handleSubmit(async (data) => …)}`(react-hook-form)는
 * 감싼 함수가 핸들러다: handleSubmit은 그 함수가 던진 오류를 다시 던진다.
 */
function handlerOf(value: ts.Expression): ts.Expression {
  if (ts.isCallExpression(value) && calleeName(value) === "handleSubmit" && value.arguments[0]) return value.arguments[0];
  return value;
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
 * 명령줄 스크립트(`scripts/` 폴더, `#!`로 시작하는 파일)인가.
 * 앱에 실리지 않고, 실패하면 Node가 오류를 보여 주며 끝나는 것이 바라는 동작이다.
 */
function isCommandLineScript(sourceFile: ts.SourceFile): boolean {
  return /(^|\/)scripts\//.test(sourceFile.fileName) || sourceFile.text.startsWith("#!");
}

/**
 * 같은 파일에 선언한 async 함수를 문장으로 부르고 돌려받은 promise를 버리는 곳: `save(props)`.
 * 다른 파일의 함수는 보지 않는다 (타입 없이도 async임을 확실히 아는 경우만).
 */
function isDiscardedLocalAsyncCall(sourceFile: ts.SourceFile, node: ts.Node): node is ts.ExpressionStatement & { expression: ts.CallExpression } {
  if (!ts.isExpressionStatement(node) || !ts.isCallExpression(node.expression)) return false;
  const callee = node.expression.expression;
  return ts.isIdentifier(callee) && findAsyncFunction(sourceFile, callee.text) !== undefined;
}

/** 실패가 처리되지 않을 수 있는 promise 식과, 지점 질문에 쓸 설명 */
export interface PromiseSiteTarget {
  /** 질문에 보여 줄 노드 */
  node: ts.Node;
  /** reject 여부를 따질 promise 식 */
  promise: ts.Expression;
  description: string;
  /**
   * 결과를 버린 async 호출(`save(props)`)인가. 흔히 일부러 기다리지 않는 호출이고, 실패해도 화면이 멈추는 일은 드물다.
   * 그래서 놓치지는 않되 경미로만 보여 준다.
   */
  droppedCall?: boolean;
}

/**
 * promise의 실패가 처리되지 않을 수 있는 곳.
 * - 결과를 버리는 then 체인 (catch·두 번째 인자 없음)
 * - void로 버리는 호출
 * - 같은 파일의 async 함수를 부르고 결과를 버리는 문장
 * - 이벤트 핸들러로 넘긴 async 함수 안의 try 밖 await
 */
export function findPromiseSiteTargets(sourceFile: ts.SourceFile): PromiseSiteTarget[] {
  const targets: PromiseSiteTarget[] = [];
  if (isCommandLineScript(sourceFile)) return targets;

  visitDescendants(sourceFile, (node) => {
    if (ts.isCallExpression(node) && isOutermostCall(node) && isUnhandledThenChain(node) && isDiscarded(node)) {
      targets.push({ node, promise: node, description: "the result of this promise chain is discarded." });
    }
    if (isDiscardedLocalAsyncCall(sourceFile, node)) {
      targets.push({ node, promise: node.expression, description: "this calls an async function and drops the returned promise without awaiting it.", droppedCall: true });
    }
    if (ts.isVoidExpression(node) && ts.isCallExpression(node.expression)) {
      targets.push({ node, promise: node.expression, description: "`void` discards the returned promise." });
    }
    if (ts.isJsxExpression(node) && node.expression && isEventHandlerValue(node.expression)) {
      const unguarded = unguardedAwaitInHandler(sourceFile, handlerOf(node.expression));
      if (unguarded) {
        targets.push({
          node: unguarded,
          promise: unguarded.expression,
          description: "this await is in an event handler, outside any try/catch.",
        });
      }
    }
  });

  return targets;
}

export function findPromiseSites(sourceFile: ts.SourceFile): Site[] {
  return findPromiseSiteTargets(sourceFile).map((target) =>
    promiseSite(sourceFile, target.node, target.description),
  );
}
