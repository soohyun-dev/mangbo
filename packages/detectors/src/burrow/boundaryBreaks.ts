import ts from "typescript";
import type { Localized } from "../signal.ts";
import { isNotApp, isProjectSource, type Snapshots } from "./typeBreaks.ts";

/**
 * 흐름 점검: 서버·클라이언트 경계 끊김 (Next.js App Router).
 * 서버 컴포넌트가 클라이언트 컴포넌트("use client")에 일반 함수를 prop으로 넘기면, 빌드는 되지만
 * 페이지를 그릴 때 "Functions cannot be passed directly to Client Components" 오류가 난다.
 * 함수는 경계를 넘을 수 없다. 넘길 수 있는 함수는 서버 액션("use server")뿐이다.
 *
 * 확신할 수 있는 것만 본다:
 * - 서버 컴포넌트: app/의 page·layout·template·default·not-found·loading의 기본 내보내기에서 시작해, JSX로 렌더하는 컴포넌트를 "use client" 전까지 따라간 것
 * - 클라이언트 컴포넌트: 프로젝트 안의 "use client" 파일에서 온 컴포넌트 (라이브러리 컴포넌트는 모른다)
 * - 함수: JSX 안에 바로 쓴 함수, 또는 프로젝트 안에 선언한 소문자 이름의 함수 (대문자 이름은 컴포넌트일 수 있어 건너뛴다)
 * 기준 시점에 없던 것만 경보한다.
 */
export interface BoundaryBreak {
  /** 함수를 넘기는 서버 컴포넌트 파일 (절대 경로) */
  file: string;
  line: number;
  message: Localized;
  /** 이번 변경 가운데 원인으로 보이는 파일 (절대 경로) */
  cause: string;
}

const SERVER_ENTRY = /(^|\/)app\/(.+\/)?(page|layout|template|default|not-found|loading)\.(tsx|jsx|ts|js)$/;

function directiveOf(statements: ts.NodeArray<ts.Statement>): Set<string> {
  const directives = new Set<string>();
  for (const statement of statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
    directives.add(statement.expression.text);
  }
  return directives;
}

function hasDirective(sourceFile: ts.SourceFile, directive: string): boolean {
  return directiveOf(sourceFile.statements).has(directive);
}

/** 서버 진입점 파일의 기본 내보내기 컴포넌트 */
function entryComponent(sourceFile: ts.SourceFile, checker: ts.TypeChecker): ComponentFunction | undefined {
  for (const statement of sourceFile.statements) {
    const isDefault = ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword);
    if (ts.isFunctionDeclaration(statement) && isDefault && statement.body) return statement;
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const value = statement.expression;
      if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) return value;
      return componentDeclaration(value, checker);
    }
  }
  return undefined;
}

type ComponentFunction = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

/** 이름이 가리키는 프로젝트 안의 함수 컴포넌트 (memo·forwardRef로 감싼 것, 클래스는 따라가지 않는다) */
function componentDeclaration(node: ts.Node, checker: ts.TypeChecker): ComponentFunction | undefined {
  const declaration = declarationOf(node, checker);
  if (!declaration || declaration.getSourceFile().isDeclarationFile || declaration.getSourceFile().fileName.includes("/node_modules/")) return undefined;
  if (ts.isFunctionDeclaration(declaration) && declaration.body) return declaration;
  if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
    const initializer = declaration.initializer;
    if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) return initializer;
  }
  return undefined;
}

function declarationOf(node: ts.Node, checker: ts.TypeChecker): ts.Declaration | undefined {
  let symbol = checker.getSymbolAtLocation(node);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  return symbol?.declarations?.[0];
}

/** 태그가 프로젝트 안의 "use client" 파일에서 온 컴포넌트라면 그 파일 */
function clientComponentFile(tag: ts.JsxTagNameExpression, checker: ts.TypeChecker): ts.SourceFile | undefined {
  if (!ts.isIdentifier(tag) && !ts.isPropertyAccessExpression(tag)) return undefined;
  const sourceFile = declarationOf(tag, checker)?.getSourceFile();
  if (!sourceFile || sourceFile.isDeclarationFile || sourceFile.fileName.includes("/node_modules/")) return undefined;
  return hasDirective(sourceFile, "use client") ? sourceFile : undefined;
}

type FunctionNode = ComponentFunction;

function isServerAction(fn: FunctionNode): boolean {
  if (hasDirective(fn.getSourceFile(), "use server")) return true;
  return fn.body !== undefined && ts.isBlock(fn.body) && directiveOf(fn.body.statements).has("use server");
}

