import ts from "typescript";
import { calleeName, lineOf, visitDescendants } from "../ast.ts";
import type { Site } from "./site.ts";

const HTML_PROPERTIES = new Set(["innerHTML", "outerHTML"]);
const SANITIZERS = new Set(["sanitize"]);

/** 같은 파일에서 이름이 가리키는 선언: const 초기값, 또는 import(빌드 시점에 정해지는 값) */
type Binding = { kind: "const"; initializer: ts.Expression } | { kind: "import" };

function findBinding(sourceFile: ts.SourceFile, name: string): Binding | undefined {
  let binding: Binding | undefined;
  visitDescendants(sourceFile, (node) => {
    if (binding) return;
    if (ts.isImportClause(node) && node.name?.text === name) binding = { kind: "import" };
    if (ts.isImportSpecifier(node) && node.name.text === name) binding = { kind: "import" };
    const isConst =
      ts.isVariableDeclaration(node) &&
      ts.isVariableDeclarationList(node.parent) &&
      (node.parent.flags & ts.NodeFlags.Const) !== 0;
    if (isConst && node.name.getText(sourceFile) === name && node.initializer) {
      binding = { kind: "const", initializer: node.initializer };
    }
  });
  return binding;
}

/**
 * 위험 지점이 될 수 없는 값인가: 문자열 상수, 보간 없는 템플릿, import한 값, sanitize 결과.
 * 이 밖의 값(매개변수, 보간 템플릿, 가공한 값 등)은 출처를 판단해야 하므로 지점이 된다.
 */
function isTrustedHtml(sourceFile: ts.SourceFile, value: ts.Expression, depth = 0): boolean {
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return true;
  if (ts.isCallExpression(value)) return SANITIZERS.has(calleeName(value) ?? "");
  if (!ts.isIdentifier(value) || depth > 3) return false;

  const binding = findBinding(sourceFile, value.text);
  if (!binding) return false;
  return binding.kind === "import" || isTrustedHtml(sourceFile, binding.initializer, depth + 1);
}

/** HTML로 해석되는 곳에 들어가는 값 */
function htmlSinkValue(node: ts.Node): ts.Expression | undefined {
  if (ts.isJsxAttribute(node) && node.name.getText() === "dangerouslySetInnerHTML") {
    const object = node.initializer && ts.isJsxExpression(node.initializer) ? node.initializer.expression : undefined;
    if (!object || !ts.isObjectLiteralExpression(object)) return undefined;
    const html = object.properties.find((property) => property.name?.getText() === "__html");
    return html && ts.isPropertyAssignment(html) ? html.initializer : undefined;
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(node.left) &&
    HTML_PROPERTIES.has(node.left.name.text)
  ) {
    return node.right;
  }
  if (ts.isCallExpression(node) && calleeName(node) === "insertAdjacentHTML") return node.arguments[1];
  if (ts.isCallExpression(node) && calleeName(node) === "write" && node.expression.getText().startsWith("document.")) {
    return node.arguments[0];
  }
  return undefined;
}

export interface HtmlSinkTarget {
  node: ts.Node;
  /** HTML로 해석될 값 */
  value: ts.Expression;
}

/** HTML로 해석되는 곳 가운데 구문만으로 믿을 수 없는 값이 들어가는 곳 */
export function findHtmlSinkTargets(sourceFile: ts.SourceFile): HtmlSinkTarget[] {
  const targets: HtmlSinkTarget[] = [];
  visitDescendants(sourceFile, (node) => {
    const value = htmlSinkValue(node);
    if (value && !isTrustedHtml(sourceFile, value)) targets.push({ node, value });
  });
  return targets;
}

/** HTML로 해석되는 곳(dangerouslySetInnerHTML, innerHTML, insertAdjacentHTML, document.write)마다 지점 하나 */
export function findHtmlSinkSites(sourceFile: ts.SourceFile): Site[] {
  const sites: Site[] = [];

  for (const { node, value } of findHtmlSinkTargets(sourceFile)) {
    const line = lineOf(sourceFile, node);
    sites.push({
      ruleId: "html-injection",
      startLine: line,
      endLine: line,
      question: `At line ${line}, the value \`${value.getText(sourceFile)}\` is written into a place that is parsed as HTML.
Can untrusted data (user input, URL, or an API response) reach this value without being
sanitized or escaped for this context?`,
    });
  }

  return sites;
}
