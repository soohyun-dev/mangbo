import ts from "typescript";
import type { Localized } from "../signal.ts";
import { isNotApp, isProjectSource, type Snapshots } from "./typeBreaks.ts";

/**
 * 흐름 점검: 라우트 파라미터 끊김 (Next.js App Router).
 * `app/posts/[id]/page.tsx`의 폴더를 `[slug]`로 바꿨는데 페이지가 여전히 `params.id`를 읽는 경우다.
 * params 타입을 손으로 적은 프로젝트에서는 타입 검사를 통과하고, 실행하면 조용히 undefined가 된다.
 *
 * 파일 경로만으로 확정한다: page·layout·template·default·route 파일이 읽는 params 이름이
 * 그 파일 경로의 동적 세그먼트(`[id]`, `[...slug]`, `[[...slug]]`)에 없으면 끊김이다.
 * params를 다른 함수에 통째로 넘기는 등 읽는 이름을 알 수 없으면 그 파일은 건너뛴다. 기준 시점에 없던 것만 경보한다.
 */
export interface ParamBreak {
  file: string;
  line: number;
  message: Localized;
  cause: string;
}

const ROUTE_FILE = /(^|\/)app\/((?:.+\/)?)(page|layout|template|default|route)\.(tsx|jsx|ts|js)$/;
const PARAM_FUNCTIONS = new Set(["generateMetadata", "generateViewport", "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

/** 경로의 동적 세그먼트 이름. app/ 위쪽(모노레포의 apps/web 등)은 보지 않는다 */
function segmentNames(fileName: string): Set<string> | undefined {
  const match = ROUTE_FILE.exec(fileName);
  if (!match) return undefined;
  const names = new Set<string>();
  for (const segment of match[2].split("/")) {
    const dynamic = /^\[{1,2}(?:\.\.\.)?([^\]]+)\]{1,2}$/.exec(segment);
    if (dynamic) names.add(dynamic[1]);
  }
  return names;
}

interface ParamRead {
  name: string;
  node: ts.Node;
}

/** `await params`, `use(params)`, `(await props.params)` 같은 감싸기를 벗긴다 */
function unwrapParams(expression: ts.Expression): ts.Expression {
  let current = expression;
  for (;;) {
    if (ts.isParenthesizedExpression(current) || ts.isAwaitExpression(current) || ts.isNonNullExpression(current) || ts.isAsExpression(current)) {
      current = current.expression;
    } else if (ts.isCallExpression(current) && ts.isIdentifier(current.expression) && current.expression.text === "use" && current.arguments.length === 1) {
      current = current.arguments[0];
    } else {
      return current;
    }
  }
}

/**
 * 함수가 params에서 읽는 이름. 읽는 이름을 확정할 수 없는 쓰임(통째로 넘김, 계산된 키, 나머지 구조 분해)이 있으면 undefined.
 * params를 받지 않으면 빈 배열.
 */
function paramReads(fn: ts.FunctionLikeDeclaration, isRoute: boolean): ParamRead[] | undefined {
  const parameter = fn.parameters[isRoute ? 1 : 0];
  if (!parameter || !fn.body) return [];

  // params를 가리키는 식인가: `{ params }`로 받은 이름, 또는 `props.params`
  let paramsName: string | undefined;
  let propsName: string | undefined;
  if (ts.isObjectBindingPattern(parameter.name)) {
    const element = parameter.name.elements.find((item) => (item.propertyName ?? item.name).getText() === "params");
    if (!element) return [];
    if (!ts.isIdentifier(element.name)) return readsFromPattern(element.name);
    paramsName = element.name.text;
  } else if (ts.isIdentifier(parameter.name)) {
    propsName = parameter.name.text;
  } else {
    return undefined;
  }
  const isParams = (expression: ts.Expression): boolean => {
    const inner = unwrapParams(expression);
    if (paramsName !== undefined) return ts.isIdentifier(inner) && inner.text === paramsName;
    return ts.isPropertyAccessExpression(inner) && inner.name.text === "params" && ts.isIdentifier(inner.expression) && inner.expression.text === propsName;
  };

  const reads: ParamRead[] = [];
  let unknown = false;
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && isParams(node.expression) && !(paramsName === undefined && node.name.text === "params")) {
      reads.push({ name: node.name.text, node });
      return;
    }
    if (ts.isVariableDeclaration(node) && node.initializer && isParams(node.initializer)) {
      if (ts.isObjectBindingPattern(node.name)) {
        const fromPattern = readsFromPattern(node.name);
        if (fromPattern) reads.push(...fromPattern);
        else unknown = true;
        return;
      }
      // `const p = await params` → p.id
      if (ts.isIdentifier(node.name)) {
        const alias = node.name.text;
        const scope = fn.body!;
        const aliasVisit = (child: ts.Node): void => {
          if (ts.isPropertyAccessExpression(child) && ts.isIdentifier(child.expression) && child.expression.text === alias) {
            reads.push({ name: child.name.text, node: child });
          } else if (ts.isIdentifier(child) && child.text === alias && child !== node.name && isVariableUse(child)) {
            unknown = true;
          }
          ts.forEachChild(child, aliasVisit);
        };
        aliasVisit(scope);
        return;
      }
    }
    // params 식이 위에서 다루지 않은 곳에 쓰였다: 통째로 넘기거나 계산된 키로 읽는다
    if (ts.isIdentifier(node) && paramsName !== undefined && node.text === paramsName && isVariableUse(node) && isLooseUse(node)) unknown = true;
    if (paramsName === undefined && ts.isPropertyAccessExpression(node) && node.name.text === "params" && isParams(node) && isLooseUse(node)) {
      unknown = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(fn.body);
  return unknown ? undefined : reads;
}

/** 변수를 가리키는 이름인가: JSX 태그(`<p>`), 속성 이름(`x.p`, `{ p: 1 }`)은 아니다 */
function isVariableUse(identifier: ts.Identifier): boolean {
  const parent = identifier.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === identifier) return false;
  if ((ts.isPropertyAssignment(parent) || ts.isJsxAttribute(parent)) && parent.name === identifier) return false;
  if ((ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent) || ts.isJsxClosingElement(parent)) && parent.tagName === identifier) return false;
  // `p.id`의 p는 위에서 이름으로 읽은 것으로 따로 센다
  return !(ts.isPropertyAccessExpression(parent) && parent.expression === identifier);
}