/** prop 값이 경계를 넘을 수 없는 함수인가: 서버 액션이 아니고, 컴포넌트일 수 있는 이름이 아닌 프로젝트 함수 */
function plainFunction(value: ts.Expression, checker: ts.TypeChecker): FunctionNode | undefined {
  if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) return isServerAction(value) ? undefined : value;
  if (!ts.isIdentifier(value) || /^[A-Z]/.test(value.text)) return undefined;
  const declaration = declarationOf(value, checker);
  if (!declaration || declaration.getSourceFile().isDeclarationFile || declaration.getSourceFile().fileName.includes("/node_modules/")) {
    return undefined;
  }
  let fn: FunctionNode | undefined;
  if (ts.isFunctionDeclaration(declaration)) fn = declaration;
  if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
    const initializer = declaration.initializer;
    if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) fn = initializer;
  }
  return fn && !isServerAction(fn) ? fn : undefined;
}

export interface Crossing {
  file: string;
  line: number;
  component: string;
  prop: string;
  clientFile: string;
}

/**
 * 지금 프로젝트에서 함수가 경계를 넘는 곳 (변경 전후 비교 없이).
 * 서버 진입점의 컴포넌트에서 시작해 JSX로 렌더하는 컴포넌트를 따라간다: "use client" 파일의 컴포넌트에 닿으면 거기서 멈추고
 * 넘기는 prop을 본다. import만 따라가면 서버 파일이 상수 하나만 가져다 써도 그 파일의 JSX를 서버 렌더로 착각한다.
 */
export function crossingsIn(program: ts.Program): Crossing[] {
  const checker = program.getTypeChecker();
  const crossings: Crossing[] = [];
  const entries = program
    .getSourceFiles()
    .filter((file) => isProjectSource(file) && !isNotApp(file.fileName) && SERVER_ENTRY.test(file.fileName) && !hasDirective(file, "use client"));
  const queue = entries.map((file) => entryComponent(file, checker)).filter((fn): fn is ComponentFunction => fn !== undefined);
  const seen = new Set<ts.Node>(queue);

  for (let index = 0; index < queue.length; index++) {
    const component = queue[index];
    const sourceFile = component.getSourceFile();
    const visit = (node: ts.Node): void => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const client = clientComponentFile(node.tagName, checker);
        if (client) {
          for (const attribute of node.attributes.properties) {
            if (!ts.isJsxAttribute(attribute) || !attribute.initializer || !ts.isJsxExpression(attribute.initializer)) continue;
            const value = attribute.initializer.expression;
            if (!value || !plainFunction(value, checker)) continue;
            crossings.push({
              file: sourceFile.fileName,
              line: sourceFile.getLineAndCharacterOfPosition(attribute.getStart(sourceFile)).line + 1,
              component: node.tagName.getText(sourceFile),
              prop: attribute.name.getText(sourceFile),
              clientFile: client.fileName,
            });
          }
        } else {
          const rendered = componentDeclaration(node.tagName, checker);
          if (rendered && !seen.has(rendered) && !hasDirective(rendered.getSourceFile(), "use client")) {
            seen.add(rendered);
            queue.push(rendered);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    if (component.body) visit(component.body);
  }
  return crossings;
}

function crossingKey(crossing: Crossing): string {
  return `${crossing.file}\u0000${crossing.component}\u0000${crossing.prop}`;
}

export function findBoundaryBreaks(snapshots: Snapshots, changedFiles: Set<string>): BoundaryBreak[] {
  const before = new Set(crossingsIn(snapshots.base).map(crossingKey));
  return crossingsIn(snapshots.head)
    .filter((crossing) => !before.has(crossingKey(crossing)))
    .map((crossing) => ({
      file: crossing.file,
      line: crossing.line,
      cause: changedFiles.has(crossing.file) ? crossing.file : changedFiles.has(crossing.clientFile) ? crossing.clientFile : [...changedFiles][0],
      message: {
        en: `A server component passes the function \`${crossing.prop}\` to the client component \`${crossing.component}\`. Functions can't cross to the client ("Functions cannot be passed directly to Client Components"), so the page fails to render. Make it a Server Action ("use server") or define the handler inside the client component.`,
        ko: `서버 컴포넌트가 클라이언트 컴포넌트 \`${crossing.component}\`에 함수 \`${crossing.prop}\`을 넘긴다. 함수는 클라이언트로 넘어갈 수 없어("Functions cannot be passed directly to Client Components") 페이지를 그리다 오류가 난다. 서버 액션("use server")으로 만들거나 핸들러를 클라이언트 컴포넌트 안에서 정의해야 한다.`,
      },
    }));
}
