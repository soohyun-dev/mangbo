import ts from "typescript";
import { lineOf, visitDescendants } from "./ast.ts";
import type { Signal } from "./signal.ts";
import type { Site } from "./sites/site.ts";

const RULE_ID = "discarded-debounce";
/** 함수를 감싸 새 함수를 돌려주는 것: 돌려받은 함수를 불러야 감싼 코드가 돈다 */
const WRAPPERS = /^(debounce|throttle)$/;

/** 함수를 감싸는 debounce·throttle을 주는 패키지. 같은 이름의 다른 API(Angular 폼의 `debounce(path, ms)` 등)와 가른다 */
const WRAPPER_MODULES = /^(lodash(-es)?(\/(debounce|throttle))?|lodash\.(debounce|throttle)|throttle-debounce|just-(debounce|throttle)(-it)?|debounce|throttleit|es-toolkit(\/compat)?|radash|remeda)$/;

/** 이 파일에서 함수 감싸기 debounce·throttle로 import한 이름 */
function importedWrappers(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (!WRAPPER_MODULES.test(statement.moduleSpecifier.text)) continue;
    const clause = statement.importClause;
    if (clause?.name) names.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) names.add(element.name.text);
  }
  return names;
}

/**
 * 함수를 감싸는 `debounce(...)`·`throttle(...)` 호출이면 그 이름.
 * 이름만으로는 다른 API일 수 있다: 첫 인자가 함수 리터럴이거나, 알려진 패키지에서 가져왔거나, `_.`·`lodash.`로 부를 때만 본다.
 */
function wrapperName(call: ts.CallExpression, imported: Set<string>): string | undefined {
  const callee = call.expression;
  let name: string | undefined;
  let known = false;
  if (ts.isIdentifier(callee)) {
    name = callee.text;
    known = imported.has(name);
  } else if (ts.isPropertyAccessExpression(callee)) {
    name = callee.name.text;
    known = ts.isIdentifier(callee.expression) && /^(_|lodash)$/.test(callee.expression.text);
  }
  if (!name || !WRAPPERS.test(name)) return undefined;
  const first = call.arguments[0];
  const wrapsFunction = !!first && (ts.isArrowFunction(first) || ts.isFunctionExpression(first));
  return known || wrapsFunction ? name : undefined;
}

/** `useCallback(...)`, `React.useCallback(...)` */
function isUseCallback(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  return (ts.isIdentifier(callee) && callee.text === "useCallback") || (ts.isPropertyAccessExpression(callee) && callee.name.text === "useCallback");
}

interface DiscardSpot {
  call: ts.CallExpression;
  name: string;
  /** statement: 결과를 그냥 버림 / callback: useCallback이 부를 때마다 새로 만들어 돌려주기만 함 */
  how: "statement" | "callback";
}

function spotsIn(sourceFile: ts.SourceFile): DiscardSpot[] {
  const imported = importedWrappers(sourceFile);
  const spots: DiscardSpot[] = [];
  visitDescendants(sourceFile, (node) => {
    // debounce(fn, 300); — 만든 함수를 아무도 받지 않는다
    if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)) {
      const name = wrapperName(node.expression, imported);
      if (name) spots.push({ call: node.expression, name, how: "statement" });
    }
    // useCallback(() => debounce(fn, 300), []) — 이벤트마다 새 함수를 만들어 돌려줄 뿐 부르지 않는다
    if (isUseCallback(node)) {
      const callback = node.arguments[0];
      if (callback && ts.isArrowFunction(callback) && ts.isCallExpression(callback.body)) {
        const name = wrapperName(callback.body, imported);
        if (name) spots.push({ call: callback.body, name, how: "callback" });
      }
    }
  });
  return spots;
}

/** 감싼 함수를 만들기만 하고 부르지 않는 곳마다 지점 하나. 판정은 detectDiscardedDebounce가 구조로 확정한다. */
export function findDiscardedDebounceSites(sourceFile: ts.SourceFile): Site[] {
  return spotsIn(sourceFile).map((spot) => ({
    ruleId: RULE_ID,
    startLine: lineOf(sourceFile, spot.call),
    endLine: lineOf(sourceFile, spot.call),
    question: `\`${spot.name}()\` returns a new function and the wrapped code only runs when that function is called. Is the returned function ever called here?`,
  }));
}

/**
 * `debounce()`·`throttle()`은 감싼 함수를 부르지 않고 새 함수를 돌려준다. 그 함수를 버리면 감싼 코드는 한 번도 돌지 않는다.
 * `useMemo(() => debounce(...))`처럼 돌려받아 두는 것은 맞는 쓰임이라 잡지 않는다.
 */
export function detectDiscardedDebounce(sourceFile: ts.SourceFile): Signal[] {
  return spotsIn(sourceFile).map((spot) => ({
    detectorId: RULE_ID,
    ruleId: RULE_ID,
    kind: "alarm",
    line: lineOf(sourceFile, spot.call),
    message:
      spot.how === "statement"
        ? {
            en: `\`${spot.name}()\` returns a new function and this line throws it away, so the wrapped code never runs. Keep the returned function (e.g. \`useMemo(() => ${spot.name}(...), [])\`) and call that.`,
            ko: `\`${spot.name}()\`은 새 함수를 돌려주는데 이 줄은 그것을 버린다: 감싼 코드는 한 번도 돌지 않는다. 돌려받은 함수를 보관하고(예: \`useMemo(() => ${spot.name}(...), [])\`) 그것을 불러야 한다.`,
          }
        : {
            en: `This \`useCallback\` makes a new ${spot.name}d function on every call and only returns it; callers ignore the return value, so the wrapped code never runs. Use \`useMemo(() => ${spot.name}(...), [])\` instead.`,
            ko: `이 \`useCallback\`은 부를 때마다 새 ${spot.name} 함수를 만들어 돌려주기만 한다. 부르는 쪽은 돌려받은 값을 쓰지 않으므로 감싼 코드는 한 번도 돌지 않는다. \`useMemo(() => ${spot.name}(...), [])\`로 바꿔야 한다.`,
          },
  }));
}