/** 위에서 이름으로 읽는 경우(`params.id`, 구조 분해 초기값)가 아닌 쓰임인가 */
function isLooseUse(node: ts.Expression): boolean {
  let current: ts.Node = node;
  while (
    ts.isParenthesizedExpression(current.parent) ||
    ts.isAwaitExpression(current.parent) ||
    ts.isNonNullExpression(current.parent) ||
    ts.isAsExpression(current.parent) ||
    (ts.isCallExpression(current.parent) && ts.isIdentifier(current.parent.expression) && current.parent.expression.text === "use")
  ) {
    current = current.parent;
  }
  const parent = current.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === current) return false;
  if (ts.isVariableDeclaration(parent) && parent.initializer === current) return false;
  return true;
}

function readsFromPattern(pattern: ts.BindingName): ParamRead[] | undefined {
  if (!ts.isObjectBindingPattern(pattern)) return undefined;
  const reads: ParamRead[] = [];
  for (const element of pattern.elements) {
    if (element.dotDotDotToken) return undefined;
    const key = element.propertyName ?? element.name;
    if (!ts.isIdentifier(key) && !ts.isStringLiteral(key)) return undefined;
    reads.push({ name: key.text, node: element });
  }
  return reads;
}

/** 라우트 파일에서 params를 받는 함수: 기본 내보내기 컴포넌트, generateMetadata, 라우트 핸들러 */
function paramFunctions(sourceFile: ts.SourceFile): { fn: ts.FunctionLikeDeclaration; isRoute: boolean }[] {
  const functions: { fn: ts.FunctionLikeDeclaration; isRoute: boolean }[] = [];
  const isRouteFile = /(^|\/)route\.(tsx|jsx|ts|js)$/.test(sourceFile.fileName);
  for (const statement of sourceFile.statements) {
    const exported = ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isFunctionDeclaration(statement) && exported && statement.body) {
      const isDefault = ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword) ?? false;
      const name = statement.name?.text ?? "";
      if ((isDefault && !isRouteFile) || PARAM_FUNCTIONS.has(name)) functions.push({ fn: statement, isRoute: isRouteFile && name !== "generateMetadata" });
    }
    if (ts.isVariableStatement(statement) && exported) {
      for (const declaration of statement.declarationList.declarations) {
        const initializer = declaration.initializer;
        const name = declaration.name.getText(sourceFile);
        if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) && PARAM_FUNCTIONS.has(name)) {
          functions.push({ fn: initializer, isRoute: isRouteFile && name !== "generateMetadata" });
        }
      }
    }
  }
  return functions;
}

interface Mismatch {
  file: string;
  line: number;
  name: string;
  segments: string[];
}

export function paramMismatchesIn(program: ts.Program): Mismatch[] {
  const mismatches: Mismatch[] = [];
  for (const programFile of program.getSourceFiles()) {
    if (!isProjectSource(programFile) || isNotApp(programFile.fileName)) continue;
    const segments = segmentNames(programFile.fileName);
    if (!segments) continue;
    // 타입 검사기를 만들지 않은 Program(변경 전)의 구문 트리에는 부모 연결이 없다: 라우트 파일만 가볍게 다시 읽는다
    const sourceFile = ts.createSourceFile(programFile.fileName, programFile.text, ts.ScriptTarget.Latest, true);
    for (const { fn, isRoute } of paramFunctions(sourceFile)) {
      const reads = paramReads(fn, isRoute);
      if (!reads) continue;
      for (const read of reads) {
        if (segments.has(read.name)) continue;
        mismatches.push({
          file: sourceFile.fileName,
          line: sourceFile.getLineAndCharacterOfPosition(read.node.getStart(sourceFile)).line + 1,
          name: read.name,
          segments: [...segments],
        });
      }
    }
  }
  return mismatches;
}

export function findParamBreaks(snapshots: Snapshots, changedFiles: Set<string>): ParamBreak[] {
  const key = (mismatch: Mismatch) => `${mismatch.file}\u0000${mismatch.name}`;
  const before = new Set(paramMismatchesIn(snapshots.base).map(key));
  return paramMismatchesIn(snapshots.head)
    .filter((mismatch) => !before.has(key(mismatch)))
    .map((mismatch) => {
      const available = mismatch.segments.length > 0 ? mismatch.segments.map((name) => `\`${name}\``).join(", ") : undefined;
      return {
        file: mismatch.file,
        line: mismatch.line,
        cause: changedFiles.has(mismatch.file) ? mismatch.file : [...changedFiles][0],
        message: {
          en: `Reads \`params.${mismatch.name}\`, but this route's path has ${available ? `only ${available}` : "no dynamic segment"}, so it is always undefined.`,
          ko: `\`params.${mismatch.name}\`을 읽지만 이 라우트 경로에는 ${available ? `${available}만 있어` : "동적 세그먼트가 없어"} 항상 undefined다.`,
        },
      };
    });
}
