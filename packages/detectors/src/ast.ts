import ts from "typescript";

export function parseSource(code: string, fileName = "snippet.tsx"): ts.SourceFile {
  return ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

export function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

export function isFunctionLiteral(
  node: ts.Node | undefined,
): node is ts.ArrowFunction | ts.FunctionExpression {
  return node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
}

function isFunctionBoundary(node: ts.Node): boolean {
  return isFunctionLiteral(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node);
}

/** 모든 하위 노드를 방문한다. */
export function visitDescendants(node: ts.Node, visit: (child: ts.Node) => void): void {
  node.forEachChild((child) => {
    visit(child);
    visitDescendants(child, visit);
  });
}

/** 같은 함수 본문 안의 하위 노드만 방문한다. 중첩 함수 안으로는 들어가지 않는다. */
export function visitWithinFunction(node: ts.Node, visit: (child: ts.Node) => void): void {
  node.forEachChild((child) => {
    visit(child);
    if (!isFunctionBoundary(child)) visitWithinFunction(child, visit);
  });
}

/** `foo()` → "foo", `a.b.foo()` → "foo" */
export function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

export function findCalls(root: ts.Node, name: string): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  visitDescendants(root, (node) => {
    if (ts.isCallExpression(node) && calleeName(node) === name) calls.push(node);
  });
  return calls;
}

/** `a().then(f).then(g)` 같은 메서드 체인의 호출들을 바깥쪽부터 돌려준다. */
export function methodChain(expression: ts.Expression): ts.CallExpression[] {
  const chain: ts.CallExpression[] = [];
  let current: ts.Expression = expression;
  while (ts.isCallExpression(current)) {
    chain.push(current);
    const callee = current.expression;
    if (!ts.isPropertyAccessExpression(callee)) break;
    current = callee.expression;
  }
  return chain;
}
