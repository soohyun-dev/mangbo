import ts from "typescript";
import { lineOf, visitDescendants } from "./ast.ts";
import type { Signal } from "./signal.ts";
import type { Site } from "./sites/site.ts";

const RULE_ID = "swallowed-navigation";
/** next/navigation에서 에러를 던져 흐름을 바꾸는 함수 */
const NAVIGATION = /^(redirect|permanentRedirect|notFound|forbidden|unauthorized)$/;
/** catch가 Next의 흐름 에러를 다시 내보내는 표시 */
const RETHROW_HINT = /\bunstable_rethrow\b|\bisRedirectError\b|\bisNotFoundError\b|\bisHTTPAccessFallbackError\b|NEXT_REDIRECT|NEXT_NOT_FOUND|\.digest\b/;

/** `import { redirect as go } from "next/navigation"`: 이 파일에서 쓰는 이름 → 원래 이름 */
function navigationImports(sourceFile: ts.SourceFile): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== "next/navigation" || statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      const original = (element.propertyName ?? element.name).text;
      if (NAVIGATION.test(original)) names.set(element.name.text, original);
    }
  }
  return names;
}

interface SwallowSpot {
  call: ts.CallExpression;
  name: string;
  catchClause: ts.CatchClause;
}

/** 같은 함수 안에서 이 호출을 감싼 try 중 catch가 있는 가장 가까운 것 */
function enclosingCatch(call: ts.CallExpression): ts.CatchClause | undefined {
  let node: ts.Node = call;
  while (node.parent && !ts.isFunctionLike(node.parent) && !ts.isSourceFile(node.parent)) {
    const parent = node.parent;
    if (ts.isTryStatement(parent) && parent.tryBlock === node && parent.catchClause) return parent.catchClause;
    node = parent;
  }
  return undefined;
}

function spotsIn(sourceFile: ts.SourceFile): SwallowSpot[] {
  const imports = navigationImports(sourceFile);
  if (imports.size === 0) return [];
  const spots: SwallowSpot[] = [];
  visitDescendants(sourceFile, (node) => {
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return;
    const name = imports.get(node.expression.text);
    if (!name) return;
    const catchClause = enclosingCatch(node);
    if (catchClause) spots.push({ call: node, name, catchClause });
  });
  return spots;
}

/**
 * catch가 흐름 에러를 다시 내보내는가.
 * throw가 있거나, Next의 판별 함수·digest를 보거나, catch에서 같은 흐름 함수를 다시 부르면 (catch → notFound()) 그 흐름은 살아 있다.
 */
function letsNavigationThrough(sourceFile: ts.SourceFile, spot: SwallowSpot, imports: Map<string, string>): boolean {
  const block = spot.catchClause.block;
  if (RETHROW_HINT.test(block.getText(sourceFile))) return true;
  let through = false;
  visitDescendants(block, (node) => {
    if (ts.isThrowStatement(node)) through = true;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && imports.get(node.expression.text) === spot.name) through = true;
  });
  return through;
}

/** try 안에서 부른 next/navigation 흐름 함수마다 지점 하나. 판정은 detectSwallowedNavigation이 구조로 확정한다. */
export function findSwallowedNavigationSites(sourceFile: ts.SourceFile): Site[] {
  return spotsIn(sourceFile).map((spot) => ({
    ruleId: RULE_ID,
    startLine: lineOf(sourceFile, spot.call),
    endLine: lineOf(sourceFile, spot.call),
    question: `\`${spot.name}()\` from next/navigation works by throwing. It is called inside a try block.
Does the catch block on line ${lineOf(sourceFile, spot.catchClause)} swallow that error, so the navigation never happens?`,
  }));
}

/**
 * `redirect()`·`notFound()`는 특별한 에러를 던져 이동한다. try 안에서 부르고 catch가 그 에러를 삼키면 이동이 조용히 사라진다.
 * catch를 보면 구조만으로 정해지므로 모델에 묻지 않는다.
 */
export function detectSwallowedNavigation(sourceFile: ts.SourceFile): Signal[] {
  const imports = navigationImports(sourceFile);
  return spotsIn(sourceFile).map((spot) => {
    const line = lineOf(sourceFile, spot.call);
    if (letsNavigationThrough(sourceFile, spot, imports)) {
      return {
        detectorId: RULE_ID,
        ruleId: RULE_ID,
        kind: "safe",
        line,
        message: {
          en: `The catch block rethrows, so \`${spot.name}()\` still works.`,
          ko: `catch가 다시 던지므로 \`${spot.name}()\`은 그대로 동작한다.`,
        },
      };
    }
    return {
      detectorId: RULE_ID,
      ruleId: RULE_ID,
      kind: "alarm",
      line,
      message: {
        en: `\`${spot.name}()\` works by throwing, and the catch block on line ${lineOf(sourceFile, spot.catchClause)} swallows it: the navigation silently never happens. Call it after the try/catch, or rethrow with \`unstable_rethrow(error)\`.`,
        ko: `\`${spot.name}()\`은 에러를 던져 동작하는데 ${lineOf(sourceFile, spot.catchClause)}번째 줄의 catch가 그것을 삼킨다: 이동이 조용히 일어나지 않는다. try/catch 밖에서 부르거나 \`unstable_rethrow(error)\`로 다시 던져야 한다.`,
      },
    };
  });
}
